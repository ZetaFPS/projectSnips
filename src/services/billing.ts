import type { Animal, AnimalStatus, Charge } from "@prisma/client";
import { prisma, type Tx } from "../db.js";
import { voucher } from "../lib/format.js";

export const DONE_STATUSES: AnimalStatus[] = ["COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"];

/** Starting price list. Placeholder amounts: the admin edits these via PUT /api/price-rules/:code. */
export const DEFAULT_PRICE_RULES = [
  { code: "CAT_SPAY", description: "Feline spay", species: "CAT", sex: "FEMALE", amountCents: 7500 },
  { code: "CAT_NEUTER", description: "Feline neuter", species: "CAT", sex: "MALE", amountCents: 5500 },
  { code: "DOG_SPAY", description: "Canine spay", species: "DOG", sex: "FEMALE", amountCents: 15000 },
  { code: "DOG_NEUTER", description: "Canine neuter", species: "DOG", sex: "MALE", amountCents: 12000 },
  { code: "RABIES_VACCINE", description: "Rabies vaccine", amountCents: 1500 },
  { code: "FVRCP_VACCINE", description: "FVRCP vaccine", amountCents: 1500 },
  { code: "MICROCHIP", description: "Microchip", amountCents: 2500 },
  { code: "PREGNANT_SPAY", description: "Pregnant/in-heat spay surcharge", species: "CAT", sex: "FEMALE", amountCents: 2500 },
] as const;

/** Default procedure code for an animal, e.g. CAT_SPAY / DOG_NEUTER. */
export function procedureCode(a: Pick<Animal, "species" | "sex">): string | null {
  if (a.sex === "UNKNOWN") return null;
  return `${a.species}_${a.sex === "FEMALE" ? "SPAY" : "NEUTER"}`;
}

/** Adds the price-list procedure charge to a newly registered animal. */
export async function addDefaultCharges(tx: Tx, animal: Animal, createdById: string) {
  const code = procedureCode(animal);
  if (!code) return;
  const rule = await tx.priceRule.findFirst({ where: { code, active: true } });
  if (!rule) return;
  await tx.charge.create({
    data: {
      organizationId: animal.organizationId,
      eventId: animal.eventId,
      animalId: animal.id,
      kind: "PROCEDURE",
      description: rule.description,
      amountCents: rule.amountCents,
      priceRuleCode: rule.code,
      createdById,
    },
  });
}

export type OrgPaymentStatus = "UNPAID" | "PENDING" | "PAID" | "FAILED";

/**
 * The group bill for one organization at one event: per-animal quotes, group-level
 * lines, total, amount paid, balance, payment status and whether payment is open
 * (only once every animal has finished processing).
 */
export async function orgBill(organizationId: string, eventId: string) {
  const [org, animals, groupCharges, payments] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: organizationId } }),
    prisma.animal.findMany({
      where: { organizationId, eventId, voidedAt: null },
      include: { charges: { orderBy: { createdAt: "asc" } } },
      orderBy: { voucherSeq: "asc" },
    }),
    prisma.charge.findMany({
      where: { organizationId, eventId, animalId: null },
      orderBy: { createdAt: "asc" },
    }),
    prisma.payment.findMany({ where: { organizationId, eventId }, orderBy: { createdAt: "desc" } }),
  ]);

  const line = (c: Charge) => ({
    id: c.id,
    kind: c.kind,
    description: c.description,
    amountCents: c.amountCents,
  });

  const animalQuotes = animals.map((a) => ({
    animalId: a.id,
    voucher: voucher(a.voucherSeq),
    name: a.name,
    status: a.status,
    lines: a.charges.map(line),
    subtotalCents: a.charges.reduce((s, c) => s + c.amountCents, 0),
  }));

  const animalsTotal = animalQuotes.reduce((s, q) => s + q.subtotalCents, 0);
  const groupTotal = groupCharges.reduce((s, c) => s + c.amountCents, 0);
  const totalCents = animalsTotal + groupTotal;
  const paidCents = payments.filter((p) => p.status === "PAID").reduce((s, p) => s + p.amountCents, 0);
  const balanceCents = totalCents - paidCents;

  let paymentStatus: OrgPaymentStatus = "UNPAID";
  if (totalCents > 0 && balanceCents <= 0) paymentStatus = "PAID";
  else if (payments.some((p) => p.status === "PENDING")) paymentStatus = "PENDING";
  else if (payments[0]?.status === "FAILED") paymentStatus = "FAILED";

  const allDone = animals.length > 0 && animals.every((a) => DONE_STATUSES.includes(a.status));

  return {
    organization: { id: org.id, name: org.name, color: org.color },
    eventId,
    animalCount: animals.length,
    animals: animalQuotes,
    groupLines: groupCharges.map(line),
    animalsTotalCents: animalsTotal,
    groupAdjustmentsCents: groupTotal,
    totalCents,
    paidCents,
    balanceCents,
    paymentStatus,
    allAnimalsDone: allDone,
    readyToPay: allDone && balanceCents > 0,
    payments: payments.map((p) => ({
      id: p.id,
      amountCents: p.amountCents,
      status: p.status,
      method: p.method,
      reference: p.reference,
      createdAt: p.createdAt,
      paidAt: p.paidAt,
    })),
  };
}

export type OrgBill = Awaited<ReturnType<typeof orgBill>>;
