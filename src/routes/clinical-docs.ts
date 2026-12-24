// Surgical records, rabies certificates (single and batch), and rabies vaccine defaults.
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { isClinic, orgScope, requireAdmin, requireClinic, requireUser } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { notFound } from "../lib/errors.js";
import { voucher } from "../lib/format.js";
import { publish } from "../lib/realtime.js";
import { signOffByCode } from "../services/billing.js";
import {
  animalInclude, getRabiesDefaults, RABIES_DEFAULTS, rabiesCertificatesPdf, surgicalDefaults, surgicalRecordsPdf,
} from "../services/documents.js";
import { dateStr, idParam, optStr, parse, scopedAnimal } from "./_util.js";

const ml = z.number().min(0).max(1000).optional().nullable();
const surgicalBody = z.object({
  surgeryDate: dateStr.optional().nullable(),
  procedure: z.enum(["SPAY", "NEUTER", "NONE"]).optional().nullable(),
  updatedWeightLbs: z.number().min(0).max(300).optional().nullable(),
  ttdexMl: ml,
  anesthesiaNotes: z.string().max(2000).optional().nullable(),
  procedureNotes: z.string().max(4000).optional().nullable(),
  atipamezoleMl: ml,
  nsaidMl: ml,
  otherPostOp: optStr,
  vaccinesGiven: optStr,
  tattoo: z.boolean().optional(),
  earTip: z.boolean().optional(),
  felvFivTest: optStr,
  microchipNumber: optStr,
  otherNotes: z.string().max(4000).optional().nullable(),
  recoveryNotes: z.string().max(2000).optional().nullable(),
  technicianName: optStr,
  veterinarianName: optStr,
});

const rabiesDefaultsBody = z.object({
  vaccineName: z.string().trim().max(100),
  producer: z.string().trim().max(100),
  brand: z.string().trim().max(100),
  vaccineKind: z.string().trim().max(100),
  route: z.string().trim().max(50),
  durationYears: z.number().int().min(1).max(3),
  lotNumber: z.string().trim().max(50),
  lotExpiration: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  veterinarianName: z.string().trim().max(100),
  vetLicenseNumber: z.string().trim().max(50),
  tagPrefix: z.string().trim().max(20),
});

const safeName = (s: string) => s.replace(/[^\w-]+/g, "_");
const sendPdf = (reply: FastifyReply, pdf: Buffer, filename: string) =>
  reply.header("content-type", "application/pdf").header("content-disposition", `inline; filename="${filename}"`).send(pdf);

async function fullAnimal(id: string) {
  return prisma.animal.findUniqueOrThrow({ where: { id }, include: animalInclude });
}

export default async function clinicalDocRoutes(app: FastifyInstance) {
  // ─── Rabies vaccine defaults (Settings) ──────────────────────────────────
  app.get("/api/settings/rabies-defaults", async (req) => {
    requireClinic(req);
    return getRabiesDefaults();
  });
  app.put("/api/settings/rabies-defaults", async (req) => {
    const u = requireAdmin(req);
    const value = parse(rabiesDefaultsBody, req.body);
    const before = await getRabiesDefaults();
    await prisma.setting.upsert({ where: { key: "rabies_defaults" }, create: { key: "rabies_defaults", value }, update: { value } });
    await audit(u, "settings.rabiesDefaults", "Setting", "rabies_defaults", before, value);
    return { ...RABIES_DEFAULTS, ...value };
  });

  // ─── Surgical record ─────────────────────────────────────────────────────
  // Clinic: the saved record, or a pre-filled draft. Shelters: only a saved record.
  app.get("/api/animals/:id/surgical-report", async (req) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    await scopedAnimal(u, id);
    const a = await fullAnimal(id);
    if (a.surgicalReport) return { saved: true, report: a.surgicalReport };
    if (!isClinic(u)) throw notFound("Surgical record");
    return { saved: false, report: surgicalDefaults(a, await getRabiesDefaults()) };
  });

  app.put("/api/animals/:id/surgical-report", async (req) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    const animal = await scopedAnimal(u, id);
    const data = parse(surgicalBody, req.body);
    const result = await prisma.$transaction(async (tx) => {
      const before = await tx.surgicalReport.findUnique({ where: { animalId: id } });
      const report = await tx.surgicalReport.upsert({
        where: { animalId: id },
        create: { ...data, animalId: id, updatedById: u.id },
        update: { ...data, updatedById: u.id },
      });
      await audit(u, before ? "surgicalReport.update" : "surgicalReport.create", "SurgicalReport", report.id, before, report, tx);

      // Keep the animal's record in step with what the surgical record says.
      const sync: Record<string, unknown> = {};
      if (animal.alterStatus === "INTACT" && data.procedure === "SPAY") sync.alterStatus = "SPAYED";
      if (animal.alterStatus === "INTACT" && data.procedure === "NEUTER") sync.alterStatus = "NEUTERED";
      if (data.earTip && !animal.earTipped) sync.earTipped = true;
      if (data.microchipNumber && !animal.microchip) sync.microchip = data.microchipNumber;
      if (Object.keys(sync).length) {
        const after = await tx.animal.update({ where: { id }, data: sync });
        await audit(u, "animal.update", "Animal", id, animal, after, tx);
      }
      return report;
    });
    publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id });
    return { saved: true, report: result };
  });

  app.get("/api/animals/:id/surgical-report.pdf", async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    await scopedAnimal(u, id);
    const a = await fullAnimal(id);
    if (!a.surgicalReport && !isClinic(u)) throw notFound("Surgical record");
    return sendPdf(reply, await surgicalRecordsPdf([a]), `Surgical-${voucher(a.voucherSeq)}-${safeName(a.name)}.pdf`);
  });

  // ─── Rabies certificate (one per pet, pre-filled) ────────────────────────
  app.get("/api/animals/:id/rabies-certificate.pdf", async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    await scopedAnimal(u, id);
    const a = await fullAnimal(id);
    return sendPdf(reply, await rabiesCertificatesPdf([a]), `Rabies-${voucher(a.voucherSeq)}-${safeName(a.name)}.pdf`);
  });

  // Record today's rabies vaccine using the clinic's saved defaults (only tag/date usually change).
  app.post("/api/animals/:id/rabies-vaccination", async (req, reply) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    const animal = await scopedAnimal(u, id);
    const body = parse(
      z.object({
        dateAdministered: dateStr.optional(),
        rabiesTagNumber: optStr,
        durationYears: z.number().int().min(1).max(3).optional(),
        nextDueDate: dateStr.optional().nullable(), // default: date given + years
        productName: optStr,
        lotNumber: optStr,
        lotExpiration: dateStr.optional().nullable(),
        veterinarianName: optStr,
        vetLicenseNumber: optStr,
      }),
      req.body ?? {},
    );
    const d = await getRabiesDefaults();
    const event = await prisma.event.findUniqueOrThrow({ where: { id: animal.eventId } });
    const given = body.dateAdministered ?? event.date;
    const durationYears = body.durationYears ?? d.durationYears;
    let due = body.nextDueDate;
    if (!due) {
      due = new Date(given);
      due.setUTCFullYear(due.getUTCFullYear() + durationYears);
    }
    const v = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Animal" WHERE "id" = ${id} FOR UPDATE`;
      const v = await tx.vaccination.create({
        data: {
          animalId: id, type: "RABIES", source: "ADMINISTERED_HERE",
          vaccineName: d.vaccineName, manufacturer: d.producer, productName: body.productName ?? d.brand, vaccineKind: d.vaccineKind,
          route: d.route, durationYears, dateAdministered: given, nextDueDate: due,
          lotNumber: body.lotNumber ?? (d.lotNumber || null),
          // Blank on the form means unknown; only fall back when the field wasn't sent at all.
          lotExpiration: body.lotExpiration !== undefined ? body.lotExpiration : d.lotExpiration ? new Date(d.lotExpiration) : null,
          rabiesTagNumber: body.rabiesTagNumber ?? null,
          veterinarianName: body.veterinarianName ?? (d.veterinarianName || null),
          vetLicenseNumber: body.vetLicenseNumber ?? (d.vetLicenseNumber || null),
          administeredById: u.id,
        },
      });
      await signOffByCode(tx, animal, "RABIES_VACCINE", u); // recording it is the sign-off
      await audit(u, "vaccination.create", "Vaccination", v.id, null, v, tx);
      return v;
    });
    publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id });
    reply.code(201);
    return v;
  });

  // ─── Print everything for an event / organization ────────────────────────
  const batchQuery = z.object({ eventId: z.string(), organizationId: z.string().optional() });
  const batchAnimals = async (req: Parameters<typeof requireClinic>[0]) => {
    const u = requireClinic(req);
    const q = parse(batchQuery, req.query);
    const animals = await prisma.animal.findMany({
      where: { ...q, ...orgScope(u), voidedAt: null },
      include: animalInclude,
      orderBy: [{ organizationId: "asc" }, { voucherSeq: "asc" }],
    });
    if (!animals.length) throw notFound("Animals");
    return animals;
  };
  app.get("/api/exports/rabies-certificates.pdf", async (req, reply) =>
    sendPdf(reply, await rabiesCertificatesPdf(await batchAnimals(req)), "Rabies-certificates.pdf"));
  app.get("/api/exports/surgical-records.pdf", async (req, reply) =>
    sendPdf(reply, await surgicalRecordsPdf(await batchAnimals(req)), "Surgical-records.pdf"));
}
