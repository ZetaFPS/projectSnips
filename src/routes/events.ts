import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireUser } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { dateStr, idParam, optStr, parse } from "./_util.js";

const eventBody = z.object({
  name: z.string().trim().min(1).max(150),
  date: dateStr,
  location: optStr,
  status: z.enum(["UPCOMING", "ACTIVE", "CLOSED"]).optional(),
});

export default async function eventRoutes(app: FastifyInstance) {
  app.get("/api/events", async (req) => {
    requireUser(req);
    return prisma.event.findMany({ orderBy: { date: "desc" } });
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
