// CT voucher credits: admin-set negative amounts, automatic bill lines, monthly state report.
import { beforeAll, describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { prisma } from "../src/db.js";
import { DEV_USERS, getApp, login, type Client } from "./helpers.js";

let admin: Client, staff: Client, paws: Client, whiskers: Client;
let eventId: string, month: string;
const ACK = { ecollarInitials: "MP", disclosuresName: "Morgan Price" };

beforeAll(async () => {
  if (!(await prisma.user.findFirst({ where: { email: DEV_USERS.admin.email } }))) {
    execSync("npx tsx prisma/seed.ts", { env: process.env, stdio: "ignore" });
  }
  const app = await getApp();
  admin = await login(app, DEV_USERS.admin.email, DEV_USERS.admin.password);
  staff = await login(app, DEV_USERS.staff.email, DEV_USERS.staff.password);
  paws = await login(app, DEV_USERS.paws.email, DEV_USERS.paws.password);
  whiskers = await login(app, DEV_USERS.whiskers.email, DEV_USERS.whiskers.password);
  const ev = await prisma.event.findFirstOrThrow({ where: { status: "ACTIVE" } });
  eventId = ev.id;
  month = ev.date.toISOString().slice(0, 7);
});

const rule = (code: string, amountCents: number) =>
  ({ description: `CT voucher credit (${code})`, amountCents, active: true, species: "CAT", sex: code.endsWith("SPAY") ? "FEMALE" : "MALE" });
const creditLines = (animalId: string) =>
  prisma.charge.findMany({ where: { animalId, priceRuleCode: { startsWith: "CT_VOUCHER_" } } });

describe("CT voucher credits", () => {
  let catId: string;

  it("only lets admins set credit amounts, and they must be credits (zero or negative)", async () => {
    expect((await staff.put("/api/price-rules/CT_VOUCHER_CAT_SPAY", rule("CT_VOUCHER_CAT_SPAY", -8000))).status).toBe(403);
    expect((await admin.put("/api/price-rules/CT_VOUCHER_CAT_SPAY", rule("CT_VOUCHER_CAT_SPAY", 8000))).status).toBe(400);
    expect((await admin.put("/api/price-rules/CAT_SPAY", { description: "Feline spay", amountCents: -1 })).status).toBe(400);
    const ok = await admin.put("/api/price-rules/CT_VOUCHER_CAT_SPAY", rule("CT_VOUCHER_CAT_SPAY", -8000));
    expect(ok.status).toBe(200);
    expect(ok.body.amountCents).toBe(-8000);
  });

  it("adds the credit as a negative line when a voucher # is entered", async () => {
    const r = await whiskers.post("/api/animals/batch", {
      eventId, acknowledgements: ACK,
      animals: [{ name: "Voucher Kitty", species: "CAT", sex: "FEMALE", ctVoucherNumber: "CT-90001" }],
    });
    expect(r.status).toBe(201);
    catId = r.body[0].id;
    const [line] = await creditLines(catId);
    expect(line).toMatchObject({ amountCents: -8000, kind: "DISCOUNT", description: "CT voucher #CT-90001 credit" });
    const quote = async () => (await whiskers.get(`/api/billing/${r.body[0].organizationId}/${eventId}`)).body
      .animals.find((a: { animalId: string }) => a.animalId === catId);
    expect(await quote()).toMatchObject({ subtotalCents: 0, estimatedCents: 16000 - 8000 });
    // Signing off the surgery bills it and applies the credit; undoing it takes both back off.
    const surgery = await prisma.charge.findFirstOrThrow({ where: { animalId: catId, priceRuleCode: "CAT_SPAY" } });
    const set = (status: string) => staff.post(`/api/animals/${catId}/work/status`, { chargeIds: [surgery.id], status });
    await set("DONE");
    expect((await quote()).subtotalCents).toBe(16000 - 8000);
    await set("REQUESTED");
    expect((await quote()).subtotalCents).toBe(0);
  });

  it("follows edits: corrected number keeps the amount, removing the voucher removes the credit", async () => {
    await staff.patch(`/api/animals/${catId}`, { ctVoucherNumber: "CT-90002" });
    let lines = await creditLines(catId);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ amountCents: -8000, description: "CT voucher #CT-90002 credit" });

    await staff.patch(`/api/animals/${catId}`, { sex: "MALE" }); // now a neuter voucher (still $0 until set)
    lines = await creditLines(catId);
    expect(lines.map((l) => [l.priceRuleCode, l.amountCents])).toEqual([["CT_VOUCHER_CAT_NEUTER", 0]]);
    await staff.patch(`/api/animals/${catId}`, { sex: "FEMALE" });

    await staff.patch(`/api/animals/${catId}`, { ctVoucherNumber: null });
    expect(await creditLines(catId)).toHaveLength(0);
    await staff.patch(`/api/animals/${catId}`, { ctVoucherNumber: "CT-90002" });
    expect((await creditLines(catId))[0]!.amountCents).toBe(-8000);
  });

  it("updates credits already entered when the amount changes, except ones changed by hand", async () => {
    const r = await whiskers.post("/api/animals/batch", {
      eventId, acknowledgements: ACK,
      animals: [{ name: "Hand Edited", species: "CAT", sex: "FEMALE", ctVoucherNumber: "CT-90003" }],
    });
    const handId = r.body[0].id;
    const [handLine] = await creditLines(handId);
    await admin.patch(`/api/charges/${handLine!.id}`, { amountCents: -7000 });

    const res = await admin.put("/api/price-rules/CT_VOUCHER_CAT_SPAY", rule("CT_VOUCHER_CAT_SPAY", -9000));
    expect(res.body.vouchersUpdated).toBeGreaterThanOrEqual(1);
    expect((await creditLines(catId))[0]!.amountCents).toBe(-9000);
    expect((await creditLines(handId))[0]!.amountCents).toBe(-7000);
  });

  it("reports the month's vouchers for billing the state, with totals and problems flagged", async () => {
    // A duplicate voucher # and one entered before the animal's sex is known.
    await whiskers.post("/api/animals/batch", {
      eventId, acknowledgements: ACK,
      animals: [
        { name: "Dup Voucher", species: "CAT", sex: "FEMALE", ctVoucherNumber: "ct-90002" },
        { name: "Unknown Sex", species: "CAT", sex: "UNKNOWN", ctVoucherNumber: "CT-90004" },
      ],
    });
    expect((await staff.get(`/api/reports/ct-vouchers?month=${month}`)).status).toBe(403);
    expect((await paws.get(`/api/reports/ct-vouchers?month=${month}`)).status).toBe(403);

    const rep = (await admin.get(`/api/reports/ct-vouchers?month=${month}`)).body;
    const row = (name: string) => rep.rows.find((x: { name: string }) => x.name === name);
    expect(row("Voucher Kitty")).toMatchObject({ ctVoucherNumber: "CT-90002", creditCents: 9000 });
    expect(row("Voucher Kitty").issues).toContain("Voucher # used more than once");
    expect(row("Hand Edited").creditCents).toBe(7000);
    expect(row("Unknown Sex").issues.join()).toContain("credit not applied");
    expect(rep.totalCreditCents).toBe(rep.rows.reduce((s: number, x: { creditCents: number }) => s + x.creditCents, 0));
    expect(rep.organizations.reduce((s: number, o: { creditCents: number }) => s + o.creditCents, 0)).toBe(rep.totalCreditCents);

    const csv = await admin.get(`/api/reports/ct-vouchers.csv?month=${month}`);
    expect(csv.raw.body).toContain("CT voucher #");
    expect(csv.raw.body).toContain("CT-90002");
    expect(csv.raw.body).toContain("90.00");
    const xlsx = await admin.get(`/api/reports/ct-vouchers.xlsx?month=${month}`);
    expect(xlsx.raw.rawPayload.subarray(0, 2).toString()).toBe("PK");

    const empty = (await admin.get(`/api/reports/ct-vouchers?month=2020-01`)).body;
    expect(empty.totalCount).toBe(0);
  });
});
