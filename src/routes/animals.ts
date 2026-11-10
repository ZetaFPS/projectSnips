import type { FastifyInstance } from "fastify";
import type { AnimalStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { isClinic, orgScope, requireClinic, requireUser } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { parseVoucher, voucher } from "../lib/format.js";
import { publish } from "../lib/realtime.js";
import { addDefaultCharges, procedureCode } from "../services/billing.js";
import { onAnimalReady } from "../services/notify.js";
import { cornerstoneFields, recordAsText } from "../services/records.js";
import { idParam, optStr, parse, scopedAnimal } from "./_util.js";

const STATUSES = ["REGISTERED", "CHECKED_IN", "IN_PROGRESS", "COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"] as const;

// Fields a shelter may enter/edit.
const shelterFields = z.object({
  name: z.string().trim().min(1).max(100),
  species: z.enum(["CAT", "DOG", "OTHER"]).default("CAT"),
  breed: optStr,
  sex: z.enum(["MALE", "FEMALE", "UNKNOWN"]).default("UNKNOWN"),
  ageText: optStr,
  ageMonths: z.number().int().min(0).max(400).optional().nullable(),
  ageEstimated: z.boolean().optional(),
  weightLbs: z.number().min(0).max(300).optional().nullable(),
  color: optStr,
  microchip: optStr,
  notes: z.string().max(4000).optional().nullable(),
});

// Additional fields only clinic staff may set.
const clinicFields = shelterFields.partial().extend({
  crate: optStr,
  location: optStr,
  alterStatus: z.enum(["INTACT", "SPAYED", "NEUTERED", "ALREADY_ALTERED", "NOT_PERFORMED"]).optional(),
  earTipped: z.boolean().optional(),
});

const withVoucher = <T extends { voucherSeq: number }>(a: T) => ({ ...a, voucher: voucher(a.voucherSeq) });

const STATUS_TIMESTAMP: Partial<Record<AnimalStatus, "checkedInAt" | "completedAt" | "readyAt" | "pickedUpAt">> = {
  CHECKED_IN: "checkedInAt",
  COMPLETED: "completedAt",
  READY_FOR_PICKUP: "readyAt",
  PICKED_UP: "pickedUpAt",
};

export default async function animalRoutes(app: FastifyInstance) {
  // List / search. q matches name (partial) or voucher number.
  app.get("/api/animals", async (req) => {
    const u = requireUser(req);
    const qs = parse(
      z.object({
        eventId: z.string().optional(),
        organizationId: z.string().optional(),
        status: z.enum(STATUSES).optional(),
        q: z.string().trim().max(100).optional(),
        includeVoided: z.coerce.boolean().optional(),
      }),
      req.query,
    );
    const where: Prisma.AnimalWhereInput = {
      ...(qs.organizationId ? { organizationId: qs.organizationId } : {}),
      ...orgScope(u), // applied last: an ORG user can't widen the scope via query params
      ...(qs.eventId ? { eventId: qs.eventId } : {}),
      ...(qs.status ? { status: qs.status } : {}),
      ...(qs.includeVoided && isClinic(u) ? {} : { voidedAt: null }),
    };
    if (qs.q) {
      const seq = parseVoucher(qs.q);
      where.OR = [{ name: { contains: qs.q, mode: "insensitive" } }, ...(seq ? [{ voucherSeq: seq }] : []), { crate: qs.q }];
    }
    const animals = await prisma.animal.findMany({
      where,
      orderBy: { voucherSeq: "asc" },
      take: 500,
      include: { organization: { select: { id: true, name: true, color: true } } },
    });
    return animals.map(withVoucher);
  });

  // Batch registration (FR-001/FR-002). Shelters register for their own org;
  // clinic staff must say which org.
  app.post("/api/animals/batch", async (req, reply) => {
    const u = requireUser(req);
    const body = parse(
      z.object({
        eventId: z.string(),
        organizationId: z.string().optional(),
        animals: z.array(shelterFields).min(1).max(200),
      }),
      req.body,
    );
    const organizationId = isClinic(u) ? body.organizationId : u.organizationId;
    if (!organizationId) throw badRequest("organizationId required");
    const event = await prisma.event.findUnique({ where: { id: body.eventId } });
    if (!event) throw notFound("Event");
    if (event.status === "CLOSED") throw conflict("This event is closed for registration");

    const created = await prisma.$transaction(async (tx) => {
      const out = [];
      for (const a of body.animals) {
        const animal = await tx.animal.create({ data: { ...a, organizationId, eventId: event.id } });
        await addDefaultCharges(tx, animal, u.id);
        await audit(u, "animal.create", "Animal", animal.id, null, animal, tx);
        out.push(withVoucher(animal));
      }
      return out;
    });
    publish({ type: "animal.created", organizationId, eventId: event.id });
    reply.code(201);
    return created;
  });

  app.get("/api/animals/:id", async (req) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    await scopedAnimal(u, id);
    const clinic = isClinic(u);
    const a = await prisma.animal.findUniqueOrThrow({
      where: { id },
      include: {
        organization: true,
        event: true,
        charges: { orderBy: { createdAt: "asc" } },
        vaccinations: { orderBy: { dateAdministered: "desc" } },
        documents: { orderBy: { createdAt: "desc" }, omit: { storageKey: true } },
        medicalNotes: clinic ? { orderBy: { createdAt: "asc" } } : false,
        controlledUses: clinic ? { include: { container: true }, orderBy: { administeredAt: "asc" } } : false,
        statusHistory: { orderBy: { createdAt: "asc" } },
      },
    });
    return { ...withVoucher(a), subtotalCents: a.charges.reduce((s, c) => s + c.amountCents, 0) };
  });

  // Edit. Shelters: only basic fields, and only before check-in. Clinic: everything.
  app.patch("/api/animals/:id", async (req) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    const before = await scopedAnimal(u, id);
    if (before.voidedAt) throw conflict("Animal registration was voided");
    let data;
    if (isClinic(u)) data = parse(clinicFields, req.body);
    else {
      if (before.status !== "REGISTERED") throw forbidden("Animal is already checked in; ask the clinic to make changes");
      data = parse(shelterFields.partial().strict(), req.body);
    }

    const animal = await prisma.$transaction(async (tx) => {
      const after = await tx.animal.update({ where: { id }, data });
      // Species/sex change => swap the price-list procedure charge.
      const oldCode = procedureCode(before);
      if (oldCode !== procedureCode(after)) {
        await tx.charge.deleteMany({ where: { animalId: id, kind: "PROCEDURE", priceRuleCode: oldCode ?? "__none__" } });
        await addDefaultCharges(tx, after, u.id);
      }
      await audit(u, "animal.update", "Animal", id, before, after, tx);
      return after;
    });
    publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id });
    return withVoucher(animal);
  });

  // Status buttons (clinic). Any transition is allowed so mistakes can be undone
  // quickly on event day; every change is kept in StatusChange + audit log.
  app.post("/api/animals/:id/status", async (req) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    const { status } = parse(z.object({ status: z.enum(STATUSES) }), req.body);
    const before = await scopedAnimal(u, id);
    if (before.voidedAt) throw conflict("Animal registration was voided");
    if (before.status === status) return withVoucher(before);

    const tsField = STATUS_TIMESTAMP[status];
    const animal = await prisma.$transaction(async (tx) => {
      const after = await tx.animal.update({
        where: { id },
        data: { status, ...(tsField ? { [tsField]: new Date() } : {}) },
      });
      await tx.statusChange.create({ data: { animalId: id, fromStatus: before.status, toStatus: status, changedById: u.id } });
      await audit(u, "animal.status", "Animal", id, { status: before.status }, { status }, tx);
      return after;
    });
    publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id, data: { status } });
    if (status === "READY_FOR_PICKUP") {
      await onAnimalReady(animal).catch((e) => req.log.error(e, "ready notification failed"));
    }
    return withVoucher(animal);
  });

  // Withdraw a registration. The record is retained (never deleted).
  app.post("/api/animals/:id/void", async (req) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(1).max(500) }), req.body);
    const before = await scopedAnimal(u, id);
    if (!isClinic(u) && before.status !== "REGISTERED") throw forbidden("Animal is already checked in");
    const animal = await prisma.animal.update({ where: { id }, data: { voidedAt: new Date(), voidedReason: reason } });
    await audit(u, "animal.void", "Animal", id, before, animal);
    publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id });
    return withVoucher(animal);
  });

  // Append-only medical notes (clinic).
  app.post("/api/animals/:id/notes", async (req, reply) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    await scopedAnimal(u, id);
    const body = parse(
      z.object({
        body: z.string().trim().min(1).max(8000),
        kind: z.enum(["NOTE", "SURGERY", "TREATMENT", "CORRECTION"]).default("NOTE"),
        correctsId: z.string().optional(),
      }),
      req.body,
    );
    const note = await prisma.medicalNote.create({ data: { ...body, animalId: id, authorId: u.id } });
    await audit(u, "medicalNote.create", "MedicalNote", note.id, null, note);
    reply.code(201);
    return note;
  });

  // Cornerstone transfer view: labeled fields + whole-record text for copying.
  app.get("/api/animals/:id/cornerstone", async (req) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    const a = await prisma.animal.findFirst({
      where: { id, ...orgScope(u) },
      include: { organization: true, event: true, vaccinations: true },
    });
    if (!a) throw notFound("Animal");
    const fields = cornerstoneFields(a);
    return { animalId: a.id, fields, text: recordAsText(fields) };
  });
}
