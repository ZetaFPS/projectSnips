import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { randomBytes } from "node:crypto";
import { isClinic, orgScope, requireAdmin, requireClinic, requireUser, type AuthUser } from "../lib/auth.js";
import { subscribe } from "../lib/realtime.js";
import { orgBill } from "../services/billing.js";
import { toCsv, toXlsx } from "../services/export.js";
import { cornerstoneFields } from "../services/records.js";
import { parse } from "./_util.js";

const streamTickets = new Map<string, { user: AuthUser; expires: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of streamTickets) if (v.expires < now) streamTickets.delete(k);
}, 60_000).unref();

export default async function dashboardRoutes(app: FastifyInstance) {
  // Event dashboard: counts by status, money, per-organization totals.
  app.get("/api/dashboard", async (req) => {
    requireClinic(req);
    const { eventId } = parse(z.object({ eventId: z.string() }), req.query);
    const where = { eventId, voidedAt: null };
    const [byStatus, orgIds] = await Promise.all([
      prisma.animal.groupBy({ by: ["status"], where, _count: true }),
      prisma.animal.findMany({ where, distinct: ["organizationId"], select: { organizationId: true } }),
    ]);
    const counts = Object.fromEntries(byStatus.map((s) => [s.status, s._count]));
    const n = (s: string) => (counts[s] as number | undefined) ?? 0;
    const bills = await Promise.all(orgIds.map((o) => orgBill(o.organizationId, eventId)));
    const organizations = bills
      .map((b) => ({
        ...b.organization,
        animalCount: b.animalCount,
        done: b.animals.filter((a) => ["COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"].includes(a.status)).length,
        readyForPickup: b.animals.filter((a) => a.status === "READY_FOR_PICKUP").length,
        totalCents: b.totalCents,
        paidCents: b.paidCents,
        balanceCents: b.balanceCents,
        paymentStatus: b.paymentStatus,
        pendingCount: b.pendingCount,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      eventId,
      totals: {
        organizations: organizations.length,
        animals: byStatus.reduce((s, x) => s + x._count, 0),
        registered: n("REGISTERED"),
        checkedIn: n("CHECKED_IN"),
        inProgress: n("IN_PROGRESS"),
        completed: n("COMPLETED"),
        readyForPickup: n("READY_FOR_PICKUP"),
        pickedUp: n("PICKED_UP"),
        billedCents: bills.reduce((s, b) => s + b.totalCents, 0),
        revenueCents: bills.reduce((s, b) => s + b.paidCents, 0),
        outstandingCents: bills.reduce((s, b) => s + Math.max(0, b.balanceCents), 0),
      },
      organizations,
    };
  });

  // EventSource can't send an Authorization header, so token-based clients first
  // trade their token for a single-use ticket (valid 60s) to put in the stream URL.
  // The real session token never appears in a URL or server log.
  app.post("/api/stream/ticket", async (req) => {
    const u = requireUser(req);
    const ticket = randomBytes(24).toString("base64url");
    streamTickets.set(ticket, { user: u, expires: Date.now() + 60_000 });
    return { ticket };
  });

  // Live updates over Server-Sent Events. Clients refetch what changed.
  app.get("/api/stream", async (req, reply) => {
    const { ticket } = parse(z.object({ ticket: z.string().optional() }), req.query);
    if (!req.user && ticket) {
      const t = streamTickets.get(ticket);
      streamTickets.delete(ticket);
      if (t && t.expires > Date.now()) req.user = t.user;
    }
    const u = requireUser(req);
    const scope = orgScope(u);
    // Set by @fastify/cors; hijack bypasses them otherwise.
    const corsHeaders = Object.fromEntries(
      Object.entries(reply.getHeaders()).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
    reply.hijack();
    reply.raw.writeHead(200, {
      ...corsHeaders,
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    reply.raw.write(`event: hello\ndata: {}\n\n`);
    const unsubscribe = subscribe((msg) => {
      if (scope.organizationId && msg.organizationId !== scope.organizationId) return;
      // Shelters only get the event type/ids, never other payloads.
      const out = isClinic(u) ? msg : { type: msg.type, organizationId: msg.organizationId, eventId: msg.eventId, id: msg.id };
      reply.raw.write(`data: ${JSON.stringify(out)}\n\n`);
    });
    const ping = setInterval(() => reply.raw.write(`: ping\n\n`), 25_000);
    req.raw.on("close", () => {
      clearInterval(ping);
      unsubscribe();
    });
  });

  // Cornerstone / spreadsheet export.
  app.get("/api/exports/animals.:fmt", async (req, reply) => {
    const u = requireClinic(req);
    const { fmt } = parse(z.object({ fmt: z.enum(["csv", "xlsx"]) }), req.params);
    const q = parse(z.object({ eventId: z.string().optional(), organizationId: z.string().optional() }), req.query);
    const animals = await prisma.animal.findMany({
      where: { ...q, ...orgScope(u), voidedAt: null },
      include: { organization: true, event: true, vaccinations: true },
      orderBy: [{ organizationId: "asc" }, { voucherSeq: "asc" }],
    });
    const rows = animals.map(cornerstoneFields);
    const stamp = new Date().toISOString().slice(0, 10);
    if (fmt === "csv") {
      reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="snips-animals-${stamp}.csv"`);
      return toCsv(rows);
    }
    reply
      .header("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("content-disposition", `attachment; filename="snips-animals-${stamp}.xlsx"`);
    return toXlsx(rows);
  });

  app.get("/api/notifications", async (req) => {
    const u = requireUser(req);
    return prisma.notification.findMany({ where: orgScope(u), orderBy: { createdAt: "desc" }, take: 200 });
  });

  app.get("/api/audit", async (req) => {
    requireAdmin(req);
    const q = parse(z.object({ entityType: z.string().optional(), entityId: z.string().optional() }), req.query);
    return prisma.auditLog.findMany({ where: q, orderBy: { createdAt: "desc" }, take: 500 });
  });
}
