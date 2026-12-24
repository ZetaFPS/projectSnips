import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireUser } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { dateStr, idParam, optStr, parse } from "./_util.js";

const limit = z.number().int().min(0).max(10_000).optional().nullable();
const eventBody = z.object({
  name: z.string().trim().min(1).max(150),
  date: dateStr,
  location: optStr,
  status: z.enum(["UPCOMING", "ACTIVE", "CLOSED"]).optional(),
  maxCats: limit, // null = no limit
  maxDogs: limit,
});

export default async function eventRoutes(app: FastifyInstance) {
  app.get("/api/events", async (req) => {
    requireUser(req);
    const [events, counts] = await Promise.all([
      prisma.event.findMany({ orderBy: { date: "desc" } }),
      prisma.animal.groupBy({ by: ["eventId", "species"], where: { voidedAt: null }, _count: true }),
    ]);
    const n = (id: string, species: string) => counts.find((c) => c.eventId === id && c.species === species)?._count ?? 0;
    return events.map((e) => ({ ...e, catCount: n(e.id, "CAT"), dogCount: n(e.id, "DOG") }));
  });

  app.post("/api/events", async (req, reply) => {
    const u = requireAdmin(req);
    const ev = await prisma.event.create({ data: parse(eventBody, req.body) });
    await audit(u, "event.create", "Event", ev.id, null, ev);
    reply.code(201);
    return ev;
  });

  app.patch("/api/events/:id", async (req) => {
    const u = requireAdmin(req);
    const { id } = parse(idParam, req.params);
    const before = await prisma.event.findUniqueOrThrow({ where: { id } });
    const ev = await prisma.event.update({ where: { id }, data: parse(eventBody.partial(), req.body) });
    await audit(u, "event.update", "Event", id, before, ev);
    return ev;
  });
}
