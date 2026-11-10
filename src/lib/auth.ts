import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@prisma/client";
import { prisma } from "../db.js";
import { isProd } from "../config.js";
import { forbidden, unauthorized } from "./errors.js";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const SCRYPT = { N: 16384, r: 8, p: 1 };
const SESSION_DAYS = 14;
export const COOKIE = "snips_session";

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, saltB64, hashB64] = stored.split("$");
  if (alg !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scryptAsync(password, Buffer.from(saltB64, "base64"), expected.length, SCRYPT);
  return timingSafeEqual(expected, actual);
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export interface AuthUser {
  id: string;
  name: string;
  role: Role;
  organizationId: string | null;
}

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

/** Creates a server-side session. Token goes in an httpOnly cookie (web) and is also
 *  returned in the body so the iOS app can send it as `Authorization: Bearer`. */
export async function createSession(reply: FastifyReply, userId: string, userAgent?: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await prisma.session.create({ data: { tokenHash: sha256(token), userId, expiresAt, userAgent } });
  reply.setCookie(COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return { token, expiresAt };
}

function tokenFrom(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith("Bearer ")) return h.slice(7);
  return req.cookies[COOKIE];
}

export async function destroySession(req: FastifyRequest, reply: FastifyReply) {
  const token = tokenFrom(req);
  if (token) await prisma.session.deleteMany({ where: { tokenHash: sha256(token) } });
  reply.clearCookie(COOKIE, { path: "/" });
}

/** onRequest hook: resolves req.user from the session, if any. */
export async function loadUser(req: FastifyRequest) {
  req.user = null;
  const token = tokenFrom(req);
  if (!token) return;
  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) return;
  const { id, name, role, organizationId } = session.user;
  req.user = { id, name, role, organizationId };
}

// ─── Authorization guards ───────────────────────────────────────────────────

export function requireUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

/** ADMIN or STAFF (clinic side). */
export function requireClinic(req: FastifyRequest): AuthUser {
  const u = requireUser(req);
  if (u.role !== "ADMIN" && u.role !== "STAFF") throw forbidden();
  return u;
}

export function requireAdmin(req: FastifyRequest): AuthUser {
  const u = requireUser(req);
  if (u.role !== "ADMIN") throw forbidden("Administrator access required");
  return u;
}

export const isClinic = (u: AuthUser) => u.role === "ADMIN" || u.role === "STAFF";

/**
 * Row-scope filter. Every query on org-owned data goes through this, so an ORG
 * user can never read or touch another organization's records.
 */
export function orgScope(u: AuthUser): { organizationId?: string } {
  if (isClinic(u)) return {};
  if (!u.organizationId) throw forbidden();
  return { organizationId: u.organizationId };
}
