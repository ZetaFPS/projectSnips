import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import {
  createSession, destroySession, hashPassword, requireAdmin, requireUser, verifyPassword,
} from "../lib/auth.js";
import { audit } from "../lib/audit.js";
import { badRequest, unauthorized } from "../lib/errors.js";
import { toE164 } from "../lib/format.js";
import { publish } from "../lib/realtime.js";
import { ORG_COLORS, optStr, parse } from "./_util.js";

const password = z.string().min(10, "Password must be at least 10 characters").max(200);
const phone = z.string().trim().min(7).max(20).transform(toE164);

const credentials = z
  .object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().email().optional(),
    phone: phone.optional(),
    password,
  })
  .refine((u) => u.email || u.phone, "Email or phone is required");

export const orgFields = z.object({
  name: z.string().trim().min(1).max(150),
  type: z.enum(["RESCUE", "ANIMAL_CONTROL", "OTHER"]).default("RESCUE"),
  contactName: z.string().trim().min(1).max(100),
  contactPhone: phone,
  contactEmail: z.string().trim().email().optional().nullable(),
  pickupName: optStr,
  pickupPhone: phone.optional().nullable(),
  address: optStr,
  notes: optStr,
  notifyEachAnimal: z.boolean().optional(),
  // Intake form: "Who is responsible for billing?"
  billingName: optStr,
  billingEmail: z.string().trim().email().optional().nullable(),
});

const publicUser = (u: { id: string; name: string; email: string | null; phone: string | null; role: string; organizationId: string | null }) => ({
  id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, organizationId: u.organizationId,
});

export default async function authRoutes(app: FastifyInstance) {
  // Shelter self-signup: creates the organization profile and its first user.
  app.post("/api/auth/register-org", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req, reply) => {
    const body = parse(z.object({ organization: orgFields, user: credentials }), req.body);
    const orgCount = await prisma.organization.count();
    const user = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: { ...body.organization, color: ORG_COLORS[orgCount % ORG_COLORS.length]! },
      });
      const u = await tx.user.create({
        data: {
          name: body.user.name,
          email: body.user.email,
          phone: body.user.phone,
          passwordHash: await hashPassword(body.user.password),
          role: "ORG",
          organizationId: org.id,
        },
      });
      await audit({ id: u.id, name: u.name, role: "ORG", organizationId: org.id }, "organization.create", "Organization", org.id, null, org, tx);
      return u;
    });
    publish({ type: "org.updated", organizationId: user.organizationId });
    const session = await createSession(reply, user.id, req.headers["user-agent"]);
    reply.code(201);
    return { user: publicUser(user), token: session.token };
  });

  // Login with email or phone + password.
  app.post("/api/auth/login", { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } }, async (req, reply) => {
    const { identifier, password: pw } = parse(
      z.object({ identifier: z.string().trim().min(3), password: z.string().min(1) }),
      req.body,
    );
    const where = identifier.includes("@") ? { email: identifier.toLowerCase() } : { phone: toE164(identifier) };
    const user = await prisma.user.findUnique({ where });
    // Same error either way so accounts can't be enumerated.
    if (!user || !user.active || !(await verifyPassword(pw, user.passwordHash))) {
      throw unauthorized("Incorrect login or password");
    }
    const session = await createSession(reply, user.id, req.headers["user-agent"]);
    return { user: publicUser(user), token: session.token };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    await destroySession(req, reply);
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => {
    const u = requireUser(req);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id }, include: { organization: true } });
    return { user: publicUser(user), organization: user.organization };
  });

  // Admin creates clinic staff/admin accounts, or extra users for an organization.
  app.post("/api/users", async (req, reply) => {
    const admin = requireAdmin(req);
    const body = parse(
      z.intersection(
        credentials,
        z.object({ role: z.enum(["ADMIN", "STAFF", "ORG"]), organizationId: z.string().optional() }),
      ),
      req.body,
    );
    if (body.role === "ORG" && !body.organizationId) throw badRequest("organizationId required for ORG users");
    const user = await prisma.user.create({
      data: {
        name: body.name,
        email: body.email,
        phone: body.phone,
        passwordHash: await hashPassword(body.password),
        role: body.role,
        organizationId: body.role === "ORG" ? body.organizationId : null,
      },
    });
    await audit(admin, "user.create", "User", user.id, null, publicUser(user));
    reply.code(201);
    return publicUser(user);
  });

  app.get("/api/users", async (req) => {
    requireAdmin(req);
    const users = await prisma.user.findMany({ orderBy: { createdAt: "asc" } });
    return users.map((u) => ({ ...publicUser(u), active: u.active }));
  });
}
