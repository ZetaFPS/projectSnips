// Vaccinations, rabies certificates and uploaded documents.
import type { FastifyInstance } from "fastify";
import type { VaccineType } from "@prisma/client";
import path from "node:path";
import { z } from "zod";
import { prisma } from "../db.js";
import { isClinic, orgScope, requireClinic, requireUser } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { voucher } from "../lib/format.js";
import { publish } from "../lib/realtime.js";
import { getFile, putFile } from "../lib/storage.js";
import { signOffByCode } from "../services/billing.js";
import { animalInclude, rabiesCertificatesPdf } from "../services/documents.js";
import { dateStr, idParam, optStr, parse, scopedAnimal } from "./_util.js";

const vaccineBody = z.object({
  type: z.enum(["RABIES", "FVRCP", "FELV", "DHPP", "BORDETELLA", "OTHER"]),
  source: z.enum(["ADMINISTERED_HERE", "PRIOR_RECORD"]),
  vaccineName: optStr,
  manufacturer: optStr,
  productName: optStr,
  vaccineKind: optStr,
  lotNumber: optStr,
  lotExpiration: dateStr.optional().nullable(),
  serialNumber: optStr,
  dateAdministered: dateStr,
  durationYears: z.number().int().min(1).max(3).optional().nullable(),
  nextDueDate: dateStr.optional().nullable(),
  rabiesTagNumber: optStr,
  route: optStr,
  site: optStr,
  veterinarianName: optStr,
  vetLicenseNumber: optStr,
});

/** Price-list item for each vaccine; giving one here signs that item off. */
const VACCINE_CODE: Partial<Record<VaccineType, string>> = {
  RABIES: "RABIES_VACCINE", FVRCP: "FVRCP_VACCINE", DHPP: "DHPP_VACCINE", FELV: "FELV_VACCINE", BORDETELLA: "BORDETELLA_VACCINE",
};

const ALLOWED_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/heic": ".heic",
  "image/webp": ".webp",
};

/** Next due = date given + duration years, if not supplied. */
function withDue<T extends { dateAdministered?: Date; durationYears?: number | null; nextDueDate?: Date | null }>(v: T): T {
  if (v.nextDueDate || !v.durationYears || !v.dateAdministered) return v;
  const d = new Date(v.dateAdministered);
  d.setUTCFullYear(d.getUTCFullYear() + v.durationYears);
  return { ...v, nextDueDate: d };
}

async function scopedVaccination(user: Parameters<typeof orgScope>[0], id: string) {
  const v = await prisma.vaccination.findFirst({ where: { id, animal: orgScope(user) } });
  if (!v) throw notFound("Vaccination");
  return v;
}

export default async function recordRoutes(app: FastifyInstance) {
  // Shelters may add PRIOR_RECORD vaccinations for their animals; clinic adds anything.
  app.post("/api/animals/:id/vaccinations", async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    const animal = await scopedAnimal(u, id);
    const body = withDue(parse(vaccineBody, req.body));
    if (!isClinic(u) && body.source !== "PRIOR_RECORD") throw forbidden("Shelters can only add prior vaccination records");
    const v = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Animal" WHERE "id" = ${id} FOR UPDATE`;
      const v = await tx.vaccination.create({ data: { ...body, animalId: id, administeredById: isClinic(u) ? u.id : null } });
      const code = VACCINE_CODE[body.type];
      if (body.source === "ADMINISTERED_HERE" && code) await signOffByCode(tx, animal, code, u);
      await audit(u, "vaccination.create", "Vaccination", v.id, null, v, tx);
      return v;
    });
    publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id });
    reply.code(201);
    return v;
  });

  app.patch("/api/vaccinations/:id", async (req) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    const before = await scopedVaccination(u, id);
    const v = await prisma.vaccination.update({ where: { id }, data: withDue(parse(vaccineBody.partial(), req.body)) });
    await audit(u, "vaccination.update", "Vaccination", id, before, v);
    return v;
  });

  // Standardized rabies certificate, filled from the animal + vaccination record.
  // GET streams it; POST (clinic) also files a copy on the animal's record.
  const certificate = async (vaccinationId: string) => {
    const v = await prisma.vaccination.findUniqueOrThrow({ where: { id: vaccinationId } });
    if (v.type !== "RABIES") throw badRequest("Certificates are generated for rabies vaccinations");
    const animal = await prisma.animal.findUniqueOrThrow({ where: { id: v.animalId }, include: animalInclude });
    const pdf = await rabiesCertificatesPdf([animal], v.id);
    return { pdf, v, filename: `Rabies-${voucher(animal.voucherSeq)}-${animal.name.replace(/[^w-]+/g, "_")}.pdf` };
  };

  app.get("/api/vaccinations/:id/certificate.pdf", async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    await scopedVaccination(u, id);
    const { pdf, filename } = await certificate(id);
    reply.header("content-type", "application/pdf").header("content-disposition", `inline; filename="${filename}"`);
    return pdf;
  });

  app.post("/api/vaccinations/:id/certificate", async (req, reply) => {
    const u = requireClinic(req);
    const { id } = parse(idParam, req.params);
    await scopedVaccination(u, id);
    const { pdf, v, filename } = await certificate(id);
    const stored = await putFile(pdf, ".pdf");
    const doc = await prisma.document.create({
      data: {
        animalId: v.animalId, vaccinationId: v.id, kind: "RABIES_CERT_GENERATED", filename,
        mimeType: "application/pdf", sizeBytes: stored.size, sha256: stored.sha256, storageKey: stored.key, uploadedById: u.id,
      },
      omit: { storageKey: true },
    });
    await audit(u, "document.generate", "Document", doc.id, null, doc);
    reply.code(201);
    return doc;
  });

  // Upload (multipart: field "file", optional "kind", "vaccinationId").
  app.post("/api/animals/:id/documents", async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    const animal = await scopedAnimal(u, id);
    const file = await req.file();
    if (!file) throw badRequest("No file uploaded");
    const ext = ALLOWED_TYPES[file.mimetype];
    if (!ext) throw badRequest("Only PDF or image files are accepted");
    const buf = await file.toBuffer(); // throws if over the multipart size limit
    const fields = Object.fromEntries(
      Object.entries(file.fields).flatMap(([k, f]) => (f && "value" in f ? [[k, String(f.value)]] : [])),
    );
    const meta = parse(
      z.object({
        kind: z.enum(["RABIES_CERT_UPLOAD", "VACCINE_RECORD", "OTHER"]).default("RABIES_CERT_UPLOAD"),
        vaccinationId: z.string().optional(),
      }),
      fields,
    );
    if (meta.vaccinationId) {
      const v = await scopedVaccination(u, meta.vaccinationId);
      if (v.animalId !== id) throw badRequest("Vaccination belongs to a different animal");
    }
    const stored = await putFile(buf, ext);
    const doc = await prisma.document.create({
      data: {
        animalId: id, vaccinationId: meta.vaccinationId, kind: meta.kind,
        filename: path.basename(file.filename).slice(0, 200), mimeType: file.mimetype,
        sizeBytes: stored.size, sha256: stored.sha256, storageKey: stored.key, uploadedById: u.id,
      },
      omit: { storageKey: true },
    });
    await audit(u, "document.upload", "Document", doc.id, null, doc);
    publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id });
    reply.code(201);
    return doc;
  });

  app.get("/api/documents/:id/download", async (req, reply) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    const doc = await prisma.document.findFirst({ where: { id, animal: orgScope(u) } });
    if (!doc) throw notFound("Document");
    const buf = await getFile(doc.storageKey);
    const disposition = req.query && (req.query as { inline?: string }).inline ? "inline" : "attachment";
    reply
      .header("content-type", doc.mimeType)
      .header("content-disposition", `${disposition}; filename="${doc.filename.replace(/"/g, "")}"`)
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "private, no-store");
    return buf;
  });
}
