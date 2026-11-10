import type { Prisma } from "@prisma/client";
import { prisma, type Tx } from "../db.js";
import type { AuthUser } from "./auth.js";

const json = (v: unknown) =>
  v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);

export async function audit(
  actor: AuthUser | null,
  action: string,
  entityType: string,
  entityId: string,
  before?: unknown,
  after?: unknown,
  tx: Tx = prisma,
) {
  await tx.auditLog.create({
    data: {
      actorId: actor?.id,
      actorRole: actor?.role,
      action,
      entityType,
      entityId,
      before: json(before),
      after: json(after),
    },
  });
}
