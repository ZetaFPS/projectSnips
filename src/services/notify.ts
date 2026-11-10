import type { Animal } from "@prisma/client";
import { prisma } from "../db.js";
import { config } from "../config.js";
import { publish } from "../lib/realtime.js";
import { sendSms } from "./sms.js";

async function record(
  organizationId: string,
  eventId: string,
  animalId: string | null,
  kind: string,
  to: string,
  body: string,
) {
  const r = await sendSms(to, body);
  const n = await prisma.notification.create({
    data: { organizationId, eventId, animalId, kind, to, body, status: r.status, providerId: r.providerId, error: r.error },
  });
  publish({ type: "notification.created", organizationId, eventId, id: n.id });
  return n;
}

/**
 * Called after an animal moves to READY_FOR_PICKUP.
 *  - If the org opted in, texts the pickup contact about this animal.
 *  - When every animal for the org at this event is ready (FR-004), texts the
 *    primary contact (and pickup person) once.
 */
export async function onAnimalReady(animal: Animal) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: animal.organizationId } });
  const pickupTo = org.pickupPhone ?? org.contactPhone;

  if (org.notifyEachAnimal) {
    await record(org.id, animal.eventId, animal.id, "ANIMAL_READY", pickupTo,
      `${config.CLINIC_NAME}: ${animal.name} is ready for pickup.`);
  }

  const remaining = await prisma.animal.count({
    where: {
      organizationId: org.id,
      eventId: animal.eventId,
      voidedAt: null,
      status: { notIn: ["READY_FOR_PICKUP", "PICKED_UP"] },
    },
  });
  if (remaining > 0) return;

  const already = await prisma.notification.findFirst({
    where: { organizationId: org.id, eventId: animal.eventId, kind: "ALL_READY", status: { in: ["SENT", "SKIPPED"] } },
  });
  if (already) return;

  const total = await prisma.animal.count({ where: { organizationId: org.id, eventId: animal.eventId, voidedAt: null } });
  const body = `${config.CLINIC_NAME}: All ${total} of ${org.name}'s animals are done and ready for pickup.`;
  const recipients = new Set([org.contactPhone, pickupTo]);
  for (const to of recipients) await record(org.id, animal.eventId, null, "ALL_READY", to, body);
}
