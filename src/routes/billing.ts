import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { config } from "../config.js";
import { requireAdmin, requireClinic, requireUser } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, HttpError, notFound } from "../lib/errors.js";
import { publish } from "../lib/realtime.js";
import { applyVoucherRuleChange, isVoucherCode, orgBill } from "../services/billing.js";
import { quotePdf } from "../services/pdf.js";
import { getStripe, verifyWebhook } from "../services/stripe.js";
import { assertOrgAccess, idParam, parse, scopedAnimal } from "./_util.js";

const billParams = z.object({ orgId: z.string(), eventId: z.string() });
const chargeKind = z.enum(["PROCEDURE", "VACCINE", "MEDICATION", "ADJUSTMENT", "DISCOUNT"]);
const cents = z.number().int().min(-1_000_000).max(1_000_000);

const chargeChanged = (organizationId: string, eventId: string) =>
  publish({ type: "charge.changed", organizationId, eventId });

export default async function billingRoutes(app: FastifyInstance) {
  // ─── Price list ──────────────────────────────────────────────────────────
  // Readable by shelters too, so they can see estimated prices while registering.
  app.get("/api/price-rules", async (req) => {
    const u = requireUser(req);
    return prisma.priceRule.findMany({ where: u.role === "ORG" ? { active: true } : {}, orderBy: { code: "asc" } });
  });

  app.put("/api/price-rules/:code", async (req) => {
    const u = requireAdmin(req);
    const { code } = parse(z.object({ code: z.string().regex(/^[A-Z0-9_]+$/) }), req.params);
    const body = parse(
      z.object({
        description: z.string().trim().min(1).max(200),
        amountCents: cents,
        species: z.enum(["CAT", "DOG", "OTHER"]).nullable().optional(),
        sex: z.enum(["MALE", "FEMALE", "UNKNOWN"]).nullable().optional(),
        active: z.boolean().optional(),
      }),
      req.body,
    );
    // CT voucher codes are credits (zero or negative); everything else is a charge.
    if (isVoucherCode(code) ? body.amountCents > 0 : body.amountCents < 0) {
      throw badRequest(isVoucherCode(code) ? "A CT voucher credit must be zero or negative" : "Prices can't be negative");
    }
    const before = await prisma.priceRule.findUnique({ where: { code } });
    const { rule, updated } = await prisma.$transaction(async (tx) => {
      const rule = await tx.priceRule.upsert({ where: { code }, create: { code, ...body }, update: body });
      // New voucher credit amount -> update vouchers already entered on open events.
      const updated = before ? await applyVoucherRuleChange(tx, code, before.amountCents, rule.amountCents) : 0;
      await audit(u, "priceRule.upsert", "PriceRule", rule.id, before, { ...rule, vouchersUpdated: updated }, tx);
      return { rule, updated };
    });
    if (updated) publish({ type: "charge.changed", organizationId: null });
    return { ...rule, vouchersUpdated: updated };
  });

  // ─── Charges (admin sets/edits individual and group pricing) ─────────────
  app.post("/api/charges", async (req, reply) => {
    const u = requireAdmin(req);
    const body = parse(
      z.object({
        animalId: z.string().optional(),
        organizationId: z.string().optional(),
        eventId: z.string().optional(),
        kind: chargeKind,
        description: z.string().trim().min(1).max(200),
        amountCents: cents,
      }),
      req.body,
    );
    let organizationId: string, eventId: string;
    if (body.animalId) {
      const a = await scopedAnimal(u, body.animalId);
      ({ organizationId, eventId } = a);
    } else {
      if (!body.organizationId || !body.eventId) throw badRequest("animalId, or organizationId + eventId, required");
      ({ organizationId, eventId } = body as { organizationId: string; eventId: string });
    }
    const amountCents = body.kind === "DISCOUNT" ? -Math.abs(body.amountCents) : body.amountCents;
    const charge = await prisma.charge.create({
      data: { organizationId, eventId, animalId: body.animalId, kind: body.kind, description: body.description, amountCents, createdById: u.id },
    });
    await audit(u, "charge.create", "Charge", charge.id, null, charge);
    chargeChanged(organizationId, eventId);
    reply.code(201);
    return charge;
  });

  app.patch("/api/charges/:id", async (req) => {
    const u = requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const data = parse(z.object({ description: z.string().trim().min(1).max(200).optional(), amountCents: cents.optional() }), req.body);
    const before = await prisma.charge.findUnique({ where: { id } });
    if (!before) throw notFound("Charge");
    const charge = await prisma.charge.update({ where: { id }, data });
    await audit(u, "charge.update", "Charge", id, before, charge);
    chargeChanged(charge.organizationId, charge.eventId);
    return charge;
  });

  app.delete("/api/charges/:id", async (req) => {
    const u = requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const before = await prisma.charge.findUnique({ where: { id } });
    if (!before) throw notFound("Charge");
    await prisma.charge.delete({ where: { id } });
    await audit(u, "charge.delete", "Charge", id, before, null);
    chargeChanged(before.organizationId, before.eventId);
    return { ok: true };
  });

  // ─── Quotes / bill ───────────────────────────────────────────────────────
  app.get("/api/billing/:orgId/:eventId", async (req) => {
    const u = requireUser(req);
    const { orgId, eventId } = parse(billParams, req.params);
    assertOrgAccess(u, orgId);
    return orgBill(orgId, eventId);
  });

  app.get("/api/billing/:orgId/:eventId/quote.pdf", async (req, reply) => {
    const u = requireUser(req);
    const { orgId, eventId } = parse(billParams, req.params);
    assertOrgAccess(u, orgId);
    const { kind } = parse(z.object({ kind: z.enum(["quote", "invoice"]).default("quote") }), req.query);
    const [bill, event] = await Promise.all([orgBill(orgId, eventId), prisma.event.findUniqueOrThrow({ where: { id: eventId } })]);
    const label = kind === "invoice" ? "Invoice" : "Quote";
    const pdf = await quotePdf(bill, event.name, label);
    reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="${label}-${bill.organization.name.replace(/[^\w-]+/g, "_")}.pdf"`);
    return pdf;
  });

  // ─── Payments ────────────────────────────────────────────────────────────

  // Online payment of the whole group balance via Stripe Checkout. Only opens
  // once every animal has finished processing.
  app.post("/api/billing/:orgId/:eventId/checkout", async (req) => {
    const u = requireUser(req);
    const { orgId, eventId } = parse(billParams, req.params);
    assertOrgAccess(u, orgId);
    const bill = await orgBill(orgId, eventId);
    if (!bill.allAnimalsDone) throw conflict("Payment opens once all animals have finished processing", "NOT_READY");
    if (bill.pendingCount) throw conflict("The clinic is still finalizing your bill. Payment opens once all work is signed off", "NOT_SIGNED_OFF");
    if (bill.balanceCents <= 0) throw conflict("Nothing to pay", "NO_BALANCE");
    const stripe = getStripe();
    if (!stripe) throw new HttpError(503, "Online payments are not configured", "STRIPE_DISABLED");

    // Supersede any earlier unfinished checkout so only one can be paid.
    const stale = await prisma.payment.findMany({ where: { organizationId: orgId, eventId, status: "PENDING", method: "STRIPE_CHECKOUT" } });
    for (const p of stale) {
      if (p.stripeCheckoutId) await stripe.checkout.sessions.expire(p.stripeCheckoutId).catch(() => undefined);
      await prisma.payment.update({ where: { id: p.id }, data: { status: "CANCELED" } });
    }

    const payment = await prisma.payment.create({
      data: { organizationId: orgId, eventId, amountCents: bill.balanceCents, method: "STRIPE_CHECKOUT", status: "PENDING", recordedById: u.id },
    });
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      client_reference_id: payment.id,
      metadata: { paymentId: payment.id, organizationId: orgId, eventId },
      payment_intent_data: { metadata: { paymentId: payment.id } },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: bill.balanceCents,
            product_data: { name: `${config.CLINIC_NAME} — ${bill.organization.name} (${bill.animalCount} animals)` },
          },
        },
      ],
      success_url: `${config.FRONTEND_URL}/?paid=1`,
      cancel_url: `${config.FRONTEND_URL}/?paid=0`,
    });
    await prisma.payment.update({ where: { id: payment.id }, data: { stripeCheckoutId: session.id } });
    await audit(u, "payment.checkout", "Payment", payment.id, null, { amountCents: payment.amountCents, session: session.id });
    publish({ type: "payment.updated", organizationId: orgId, eventId });
    return { paymentId: payment.id, url: session.url };
  });

  // In-clinic payment recorded by staff (cash, check, card terminal).
  app.post("/api/billing/:orgId/:eventId/payments", async (req, reply) => {
    const u = requireClinic(req);
    const { orgId, eventId } = parse(billParams, req.params);
    const body = parse(
      z.object({
        method: z.enum(["CASH", "CHECK", "CARD_PRESENT"]),
        amountCents: z.number().int().positive().optional(),
        reference: z.string().trim().max(100).optional(),
      }),
      req.body,
    );
    const bill = await orgBill(orgId, eventId);
    const amountCents = body.amountCents ?? bill.balanceCents;
    if (amountCents <= 0) throw conflict("Nothing to pay", "NO_BALANCE");
    const payment = await prisma.payment.create({
      data: {
        organizationId: orgId, eventId, amountCents, method: body.method, reference: body.reference,
        status: "PAID", paidAt: new Date(), recordedById: u.id,
      },
    });
    await audit(u, "payment.record", "Payment", payment.id, null, payment);
    publish({ type: "payment.updated", organizationId: orgId, eventId });
    reply.code(201);
    return payment;
  });

  // ─── Stripe webhook (signature-verified, idempotent) ─────────────────────
  app.register(async (scope) => {
    // Raw body is required for signature verification.
    scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

    scope.post("/api/webhooks/stripe", async (req, reply) => {
      let event;
      try {
        event = verifyWebhook(req.body as Buffer, req.headers["stripe-signature"] as string | undefined);
      } catch (e) {
        req.log.warn({ err: (e as Error).message }, "rejected stripe webhook");
        return reply.code(400).send({ error: "Invalid signature" });
      }

      try {
        await prisma.$transaction(async (tx) => {
          await tx.stripeEvent.create({ data: { id: event.id, type: event.type } }); // P2002 if already processed

          const obj = event.data.object as unknown as Record<string, unknown>;
          let payment = null;
          let update: Record<string, unknown> | null = null;

          if (event.type.startsWith("checkout.session.")) {
            payment = await tx.payment.findUnique({ where: { stripeCheckoutId: obj.id as string } });
            if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
              if (obj.payment_status === "paid") {
                update = {
                  status: "PAID",
                  paidAt: new Date(),
                  amountCents: obj.amount_total as number,
                  stripePaymentIntentId: (obj.payment_intent as string) ?? null,
                };
              } else update = { stripePaymentIntentId: (obj.payment_intent as string) ?? null };
            } else if (event.type === "checkout.session.async_payment_failed") {
              update = { status: "FAILED", failureReason: "Payment failed" };
            } else if (event.type === "checkout.session.expired" && payment?.status === "PENDING") {
              update = { status: "CANCELED" };
            }
          } else if (event.type === "payment_intent.payment_failed") {
            payment = await tx.payment.findUnique({ where: { stripePaymentIntentId: obj.id as string } });
            const err = obj.last_payment_error as { message?: string } | null;
            if (payment && payment.status !== "PAID") update = { status: "FAILED", failureReason: err?.message ?? "Payment failed" };
          } else if (event.type === "charge.refunded") {
            payment = await tx.payment.findUnique({ where: { stripePaymentIntentId: obj.payment_intent as string } });
            if (obj.refunded === true) update = { status: "REFUNDED" };
          }

          if (payment && update) {
            const after = await tx.payment.update({ where: { id: payment.id }, data: update });
            await tx.auditLog.create({
              data: {
                action: `payment.webhook.${event.type}`,
                entityType: "Payment",
                entityId: payment.id,
                before: { status: payment.status },
                after: { status: after.status, stripeEvent: event.id },
              },
            });
            publish({ type: "payment.updated", organizationId: payment.organizationId, eventId: payment.eventId });
          }
        });
      } catch (e) {
        if ((e as { code?: string }).code === "P2002") return { received: true, duplicate: true };
        throw e; // 500 -> Stripe retries
      }
      return { received: true };
    });
  });
}
