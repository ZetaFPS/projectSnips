// Controlled substance log (FR-011). Append-only entries against a specific
// container, with a running balance. Field set needs legal review before go-live.
import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma, type Tx } from "../db.js";
import { requireAdmin, requireClinic } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { publish } from "../lib/realtime.js";
import { dateStr, idParam, optStr, parse, scopedAnimal } from "./_util.js";

const dec = z.number().nonnegative().max(100000);

async function remainingMl(tx: Tx, containerId: string): Promise<Prisma.Decimal> {
  const c = await tx.drugContainer.findUniqueOrThrow({ where: { id: containerId } });
  const used = await tx.controlledSubstanceEntry.aggregate({ where: { containerId }, _sum: { volumeMl: true } });
  return c.initialVolumeMl.minus(used._sum.volumeMl ?? 0);
}

export default async function controlledRoutes(app: FastifyInstance) {
  app.get("/api/drug-containers", async (req) => {
    requireClinic(req);
    const { open } = parse(z.object({ open: z.coerce.boolean().optional() }), req.query);
    const containers = await prisma.drugContainer.findMany({
      where: open ? { closedAt: null } : {},
      orderBy: { openedAt: "desc" },
    });
    return Promise.all(containers.map(async (c) => ({ ...c, remainingMl: (await remainingMl(prisma, c.id)).toString() })));
  });

  app.post("/api/drug-containers", async (req, reply) => {
    const u = requireAdmin(req);
    const body = parse(
      z.object({
        drugName: z.string().trim().min(1).max(100),
        schedule: z.enum(["II", "III", "IV", "V"]),
        concentrationMgPerMl: dec.positive(),
        initialVolumeMl: dec.positive(),
        lotNumber: z.string().trim().min(1).max(50),
        expirationDate: dateStr,
        bottleLabel: optStr,
      }),
      req.body,
    );
    const c = await prisma.drugContainer.create({ data: { ...body, createdById: u.id } });
    await audit(u, "drugContainer.create", "DrugContainer", c.id, null, c);
    reply.code(201);
    return c;
  });

  app.post("/api/drug-containers/:id/close", async (req) => {
    const u = requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const before = await prisma.drugContainer.findUnique({ where: { id } });
    if (!before) throw notFound("Container");
    const c = await prisma.drugContainer.update({ where: { id }, data: { closedAt: new Date() } });
    await audit(u, "drugContainer.close", "DrugContainer", id, before, { ...c, remainingMl: (await remainingMl(prisma, id)).toString() });
    return c;
  });

  app.post("/api/controlled-entries", async (req, reply) => {
    const u = requireClinic(req);
    const body = parse(
      z.object({
        containerId: z.string(),
        animalId: z.string().optional(),
        kind: z.enum(["ADMINISTER", "WASTE", "CORRECTION", "ADJUSTMENT"]).default("ADMINISTER"),
        doseMg: dec.optional(),
        volumeMl: z.number().min(-100000).max(100000),
        route: optStr,
        administeredAt: dateStr.optional(),
        witnessName: optStr,
        notes: z.string().max(2000).optional(),
        correctsId: z.string().optional(),
      }),
      req.body,
    );
    if (body.kind === "ADMINISTER" && !body.animalId) throw badRequest("animalId required to administer");
    if (body.kind === "WASTE" && !body.witnessName) throw badRequest("Waste must be witnessed");
    if (body.kind === "CORRECTION" && (!body.correctsId || !body.notes)) throw badRequest("Corrections need correctsId and notes");
    if (["ADMINISTER", "WASTE"].includes(body.kind) && body.volumeMl <= 0) throw badRequest("volumeMl must be positive");
    const animal = body.animalId ? await scopedAnimal(u, body.animalId) : null;

    const entry = await prisma.$transaction(async (tx) => {
      // Lock the container row so concurrent entries can't overdraw it.
      await tx.$queryRaw`SELECT id FROM "DrugContainer" WHERE id = ${body.containerId} FOR UPDATE`;
      const c = await tx.drugContainer.findUnique({ where: { id: body.containerId } });
      if (!c) throw notFound("Container");
      if (c.closedAt) throw conflict("Container is closed");
      const left = await remainingMl(tx, c.id);
      if (left.minus(body.volumeMl).isNegative()) throw conflict(`Only ${left.toString()} mL remaining in this container`);
      const e = await tx.controlledSubstanceEntry.create({ data: { ...body, administeredById: u.id } });
      await audit(u, "controlled.entry", "ControlledSubstanceEntry", e.id, null, e, tx);
      return { ...e, remainingMl: left.minus(body.volumeMl).toString() };
    });
    if (animal) publish({ type: "animal.updated", organizationId: animal.organizationId, eventId: animal.eventId, id: animal.id });
    reply.code(201);
    return entry;
  });

  app.get("/api/controlled-entries", async (req) => {
    requireClinic(req);
    const q = parse(z.object({ containerId: z.string().optional(), animalId: z.string().optional() }), req.query);
    return prisma.controlledSubstanceEntry.findMany({
      where: q,
      orderBy: { administeredAt: "asc" },
      include: { container: { select: { drugName: true, schedule: true, lotNumber: true, bottleLabel: true } } },
    });
  });
}
