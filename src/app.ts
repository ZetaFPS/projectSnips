import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import { config } from "./config.js";
import { prisma } from "./db.js";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COOKIE, loadUser } from "./lib/auth.js";
import { HttpError } from "./lib/errors.js";
import authRoutes from "./routes/auth.js";
import organizationRoutes from "./routes/organizations.js";
import eventRoutes from "./routes/events.js";
import animalRoutes from "./routes/animals.js";
import billingRoutes from "./routes/billing.js";
import recordRoutes from "./routes/records.js";
import controlledRoutes from "./routes/controlled.js";
import dashboardRoutes from "./routes/dashboard.js";
import clinicalDocRoutes from "./routes/clinical-docs.js";
import reportRoutes from "./routes/reports.js";

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");

export async function buildApp(opts: { logger?: boolean; rateLimit?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? true, trustProxy: true });

  await app.register(cookie);
  // Pages hosted on another site (or the iOS app) call this API cross-origin with a
  // Bearer token. Only explicitly listed origins are allowed; no cookies cross-site.
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || config.ALLOWED_ORIGINS.includes(origin.replace(/\/$/, ""))),
    credentials: false,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["authorization", "content-type", "x-requested-with"],
    exposedHeaders: ["content-disposition"],
    maxAge: 86400,
  });
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
  await app.register(rateLimit, { global: false, ...(opts.rateLimit === false ? { max: 1_000_000 } : {}) });

  app.decorateRequest("user", null);
  app.addHook("onRequest", loadUser);

  // CSRF defence for cookie-authenticated, state-changing requests: a browser
  // can't set this header cross-site without CORS (which we don't enable).
  app.addHook("onRequest", async (req, reply) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
    if (req.url.startsWith("/api/webhooks/")) return;
    if (req.headers.authorization?.startsWith("Bearer ")) return;
    if (!req.cookies[COOKIE]) return; // no ambient credentials, nothing to forge
    if (req.headers["x-requested-with"] !== "snips") {
      return reply.code(403).send({ error: "Missing X-Requested-With header", code: "CSRF" });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message, code: err.code });
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: "Invalid input", code: "VALIDATION", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === "P2002") return reply.code(409).send({ error: "Already exists", code: "DUPLICATE", target: err.meta?.target });
      if (err.code === "P2025") return reply.code(404).send({ error: "Not found", code: "NOT_FOUND" });
    }
    const e = err as { statusCode?: number; message: string; code?: string };
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message, code: e.code });
    req.log.error(err);
    return reply.code(500).send({ error: "Internal server error" });
  });

  await app.register(authRoutes);
  await app.register(organizationRoutes);
  await app.register(eventRoutes);
  await app.register(animalRoutes);
  await app.register(billingRoutes);
  await app.register(recordRoutes);
  await app.register(controlledRoutes);
  await app.register(dashboardRoutes);
  await app.register(clinicalDocRoutes);
  await app.register(reportRoutes);

  // Also touches the database, so the keep-alive ping keeps Supabase's free
  // project from pausing between events.
  app.get("/api/health", async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false, error: "database unavailable" });
    }
  });

  await app.register(fastifyStatic, { root: publicDir });

  return app;
}
