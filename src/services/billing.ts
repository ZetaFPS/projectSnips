import type { Animal, AnimalStatus, Charge, WorkStatus } from "@prisma/client";
import { prisma, type Tx } from "../db.js";
import { conflict } from "../lib/errors.js";
import { voucher } from "../lib/format.js";

export const DONE_STATUSES: AnimalStatus[] = ["COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"];

/** Starting price list, from the SNIPs Surgery Intake Form (Nov 2026). Admins edit these in Settings > Prices. */
export const DEFAULT_PRICE_RULES = [
  { code: "CAT_SPAY", description: "Feline spay", species: "CAT", sex: "FEMALE", amountCents: 16000 },
  { code: "CAT_NEUTER", description: "Feline neuter", species: "CAT", sex: "MALE", amountCents: 12000 },
  { code: "DOG_SPAY", description: "Canine spay", species: "DOG", sex: "FEMALE", amountCents: 32000 },
  { code: "DOG_NEUTER", description: "Canine neuter", species: "DOG", sex: "MALE", amountCents: 30000 },
  { code: "RABIES_VACCINE", description: "Rabies vaccine (included)", amountCents: 0 },
  { code: "FVRCP_VACCINE", description: "Feline distemper (FVRCP) (included)", species: "CAT", amountCents: 0 },
  { code: "DHPP_VACCINE", description: "Canine distemper (DHLPP) (included)", species: "DOG", amountCents: 0 },
  { code: "MICROCHIP_LVH", description: "Implant microchip (LVH provides chip)", amountCents: 4500 },
  { code: "MICROCHIP_RESCUE", description: "Implant microchip (rescue provides chip)", amountCents: 1500 },
  { code: "TATTOO", description: "Tattoo (single line on abdomen)", amountCents: 1000 },
  { code: "FELV_FIV_LVH", description: "FeLV/FIV test (LVH provides test)", species: "CAT", amountCents: 5000 },
  { code: "FELV_FIV_RESCUE", description: "FeLV/FIV test (rescue provides test)", species: "CAT", amountCents: 2500 },
  { code: "HEARTWORM_SNAP", description: "Heartworm SNAP test", species: "DOG", amountCents: 4800 },
  // Extra vaccines the clinic can add at drop-off. Off until an admin sets a price.
  { code: "FELV_VACCINE", description: "Feline leukemia (FeLV) vaccine", species: "CAT", amountCents: 0, active: false },
  { code: "BORDETELLA_VACCINE", description: "Bordetella (kennel cough) vaccine", species: "DOG", amountCents: 0, active: false },
  { code: "PREGNANT_SPAY", description: "Pregnant/in-heat spay surcharge", species: "CAT", sex: "FEMALE", amountCents: 2500 },
  // CT voucher credits (negative): subtracted from the rescue's bill; LVH bills the state for them monthly.
  // Amounts are set by an admin under Settings > Prices.
  { code: "CT_VOUCHER_CAT_SPAY", description: "CT voucher credit (feline spay)", species: "CAT", sex: "FEMALE", amountCents: 0 },
  { code: "CT_VOUCHER_CAT_NEUTER", description: "CT voucher credit (feline neuter)", species: "CAT", sex: "MALE", amountCents: 0 },
  { code: "CT_VOUCHER_DOG_SPAY", description: "CT voucher credit (canine spay)", species: "DOG", sex: "FEMALE", amountCents: 0 },
  { code: "CT_VOUCHER_DOG_NEUTER", description: "CT voucher credit (canine neuter)", species: "DOG", sex: "MALE", amountCents: 0 },
] as const;

export const CT_VOUCHER_PREFIX = "CT_VOUCHER_";
export const isVoucherCode = (code: string | null | undefined) => Boolean(code?.startsWith(CT_VOUCHER_PREFIX));
/** Bill line text for a voucher credit, e.g. "CT voucher #2026-1188 credit". */
export const voucherLineText = (num: string) => `CT voucher #${num} credit`;

/** Intake form: vaccines included in the package (up to 2), and which species each is for. */
export const PACKAGE_VACCINES = {
  RABIES: { code: "RABIES_VACCINE", label: "Rabies", species: ["CAT", "DOG"] },
  FVRCP: { code: "FVRCP_VACCINE", label: "Feline distemper (FVRCP)", species: ["CAT"] },
  DHPP: { code: "DHPP_VACCINE", label: "Canine distemper (DHLPP)", species: ["DOG"] },
} as const;
export const MAX_PACKAGE_VACCINES = 2;

/** Intake form: "Additional Services". Pairs in the same group are either/or. */
export const ADDITIONAL_SERVICES = {
  MICROCHIP_LVH: { group: "microchip", species: ["CAT", "DOG"] },
  MICROCHIP_RESCUE: { group: "microchip", species: ["CAT", "DOG"] },
  TATTOO: { group: "tattoo", species: ["CAT", "DOG"] },
  FELV_FIV_LVH: { group: "felv", species: ["CAT"] },
  FELV_FIV_RESCUE: { group: "felv", species: ["CAT"] },
  HEARTWORM_SNAP: { group: "heartworm", species: ["DOG"] },
} as const;
export type ServiceCode = keyof typeof ADDITIONAL_SERVICES;
export type PackageVaccine = keyof typeof PACKAGE_VACCINES;

/** Default procedure code for an animal, e.g. CAT_SPAY / DOG_NEUTER. */
export function procedureCode(a: Pick<Animal, "species" | "sex">): string | null {
  if (a.sex === "UNKNOWN" || a.species === "OTHER") return null;
  return `${a.species}_${a.sex === "FEMALE" ? "SPAY" : "NEUTER"}`;
}

type Selectable = Pick<Animal, "species" | "sex" | "requestedVaccines" | "requestedServices" | "ctVoucherNumber">;

/** CT voucher credit code for an animal with a voucher # (needs species + sex to pick the amount). */
export function voucherCode(a: Pick<Animal, "species" | "sex" | "ctVoucherNumber">): string | null {
  const proc = procedureCode(a);
  return a.ctVoucherNumber?.trim() && proc ? CT_VOUCHER_PREFIX + proc : null;
}

/** Every price-list code an animal's registration choices add to its bill. */
export function autoChargeCodes(a: Selectable): string[] {
  const codes: string[] = [];
  const proc = procedureCode(a);
  if (proc) codes.push(proc);
  for (const v of a.requestedVaccines) {
    const pv = PACKAGE_VACCINES[v as PackageVaccine];
    if (pv) codes.push(pv.code);
  }
  for (const s of a.requestedServices) if (s in ADDITIONAL_SERVICES) codes.push(s);
  const vc = voucherCode(a);
  if (vc) codes.push(vc);
  return codes;
}

const KIND_BY_CODE = (code: string) =>
  isVoucherCode(code) ? "DISCOUNT"
  : code.endsWith("_VACCINE") ? "VACCINE"
  : code.endsWith("_SPAY") || code.endsWith("_NEUTER") ? "PROCEDURE"
  : "MEDICATION";

const PROCEDURE_CODES = ["CAT_SPAY", "CAT_NEUTER", "DOG_SPAY", "DOG_NEUTER"];
/** The surgery itself (as opposed to extras like PREGNANT_SPAY). */
export const isProcedureCode = (code: string | null | undefined) => PROCEDURE_CODES.includes(code ?? "");

type SignOff = Pick<Charge, "workStatus" | "workById" | "workByName" | "workAt">;
const NOT_SIGNED_OFF: SignOff = { workStatus: "REQUESTED", workById: null, workByName: null, workAt: null };
const signOffOf = (c: SignOff): SignOff => ({ workStatus: c.workStatus, workById: c.workById, workByName: c.workByName, workAt: c.workAt });

async function addCodes(tx: Tx, animal: Animal, codes: string[], createdById: string, signOff: SignOff = NOT_SIGNED_OFF) {
  if (!codes.length) return;
  const rules = await tx.priceRule.findMany({ where: { code: { in: codes }, active: true } });
  for (const code of codes) {
    const rule = rules.find((r) => r.code === code);
    if (!rule) continue;
    await tx.charge.create({
      data: {
        organizationId: animal.organizationId,
        eventId: animal.eventId,
        animalId: animal.id,
        kind: KIND_BY_CODE(code) as "PROCEDURE" | "VACCINE" | "MEDICATION" | "DISCOUNT",
        description: isVoucherCode(code) ? voucherLineText(animal.ctVoucherNumber!.trim()) : rule.description,
        amountCents: rule.amountCents,
        priceRuleCode: rule.code,
        // A voucher credit goes on the bill together with the surgery it pays for.
        ...(isProcedureCode(code) || isVoucherCode(code) ? signOff : NOT_SIGNED_OFF),
        createdById,
      },
    });
  }
}

/** Adds the price-list charges for a newly registered animal (surgery, vaccines, services). */
export async function addDefaultCharges(tx: Tx, animal: Animal, createdById: string) {
  await addCodes(tx, animal, autoChargeCodes(animal), createdById);
}

/**
 * After an edit: removes automatic charges for choices that were dropped and adds
 * ones for new choices. Lines that didn't change (including any price an admin
 * adjusted on them) are left alone.
 */
export async function syncAutoCharges(tx: Tx, before: Selectable, after: Animal, userId: string) {
  const oldCodes = new Set(autoChargeCodes(before));
  const newCodes = new Set(autoChargeCodes(after));
  const removed = [...oldCodes].filter((c) => !newCodes.has(c));
  const existing = await tx.charge.findMany({ where: { animalId: after.id, priceRuleCode: { not: null } } });
  // Skip anything the clinic already added to this animal's work list.
  const added = [...newCodes].filter((c) => !oldCodes.has(c) && !existing.some((x) => x.priceRuleCode === c));
  // Corrected sex/species swaps the surgery line; its sign-off carries over.
  const surgery = existing.find((c) => isProcedureCode(c.priceRuleCode));
  const swapsSurgery = procedureCode(after) !== null;
  for (const c of existing) {
    if (c.workStatus !== "DONE" || !removed.includes(c.priceRuleCode!) || isVoucherCode(c.priceRuleCode)) continue;
    if (isProcedureCode(c.priceRuleCode) && swapsSurgery) continue;
    throw conflict(`"${c.description}" is already signed off as done. Undo the sign-off before removing it.`);
  }
  if (removed.length) await tx.charge.deleteMany({ where: { animalId: after.id, priceRuleCode: { in: removed } } });
  await addCodes(tx, after, added, userId, surgery && signOffOf(surgery));
  // Same voucher type but a corrected voucher number: keep the line (and its amount), fix its text.
  const vc = voucherCode(after);
  if (vc && oldCodes.has(vc) && before.ctVoucherNumber?.trim() !== after.ctVoucherNumber?.trim()) {
    await tx.charge.updateMany({ where: { animalId: after.id, priceRuleCode: vc }, data: { description: voucherLineText(after.ctVoucherNumber!.trim()) } });
  }
}

/**
 * When an admin changes a CT voucher credit amount, update the credit on vouchers
 * already entered for open events, unless someone changed that animal's credit by hand.
 */
export async function applyVoucherRuleChange(tx: Tx, code: string, oldCents: number, newCents: number) {
  if (!isVoucherCode(code) || oldCents === newCents) return 0;
  const r = await tx.charge.updateMany({
    where: { priceRuleCode: code, amountCents: oldCents, event: { status: { not: "CLOSED" } }, animal: { voidedAt: null } },
    data: { amountCents: newCents },
  });
  return r.count;
}

// ─── Work sign-off: marking work done is what puts it on the bill ─────────────

/** Is this line on the bill? Lines an admin typed in always are; price-list work only once it's done. */
export const isBilled = (c: Pick<Charge, "workStatus">) => c.workStatus === null || c.workStatus === "DONE";

/** Lines staff sign off. A voucher credit follows its surgery, so it's only listed if there's no surgery line. */
export function workItems<T extends Pick<Charge, "workStatus" | "priceRuleCode">>(charges: T[]): T[] {
  const hasSurgery = charges.some((c) => isProcedureCode(c.priceRuleCode));
  return charges.filter((c) => c.workStatus !== null && !(hasSurgery && isVoucherCode(c.priceRuleCode)));
}

/** Billed total, estimate including work not signed off yet, and how much is left to sign off. */
export function chargeTotals(charges: Pick<Charge, "workStatus" | "priceRuleCode" | "amountCents">[]) {
  const sum = (list: { amountCents: number }[]) => list.reduce((s, c) => s + c.amountCents, 0);
  return {
    subtotalCents: sum(charges.filter(isBilled)),
    estimatedCents: sum(charges.filter((c) => c.workStatus !== "NOT_DONE")),
    pendingCount: workItems(charges).filter((c) => c.workStatus === "REQUESTED").length,
  };
}

/** Signs work off (or undoes it). The surgery brings its CT voucher credit and the spay/neuter status along. */
export async function setWorkStatus(tx: Tx, animal: Animal, chargeIds: string[], status: WorkStatus, user: { id: string; name: string }) {
  const charges = await tx.charge.findMany({ where: { animalId: animal.id, workStatus: { not: null } } });
  const picked = charges.filter((c) => chargeIds.includes(c.id));
  const surgery = picked.some((c) => isProcedureCode(c.priceRuleCode));
  const ids = [...picked, ...(surgery ? charges.filter((c) => isVoucherCode(c.priceRuleCode)) : [])].map((c) => c.id);
  const by: SignOff = status === "REQUESTED"
    ? NOT_SIGNED_OFF
    : { workStatus: status, workById: user.id, workByName: user.name, workAt: new Date() };
  await tx.charge.updateMany({ where: { id: { in: ids }, workStatus: { not: status } }, data: by });
  if (!surgery) return;
  const altered = animal.sex === "MALE" ? "NEUTERED" : "SPAYED";
  if (status === "DONE" && animal.alterStatus === "INTACT") {
    await tx.animal.update({ where: { id: animal.id }, data: { alterStatus: altered } });
  } else if (status !== "DONE" && animal.alterStatus === altered) {
    // Undoing a mistaken sign-off, unless the saved surgical record says it was done.
    const report = await tx.surgicalReport.findUnique({ where: { animalId: animal.id } });
    if (report?.procedure !== "SPAY" && report?.procedure !== "NEUTER") {
      await tx.animal.update({ where: { id: animal.id }, data: { alterStatus: "INTACT" } });
    }
  }
}

/** Adds one price-list item to an animal's work list (e.g. asked for at drop-off). */
export async function addWorkItem(tx: Tx, animal: Animal, code: string, userId: string) {
  await addCodes(tx, animal, [code], userId);
}

/** A recorded vaccine or test result means that work was done: sign it off, adding it first if nobody asked for it. */
export async function signOffByCode(tx: Tx, animal: Animal, code: string, user: { id: string; name: string }) {
  const find = () => tx.charge.findFirst({ where: { animalId: animal.id, priceRuleCode: code, workStatus: { not: null } } });
  let charge = await find();
  if (!charge) {
    await addWorkItem(tx, animal, code, user.id);
    charge = await find();
  }
  if (charge && charge.workStatus !== "DONE") await setWorkStatus(tx, animal, [charge.id], "DONE", user);
}

export type OrgPaymentStatus = "UNPAID" | "PENDING" | "PAID" | "FAILED";

/**
 * The group bill for one organization at one event: per-animal quotes, group-level
 * lines, total, amount paid, balance, payment status and whether payment is open
 * (only once every animal has finished and all requested work is signed off).
 * Totals count signed-off work only; estimatedTotalCents adds what's still requested.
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
    workStatus: c.workStatus,
  });

  const animalQuotes = animals.map((a) => ({
    animalId: a.id,
    voucher: voucher(a.voucherSeq),
    name: a.name,
    status: a.status,
    lines: a.charges.map(line),
    ...chargeTotals(a.charges),
  }));

  const animalsTotal = animalQuotes.reduce((s, q) => s + q.subtotalCents, 0);
  const groupTotal = groupCharges.reduce((s, c) => s + c.amountCents, 0);
  const totalCents = animalsTotal + groupTotal;
  const paidCents = payments.filter((p) => p.status === "PAID").reduce((s, p) => s + p.amountCents, 0);
  const balanceCents = totalCents - paidCents;
  const estimatedTotalCents = animalQuotes.reduce((s, q) => s + q.estimatedCents, 0) + groupTotal;
  const pendingCount = animalQuotes.reduce((s, q) => s + q.pendingCount, 0);

  let paymentStatus: OrgPaymentStatus = "UNPAID";
  if (totalCents > 0 && balanceCents <= 0 && !pendingCount) paymentStatus = "PAID";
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
    estimatedTotalCents,
    pendingCount, // work nobody has signed off (or declined) yet
    paymentStatus,
    allAnimalsDone: allDone,
    readyToPay: allDone && !pendingCount && balanceCents > 0,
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
