import { z, type ZodTypeAny } from "zod";
import { prisma } from "../db.js";
import { orgScope, type AuthUser } from "../lib/auth.js";
import { notFound } from "../lib/errors.js";

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  return schema.parse(data); // ZodError -> 400 in the error handler
}

/** Loads an animal the caller is allowed to see, or 404. */
export async function scopedAnimal(user: AuthUser, id: string) {
  const a = await prisma.animal.findFirst({ where: { id, ...orgScope(user) } });
  if (!a) throw notFound("Animal");
  return a;
}

/** Ensures the caller may access this organization, or 404. */
export function assertOrgAccess(user: AuthUser, organizationId: string) {
  const scope = orgScope(user);
  if (scope.organizationId && scope.organizationId !== organizationId) throw notFound("Organization");
}

export const idParam = z.object({ id: z.string().min(1) });
export const optStr = z.string().trim().max(500).optional().nullable();
export const dateStr = z.coerce.date();

export const ORG_COLORS = [
  "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2",
  "#db2777", "#65a30d", "#4f46e5", "#ca8a04", "#0d9488", "#7c3aed",
];
