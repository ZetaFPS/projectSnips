// Intake form fields, surgical records and rabies certificates.
import { beforeAll, describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { prisma } from "../src/db.js";
import { DEV_USERS, getApp, login, type Client } from "./helpers.js";

let admin: Client, staff: Client, paws: Client, whiskers: Client;
let eventId: string;
const orgId: Record<string, string> = {};
const PAWS = "Paws & Claws Rescue", WH = "Whisker Haven";
const ACK = { ecollarInitials: "MP", disclosuresName: "Morgan Price" };

beforeAll(async () => {
  // The other test file seeds the shared test database; seed only if it hasn't run yet.
  if (!(await prisma.user.findFirst({ where: { email: DEV_USERS.admin.email } }))) {
    execSync("npx tsx prisma/seed.ts", { env: process.env, stdio: "ignore" });
  }
  const app = await getApp();
  admin = await login(app, DEV_USERS.admin.email, DEV_USERS.admin.password);
  staff = await login(app, DEV_USERS.staff.email, DEV_USERS.staff.password);
  paws = await login(app, DEV_USERS.paws.email, DEV_USERS.paws.password);
  whiskers = await login(app, DEV_USERS.whiskers.email, DEV_USERS.whiskers.password);
  eventId = (await prisma.event.findFirstOrThrow({ where: { status: "ACTIVE" } })).id;
  for (const o of await prisma.organization.findMany()) orgId[o.name] = o.id;
});

const cat = (extra: object = {}) => ({ name: "Intake Cat", sex: "FEMALE", species: "CAT", ...extra });
const isPdf = (r: { raw: { rawPayload: Buffer } }) => r.raw.rawPayload.subarray(0, 4).toString() === "%PDF";

describe("intake form (SNIPs Surgery Intake Form)", () => {
  it("requires shelters to acknowledge the e-collar notice and hospital disclosures", async () => {
    expect((await whiskers.post("/api/animals/batch", { eventId, animals: [cat()] })).status).toBe(400);
    const ok = await whiskers.post("/api/animals/batch", { eventId, acknowledgements: ACK, animals: [cat()] });
    expect(ok.status).toBe(201);
    const a = await prisma.animal.findUniqueOrThrow({ where: { id: ok.body[0].id } });
    expect(a.ecollarAckInitials).toBe("MP");
    expect(a.disclosuresAckName).toBe("Morgan Price");
    expect(a.disclosuresAckAt).toBeTruthy();
  });

  it("enforces the package rules: up to 2 vaccines, right species, one option per service", async () => {
    const status = async (extra: object) =>
      (await whiskers.post("/api/animals/batch", { eventId, acknowledgements: ACK, animals: [cat(extra)] })).status;
    expect(await status({ requestedVaccines: ["RABIES", "FVRCP", "DHPP"] })).toBe(400);
    expect(await status({ requestedVaccines: ["DHPP"] })).toBe(400); // canine vaccine on a cat
    expect(await status({ requestedServices: ["MICROCHIP_LVH", "MICROCHIP_RESCUE"] })).toBe(400);
    expect(await status({ requestedServices: ["HEARTWORM_SNAP"] })).toBe(400); // dogs only
    expect(await status({ species: "DOG", requestedVaccines: ["RABIES", "DHPP"], requestedServices: ["HEARTWORM_SNAP"] })).toBe(201);
  });

  it("bills the surgery, included vaccines and chosen services from the price list", async () => {
    const r = await whiskers.post("/api/animals/batch", {
      eventId,
      acknowledgements: ACK,
      animals: [cat({ name: "Package Cat", feral: true, ctVoucherNumber: "CT-55501", requestedVaccines: ["RABIES", "FVRCP"], requestedServices: ["MICROCHIP_LVH", "TATTOO"] })],
    });
    expect(r.status).toBe(201);
    const id = r.body[0].id;
    // The voucher credit is whatever the admin has set (other test files may change it).
    const vc = (await prisma.priceRule.findUniqueOrThrow({ where: { code: "CT_VOUCHER_CAT_SPAY" } })).amountCents;
    expect(r.body[0].feral).toBe(true);
    expect(r.body[0].ctVoucherNumber).toBe("CT-55501");
    const lines = async () =>
      (await prisma.charge.findMany({ where: { animalId: id } })).map((c) => `${c.priceRuleCode}:${c.amountCents}`).sort();
    expect(await lines()).toEqual(["CAT_SPAY:16000", `CT_VOUCHER_CAT_SPAY:${vc}`, "FVRCP_VACCINE:0", "MICROCHIP_LVH:4500", "RABIES_VACCINE:0", "TATTOO:1000"].sort());

    // Dropping a service removes only that line; an admin's price change on another line is kept.
    const spay = await prisma.charge.findFirstOrThrow({ where: { animalId: id, priceRuleCode: "CAT_SPAY" } });
    await admin.patch(`/api/charges/${spay.id}`, { amountCents: 15000 });
    await whiskers.patch(`/api/animals/${id}`, { requestedServices: ["MICROCHIP_LVH"] });
    expect(await lines()).toEqual(["CAT_SPAY:15000", `CT_VOUCHER_CAT_SPAY:${vc}`, "FVRCP_VACCINE:0", "MICROCHIP_LVH:4500", "RABIES_VACCINE:0"].sort());
  });

  it("lets the clinic add/edit the CT voucher # anytime; shelters only before check-in", async () => {
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS], status: "IN_PROGRESS" } });
    expect((await paws.patch(`/api/animals/${a.id}`, { ctVoucherNumber: "CT-1" })).status).toBe(403);
    const r = await staff.patch(`/api/animals/${a.id}`, { ctVoucherNumber: "CT-77821" });
    expect(r.status).toBe(200);
    expect(r.body.ctVoucherNumber).toBe("CT-77821");
    expect((await admin.patch(`/api/animals/${a.id}`, { ctVoucherNumber: "CT-77822" })).body.ctVoucherNumber).toBe("CT-77822");
  });

  it("stores the billing contact; only the clinic sets the Cornerstone client ID", async () => {
    const r = await paws.patch(`/api/organizations/${orgId[PAWS]}`, { billingName: "Pat Treasurer", billingEmail: "billing@paws.test" });
    expect(r.body.billingEmail).toBe("billing@paws.test");
    expect((await paws.patch(`/api/organizations/${orgId[PAWS]}`, { cornerstoneClientId: "1" })).status).toBe(403);
    expect((await admin.patch(`/api/organizations/${orgId[PAWS]}`, { cornerstoneClientId: "15945" })).body.cornerstoneClientId).toBe("15945");
  });
});

describe("surgical record", () => {
  it("starts pre-filled from registration, saves, syncs the animal and is downloadable", async () => {
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS], status: "IN_PROGRESS" } });
    expect((await paws.get(`/api/animals/${a.id}/surgical-report`)).status).toBe(404); // nothing to see yet
    expect((await paws.put(`/api/animals/${a.id}/surgical-report`, {})).status).toBe(403); // the clinic fills it out
    expect((await paws.get(`/api/animals/${a.id}/surgical-report.pdf`)).status).toBe(404);

    const draft = await staff.get(`/api/animals/${a.id}/surgical-report`);
    expect(draft.body.saved).toBe(false);
    expect(draft.body.report.anesthesiaNotes).toContain("isoflurane");
    expect(draft.body.report.recoveryNotes).toContain("cat was sent home once ambulatory");
    expect(isPdf(await staff.get(`/api/animals/${a.id}/surgical-report.pdf`))).toBe(true); // blank, pre-filled

    const { surgeryDate, ...rest } = draft.body.report;
    const saved = await staff.put(`/api/animals/${a.id}/surgical-report`, {
      ...rest,
      surgeryDate: surgeryDate.slice(0, 10),
      updatedWeightLbs: 7.6,
      procedure: a.sex === "MALE" ? "NEUTER" : "SPAY",
      ttdexMl: 0.12, atipamezoleMl: 0.05, nsaidMl: 0.1, earTip: true,
      technicianName: "Riley", veterinarianName: "Dr. Test",
    });
    expect(saved.status).toBe(200);
    const after = await prisma.animal.findUniqueOrThrow({ where: { id: a.id } });
    expect(["SPAYED", "NEUTERED"]).toContain(after.alterStatus);
    expect(after.earTipped).toBe(true);

    const pdf = await paws.get(`/api/animals/${a.id}/surgical-report.pdf`);
    expect(pdf.status).toBe(200);
    expect(isPdf(pdf)).toBe(true);
    expect((await admin.get(`/api/audit?entityType=SurgicalReport`)).body.length).toBeGreaterThan(0);
    await expect(prisma.surgicalReport.delete({ where: { animalId: a.id } })).rejects.toThrow(/retained/);
  });
});

describe("rabies certificate", () => {
  it("prints one per pet, pre-filled, for the shelter and the clinic", async () => {
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS], name: "Juniper" } });
    for (const c of [paws, staff]) {
      const r = await c.get(`/api/animals/${a.id}/rabies-certificate.pdf`);
      expect(r.status).toBe(200);
      expect(isPdf(r)).toBe(true);
    }
    const other = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[WH] } });
    expect((await paws.get(`/api/animals/${other.id}/rabies-certificate.pdf`)).status).toBe(404);
  });

  it("uses the admin's saved vaccine defaults when recording a rabies shot", async () => {
    const defaults = {
      vaccineName: "SNIPS Rabies Vaccine", producer: "ELANCO", brand: "RABVAC 1", vaccineKind: "Killed Virus", route: "SQ",
      durationYears: 1, lotNumber: "E238116A", lotExpiration: "2027-08-26", veterinarianName: "Dr. Test, DVM", vetLicenseNumber: "000000", tagPrefix: "LVH",
    };
    expect((await staff.put("/api/settings/rabies-defaults", defaults)).status).toBe(403);
    expect((await admin.put("/api/settings/rabies-defaults", defaults)).status).toBe(200);
    expect((await staff.get("/api/settings/rabies-defaults")).body.lotNumber).toBe("E238116A");
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS], name: "Juniper" } });
    const v = await staff.post(`/api/animals/${a.id}/rabies-vaccination`, { rabiesTagNumber: "LVH-1234" });
    expect(v.status).toBe(201);
    expect(v.body).toMatchObject({ productName: "RABVAC 1", manufacturer: "ELANCO", lotNumber: "E238116A", vaccineKind: "Killed Virus", rabiesTagNumber: "LVH-1234" });
    expect(Number(v.body.nextDueDate.slice(0, 4))).toBe(Number(v.body.dateAdministered.slice(0, 4)) + 1);
  });

  it("prints every certificate and surgical record for an organization in one PDF (clinic only)", async () => {
    for (const kind of ["rabies-certificates", "surgical-records"]) {
      const url = `/api/exports/${kind}.pdf?eventId=${eventId}&organizationId=${orgId[PAWS]}`;
      const r = await admin.get(url);
      expect(r.status).toBe(200);
      expect(isPdf(r)).toBe(true);
      expect((await paws.get(url)).status).toBe(403);
    }
  });
});
