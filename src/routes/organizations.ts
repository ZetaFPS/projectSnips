import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { isClinic, orgScope, requireAdmin, requireUser } from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { forbidden, notFound } from "../lib/errors.js";
import { publish } from "../lib/realtime.js";
import { orgFields } from "./auth.js";
import { assertOrgAccess, idParam, parse } from "./_util.js";

export default async function organizationRoutes(app: FastifyInstance) {
  app.get("/api/organizations", async (req) => {
    const u = requireUser(req);
    const scope = orgScope(u);
    return prisma.organization.findMany({
      where: scope.organizationId ? { id: scope.organizationId } : {},
      orderBy: { name: "asc" },
      include: { _count: { select: { animals: { where: { voidedAt: null } } } } },
    });
  });

  app.get("/api/organizations/:id", async (req) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    assertOrgAccess(u, id);
    const org = await prisma.organization.findUnique({
      where: { id },
      include: { users: isClinic(u) ? { select: { id: true, name: true, email: true, phone: true } } : false },
    });
    if (!org) throw notFound("Organization");
    return org;
  });

  // Orgs can update their own profile/contact info; color is admin-only.
  app.patch("/api/organizations/:id", async (req) => {
    const u = requireUser(req);
    const { id } = parse(idParam, req.params);
    assertOrgAccess(u, id);
    const data = parse(
      orgFields.partial().extend({
        color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
        cornerstoneClientId: z.string().trim().max(50).optional().nullable(),
      }),
      req.body,
    );
    if (data.color) requireAdmin(req);
    if (data.cornerstoneClientId !== undefined && !isClinic(u)) throw forbidden("Only the clinic can set the Cornerstone client ID");
    const before = await prisma.organization.findUnique({ where: { id } });
    if (!before) throw notFound("Organization");
    const org = await prisma.organization.update({ where: { id }, data });
    await audit(u, "organization.update", "Organization", id, before, org);
    publish({ type: "org.updated", organizationId: id });
    return org;
  });
}
