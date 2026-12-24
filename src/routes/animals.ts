import type { FastifyInstance } from "fastify";
import type { AnimalStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma, type Tx } from "../db.js";
import { isClinic, orgScope, requireClinic, requireUser } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { parseVoucher, voucher } from "../lib/format.js";
import { publish } from "../lib/realtime.js";
import {
  ADDITIONAL_SERVICES, addDefaultCharges, addWorkItem, chargeTotals, isProcedureCode, isVoucherCode, MAX_PACKAGE_VACCINES,
  PACKAGE_VACCINES, setWorkStatus, signOffByCode, syncAutoCharges, workItems,
  type PackageVaccine, type ServiceCode,
} from "../services/billing.js";
import { onAnimalReady } from "../services/notify.js";
import { cornerstoneFields, recordAsText } from "../services/records.js";
import { dateStr, idParam, optStr, parse, scopedAnimal } from "./_util.js";

const STATUSES = ["REGISTERED", "CHECKED_IN", "IN_PROGRESS", "COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"] as const;

const vaccineCodes = Object.keys(PACKAGE_VACCINES) as [PackageVaccine, ...PackageVaccine[]];
const serviceCodes = Object.keys(ADDITIONAL_SERVICES) as [ServiceCode, ...ServiceCode[]];

// Fields a shelter may enter/edit (follows the SNIPs Surgery Intake Form).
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
  feral: z.boolean().optional(),
  ctVoucherNumber: optStr,
  requestedVaccines: z.array(z.enum(vaccineCodes)).max(MAX_PACKAGE_VACCINES, `Choose up to ${MAX_PACKAGE_VACCINES} vaccines`).optional(),
  requestedServices: z.array(z.enum(serviceCodes)).optional(),
});

/** Checks an animal's final choices against the intake form rules. */
function checkChoices(a: { species: string; requestedVaccines: string[]; requestedServices: string[] }) {
  const vax = new Set(a.requestedVaccines);
  if (vax.size > MAX_PACKAGE_VACCINES) throw badRequest(`Choose up to ${MAX_PACKAGE_VACCINES} vaccines`);
  for (const v of vax) {
    const pv = PACKAGE_VACCINES[v as PackageVaccine];
    if (!(pv.species as readonly string[]).includes(a.species)) throw badRequest(`${pv.label} isn't available for this species`);
  }
  const groups = new Set<string>();
  for (const code of new Set(a.requestedServices)) {
    const svc = ADDITIONAL_SERVICES[code as ServiceCode];
    if (!(svc.species as readonly string[]).includes(a.species)) throw badRequest(`${code} isn't available for this species`);
    if (groups.has(svc.group)) throw badRequest(`Choose only one ${svc.group === "felv" ? "FeLV/FIV" : svc.group} option`);
    groups.add(svc.group);
  }
}
const dedupe = <T extends { requestedVaccines?: string[]; requestedServices?: string[]; feral?: boolean; species?: string }>(a: T): T => ({
  ...a,
  ...(a.requestedVaccines ? { requestedVaccines: [...new Set(a.requestedVaccines)] } : {}),
  ...(a.requestedServices ? { requestedServices: [...new Set(a.requestedServices)] } : {}),
});

// Intake form acknowledgements, given once for every animal in a registration.
const acknowledgements = z.object({
  ecollarInitials: z.string().trim().min(1, "Initial the e-collar notice").max(10),
  disclosuresName: z.string().trim().min(2, "Type your name to sign the hospital disclosures").max(100),
});

// Additional fields only clinic staff may set.
const clinicFields = shelterFields.partial().extend({
  crate: optStr,
  location: optStr,
  alterStatus: z.enum(["INTACT", "SPAYED", "NEUTERED", "ALREADY_ALTERED", "NOT_PERFORMED"]).optional(),
  earTipped: z.boolean().optional(),
  markings: optStr,
  birthDate: dateStr.optional().nullable(),
  cornerstonePatientId: optStr,
});

const withVoucher = <T extends { voucherSeq: number }>(a: T) => ({ ...a, voucher: voucher(a.voucherSeq) });

const STATUS_TIMESTAMP: Partial<Record<AnimalStatus, "checkedInAt" | "completedAt" | "readyAt" | "pickedUpAt">> = {
  CHECKED_IN: "checkedInAt",
  COMPLETED: "completedAt",
  READY_FOR_PICKUP: "readyAt",
  PICKED_UP: "pickedUpAt",
};

/**
 * Stops shelters from going over the hospital's cat/dog limit for an event. Locks the
 * event row so two shelters registering at once can't both take the last spot.
 */
async function checkCapacity(tx: Tx, eventId: string, incoming: string[]) {
  await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} FOR UPDATE`;
  const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
  for (const [species, max, word] of [["CAT", event.maxCats, "cat"], ["DOG", event.maxDogs, "dog"]] as const) {
    const adding = incoming.filter((s) => s === species).length;
    if (max === null || !adding) continue;
    const left = Math.max(0, max - (await tx.animal.count({ where: { eventId, species, voidedAt: null } })));
    if (adding <= left) continue;
    throw conflict(
      left ? `Only ${left} ${word} spot${left === 1 ? " is" : "s are"} left for this event, and you're adding ${adding}.` : `This event is full for ${word}s.`,
      "EVENT_FULL",
    );
  }
}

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
        acknowledgements: acknowledgements.optional(),
      }),
      req.body,
    );
    // Shelters must acknowledge the e-collar notice and hospital disclosures.
    if (!isClinic(u) && !body.acknowledgements) throw badRequest("Please read and acknowledge the e-collar notice and hospital disclosures");
    const now = new Date();
    const ack = body.acknowledgements
      ? { ecollarAckInitials: body.acknowledgements.ecollarInitials, ecollarAckAt: now, disclosuresAckName: body.acknowledgements.disclosuresName, disclosuresAckAt: now }
      : {};
    const animalsIn = body.animals.map((a) => {
      const d = dedupe(a);
      const out = { ...d, feral: d.species === "CAT" ? Boolean(d.feral) : false, requestedVaccines: d.requestedVaccines ?? [], requestedServices: d.requestedServices ?? [] };
      checkChoices(out);
      return out;
    });
    const organizationId = isClinic(u) ? body.organizationId : u.organizationId;
    if (!organizationId) throw badRequest("organizationId required");
    const event = await prisma.event.findUnique({ where: { id: body.eventId } });
    if (!event) throw notFound("Event");
    if (event.status === "CLOSED") throw conflict("This event is closed for registration");

    const created = await prisma.$transaction(async (tx) => {
      // The clinic may go over its own limit (walk-ins, emergencies).
      if (!isClinic(u)) await checkCapacity(tx, event.id, animalsIn.map((a) => a.species));
      const out = [];
      for (const a of animalsIn) {
        const animal = await tx.animal.create({ data: { ...a, ...ack, organizationId, eventId: event.id } });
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
        surgicalReport: true,
      },
    });
    return { ...withVoucher(a), ...chargeTotals(a.charges), workIds: workItems(a.charges).map((c) => c.id) };
  });

  // Edit. Shelters: only basic fields, and only before check-in. Clinic: everything.
  app.patch("/api/animals/:id", async (req) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    const before = await scopedAnimal(u, id);
    if (before.voidedAt) throw conflict("Animal registration was voided");
    let data;
    if (isClinic(u)) data = dedupe(parse(clinicFields, req.body));
    else {
      if (before.status !== "REGISTERED") throw forbidden("Animal is already checked in; ask the clinic to make changes");
      data = dedupe(parse(shelterFields.partial().strict(), req.body));
    }
    const species = data.species ?? before.species;
    if (species !== "CAT") data.feral = false;
    checkChoices({
      species,
      requestedVaccines: data.requestedVaccines ?? before.requestedVaccines,
      requestedServices: data.requestedServices ?? before.requestedServices,
    });

    const animal = await prisma.$transaction(async (tx) => {
      if (!isClinic(u) && species !== before.species) await checkCapacity(tx, before.eventId, [species]);
      const after = await tx.animal.update({ where: { id }, data });
      // Changed species/sex/vaccines/services => update the automatic price-list charges.
      await syncAutoCharges(tx, before, after, u.id);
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

  // ─── Work list (clinic): signing work off is what puts it on the bill ─────
  // Add something asked for at drop-off. Any active price-list item works.
  app.post("/api/animals/:id/work", async (req, reply) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    const { code } = parse(z.object({ code: z.string() }), req.body);
    const animal = await scopedAnimal(u, id);
    if (animal.voidedAt) throw conflict("Animal registration was voided");
    const rule = await prisma.priceRule.findUnique({ where: { code } });
    if (!rule?.active || isVoucherCode(code) || isProcedureCode(code)) throw badRequest("That isn't an item you can add");
    if ((rule.species && rule.species !== animal.species) || (rule.sex && rule.sex !== animal.sex)) {
      throw badRequest(`${rule.description} isn't available for this animal`);
    }
    await prisma.$transaction(async (tx) => {
      // Same lock as sign-off, so a double tap can't add (and bill) the item twice.
      await tx.$queryRaw`SELECT "id" FROM "Animal" WHERE "id" = ${id} FOR UPDATE`;
      if (await tx.charge.findFirst({ where: { animalId: id, priceRuleCode: code } })) throw conflict(`${rule.description} is already on this animal's list`);
      await addWorkItem(tx, animal, code, u.id);
      await audit(u, "work.add", "Animal", id, null, { code }, tx);
    });
    publish({ type: "charge.changed", organizationId: animal.organizationId, eventId: animal.eventId, id });
    reply.code(201);
    return { ok: true };
  });

  app.post("/api/animals/:id/work/status", async (req) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    const { chargeIds, status } = parse(
      z.object({ chargeIds: z.array(z.string()).min(1).max(100), status: z.enum(["REQUESTED", "DONE", "NOT_DONE"]) }),
      req.body,
    );
    const animal = await scopedAnimal(u, id);
    if (animal.voidedAt) throw conflict("Animal registration was voided");
    const before = await prisma.charge.findMany({ where: { id: { in: chargeIds }, animalId: id, workStatus: { not: null } } });
    if (before.length !== new Set(chargeIds).size) throw notFound("Work item");
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Animal" WHERE "id" = ${id} FOR UPDATE`;
      await setWorkStatus(tx, animal, chargeIds, status, u);
      await audit(u, "work.status", "Animal", id, before.map((c) => ({ item: c.description, status: c.workStatus })), { status }, tx);
    });
    publish({ type: "charge.changed", organizationId: animal.organizationId, eventId: animal.eventId, id });
    return { ok: true };
  });

  // Heartworm SNAP result. Entering one also signs the test off.
  app.put("/api/animals/:id/heartworm-result", async (req) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    const body = parse(
      z.object({
        result: z.enum(["NEGATIVE", "POSITIVE"]),
        positiveFor: z.array(z.enum(["HEARTWORM", "LYME", "EHRLICHIA", "ANAPLASMA"])).default([]),
      }),
      req.body,
    );
    const before = await scopedAnimal(u, id);
    if (before.voidedAt) throw conflict("Animal registration was voided");
    if (before.species !== "DOG") throw badRequest("The heartworm SNAP test is for dogs");
    const positiveFor = body.result === "POSITIVE" ? [...new Set(body.positiveFor)] : [];
    if (body.result === "POSITIVE" && !positiveFor.length) throw badRequest("Choose what the test was positive for");
    const animal = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Animal" WHERE "id" = ${id} FOR UPDATE`;
      const after = await tx.animal.update({
        where: { id },
        data: { heartwormResult: body.result, heartwormPositiveFor: positiveFor, heartwormResultAt: new Date() },
      });
      await signOffByCode(tx, after, "HEARTWORM_SNAP", u);
      await audit(u, "animal.heartwormResult", "Animal", id, before, after, tx);
      return after;
    });
    publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id });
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
