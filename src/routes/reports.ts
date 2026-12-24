// CT voucher credits report: what LVH bills the state for each month.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin } from "../lib/auth.js";
import { isoDate, voucher } from "../lib/format.js";
import { CT_VOUCHER_PREFIX, DONE_STATUSES, procedureCode } from "../services/billing.js";
import { toCsv, toXlsx } from "../services/export.js";
import { parse } from "./_util.js";

const monthQuery = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM") });

const PROCEDURE = (species: string, sex: string) =>
  `${species === "CAT" ? "Feline" : species === "DOG" ? "Canine" : "Other"} ${sex === "FEMALE" ? "spay" : sex === "MALE" ? "neuter" : "(sex unknown)"}`;

/** Every CT voucher on animals whose event falls in the month, with its credit and any problems. */
export async function voucherReport(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const from = new Date(Date.UTC(y, m - 1, 1));
  const to = new Date(Date.UTC(y, m, 1));
  const animals = await prisma.animal.findMany({
    where: { voidedAt: null, ctVoucherNumber: { not: null }, event: { date: { gte: from, lt: to } } },
    include: {
      organization: { select: { id: true, name: true, color: true } },
      event: { select: { id: true, name: true, date: true } },
      charges: { where: { priceRuleCode: { startsWith: CT_VOUCHER_PREFIX } } },
    },
    orderBy: [{ event: { date: "asc" } }, { organizationId: "asc" }, { voucherSeq: "asc" }],
  });
  const withNumber = animals.filter((a) => a.ctVoucherNumber?.trim());

  // The same voucher # used on more than one animal (anywhere, any month) is almost certainly a mistake.
  const numbers = withNumber.map((a) => a.ctVoucherNumber!.trim().toUpperCase());
  const dupRows = await prisma.animal.groupBy({
    by: ["ctVoucherNumber"],
    where: { voidedAt: null, ctVoucherNumber: { not: null } },
    _count: true,
  });
  const usedCount = new Map<string, number>();
  for (const r of dupRows) {
    const k = r.ctVoucherNumber!.trim().toUpperCase();
    usedCount.set(k, (usedCount.get(k) ?? 0) + r._count);
  }

  const rows = withNumber.map((a, i) => {
    const notDone = a.charges.some((c) => c.workStatus === "NOT_DONE"); // nothing to bill the state for
    const creditCents = notDone ? 0 : -a.charges.reduce((s, c) => s + c.amountCents, 0);
    const issues: string[] = [];
    if (!a.charges.length) issues.push(procedureCode(a) ? "No credit line" : "Sex/species unknown: credit not applied");
    else if (notDone) issues.push("Surgery marked not done: no credit");
    else if (creditCents === 0) issues.push("Credit is $0: set the amount in Settings > Prices");
    if ((usedCount.get(numbers[i]!) ?? 0) > 1) issues.push("Voucher # used more than once");
    if (!DONE_STATUSES.includes(a.status)) issues.push("Surgery not completed yet");
    else if (a.charges.some((c) => c.workStatus === "REQUESTED")) issues.push("Surgery not signed off yet");
    return {
      animalId: a.id,
      eventDate: a.event.date,
      eventName: a.event.name,
      organization: a.organization,
      voucher: voucher(a.voucherSeq),
      name: a.name,
      procedure: PROCEDURE(a.species, a.sex),
      status: a.status,
      ctVoucherNumber: a.ctVoucherNumber!.trim(),
      creditCents,
      issues,
    };
  });

  const byOrg = new Map<string, { organization: (typeof rows)[number]["organization"]; count: number; creditCents: number }>();
  for (const r of rows) {
    const o = byOrg.get(r.organization.id) ?? { organization: r.organization, count: 0, creditCents: 0 };
    o.count++;
    o.creditCents += r.creditCents;
    byOrg.set(r.organization.id, o);
  }
  return {
    month,
    rows,
    organizations: [...byOrg.values()].sort((a, b) => a.organization.name.localeCompare(b.organization.name)),
    totalCount: rows.length,
    totalCreditCents: rows.reduce((s, r) => s + r.creditCents, 0),
    issueCount: rows.filter((r) => r.issues.length).length,
  };
}

export default async function reportRoutes(app: FastifyInstance) {
  app.get("/api/reports/ct-vouchers", async (req) => {
    requireAdmin(req);
    const { month } = parse(monthQuery, req.query);
    return voucherReport(month);
  });

  // Spreadsheet for the state submission.
  app.get("/api/reports/ct-vouchers.:fmt", async (req, reply) => {
    requireAdmin(req);
    const { fmt } = parse(z.object({ fmt: z.enum(["csv", "xlsx"]) }), req.params);
    const { month } = parse(monthQuery, req.query);
    const report = await voucherReport(month);
    const f = (key: string, label: string, value: unknown) => ({ key, label, value: value == null ? "" : String(value) });
    const rows = report.rows.map((r) => [
      f("date", "Surgery date", isoDate(r.eventDate)),
      f("voucherNumber", "CT voucher #", r.ctVoucherNumber),
      f("organization", "Rescue / organization", r.organization.name),
      f("animal", "Animal", r.name),
      f("snipsVoucher", "Snips voucher #", r.voucher),
      f("procedure", "Procedure", r.procedure),
      f("credit", "Credit amount", (r.creditCents / 100).toFixed(2)),
      f("status", "Status", r.status.replace(/_/g, " ").toLowerCase()),
      f("issues", "Check", r.issues.join("; ")),
    ]);
    const name = `CT-vouchers-${month}`;
    if (fmt === "csv") {
      reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${name}.csv"`);
      return toCsv(rows);
    }
    reply
      .header("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("content-disposition", `attachment; filename="${name}.xlsx"`);
    return toXlsx(rows, "CT vouchers");
  });
}
