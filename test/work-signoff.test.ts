// Event limits, work sign-off (which drives billing), rabies due dates and heartworm results.
import { beforeAll, describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { prisma } from "../src/db.js";
import { DEV_USERS, getApp, login, type Client } from "./helpers.js";

let admin: Client, staff: Client, paws: Client, whiskers: Client;
let eventId: string, orgId: string;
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
  // Its own event, so counts and bills don't depend on other test files.
  eventId = (await admin.post("/api/events", { name: "Sign-off Day", date: "2027-02-06" })).body.id;
  orgId = (await whiskers.get("/api/auth/me")).body.user.organizationId;
});

const register = (c: Client, animals: object[], ev = eventId, extra: object = {}) =>
  c.post("/api/animals/batch", { eventId: ev, acknowledgements: ACK, animals, ...extra });
const add = async (animal: object) => (await register(whiskers, [animal])).body[0].id as string;
const get = async (id: string) => (await staff.get(`/api/animals/${id}`)).body;
const item = async (id: string, code: string) => (await get(id)).charges.find((c: any) => c.priceRuleCode === code);
const setWork = async (id: string, code: string, status: string, c = staff) =>
  c.post(`/api/animals/${id}/work/status`, { chargeIds: [(await item(id, code)).id], status });

describe("event limits", () => {
  let ev: string;
  it("lets an admin set how many cats and dogs an event can take", async () => {
    const r = await admin.post("/api/events", { name: "Small Day", date: "2027-03-06", maxCats: 2, maxDogs: 1 });
    expect(r.body).toMatchObject({ maxCats: 2, maxDogs: 1 });
    ev = r.body.id;
    expect((await staff.patch(`/api/events/${ev}`, { maxCats: 50 })).status).toBe(403);
  });

  it("stops shelters at the limit, all or nothing, per species", async () => {
    const over = await register(whiskers, [{ name: "A" }, { name: "B" }, { name: "C" }], ev);
    expect(over.status).toBe(409);
    expect(over.body.code).toBe("EVENT_FULL");
    expect(over.body.error).toContain("Only 2 cat spots are left");
    expect((await register(whiskers, [{ name: "A" }], ev)).status).toBe(201);
    const listed = (await whiskers.get("/api/events")).body.find((e: any) => e.id === ev);
    expect(listed).toMatchObject({ catCount: 1, dogCount: 0 });
    expect((await register(paws, [{ name: "D", species: "DOG" }], ev)).status).toBe(201);
    expect((await register(paws, [{ name: "E", species: "DOG" }], ev)).body.error).toBe("This event is full for dogs.");
  });

  it("holds when two shelters go for the last spot at once", async () => {
    const res = await Promise.all([register(whiskers, [{ name: "Race 1" }], ev), register(paws, [{ name: "Race 2" }], ev)]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("can't be dodged by switching species, frees spots on withdrawal, and doesn't bind the clinic", async () => {
    const dog = await prisma.animal.findFirstOrThrow({ where: { eventId: ev, species: "DOG" } });
    expect((await paws.patch(`/api/animals/${dog.id}`, { species: "CAT" })).status).toBe(409);
    expect((await register(staff, [{ name: "Walk-in" }], ev, { organizationId: orgId })).status).toBe(201);
    await admin.patch(`/api/events/${ev}`, { maxCats: 3 });
    expect((await register(whiskers, [{ name: "F" }], ev)).status).toBe(409);
    const cat = await prisma.animal.findFirstOrThrow({ where: { eventId: ev, name: "A" } });
    await whiskers.post(`/api/animals/${cat.id}/void`, { reason: "adopted" });
    expect((await register(whiskers, [{ name: "F" }], ev)).status).toBe(201);
    await admin.patch(`/api/events/${ev}`, { maxCats: null });
    expect((await register(whiskers, [{ name: "G" }, { name: "H" }], ev)).status).toBe(201);
  });
});

describe("work sign-off", () => {
  let id: string;
  it("bills work only once the clinic signs it off, and records who did", async () => {
    id = await add({ name: "Signy", sex: "FEMALE", requestedVaccines: ["FVRCP"], requestedServices: ["TATTOO"] });
    expect(await get(id)).toMatchObject({ subtotalCents: 0, estimatedCents: 17000, pendingCount: 3 });
    expect((await setWork(id, "TATTOO", "DONE", whiskers)).status).toBe(403);
    expect((await setWork(id, "TATTOO", "DONE")).status).toBe(200);
    expect(await get(id)).toMatchObject({ subtotalCents: 1000, pendingCount: 2, alterStatus: "INTACT" });
    expect(await item(id, "TATTOO")).toMatchObject({ workStatus: "DONE", workByName: DEV_USERS.staff.name });
    await setWork(id, "CAT_SPAY", "DONE");
    expect(await get(id)).toMatchObject({ subtotalCents: 17000, alterStatus: "SPAYED" });
  });

  it("can be undone or marked not done", async () => {
    await setWork(id, "CAT_SPAY", "REQUESTED");
    expect(await get(id)).toMatchObject({ subtotalCents: 1000, alterStatus: "INTACT" });
    await setWork(id, "TATTOO", "NOT_DONE");
    expect(await get(id)).toMatchObject({ subtotalCents: 0, estimatedCents: 16000, pendingCount: 2 });
  });

  it("adds extras at drop-off once, from active prices that fit the animal", async () => {
    const post = (code: string, c = staff) => c.post(`/api/animals/${id}/work`, { code });
    expect((await post("MICROCHIP_LVH", whiskers)).status).toBe(403);
    expect((await post("FELV_VACCINE")).status).toBe(400); // off until an admin prices it
    await admin.put("/api/price-rules/FELV_VACCINE", { description: "Feline leukemia (FeLV) vaccine", amountCents: 2200, species: "CAT", active: true });
    expect((await post("FELV_VACCINE")).status).toBe(201);
    expect((await post("FELV_VACCINE")).status).toBe(409);
    for (const code of ["HEARTWORM_SNAP", "DOG_SPAY", "CT_VOUCHER_CAT_SPAY", "NOPE"]) expect((await post(code)).status).toBe(400);
    expect((await get(id)).pendingCount).toBe(3);
    // Ticking the same service in the edit form later doesn't bill it twice.
    await post("MICROCHIP_LVH");
    await staff.patch(`/api/animals/${id}`, { requestedServices: ["TATTOO", "MICROCHIP_LVH"] });
    expect(await prisma.charge.count({ where: { animalId: id, priceRuleCode: "MICROCHIP_LVH" } })).toBe(1);
  });

  it("only touches the animal's own items", async () => {
    const other = await add({ name: "Other", sex: "MALE" });
    const chargeIds = [(await item(other, "CAT_NEUTER")).id];
    expect((await staff.post(`/api/animals/${id}/work/status`, { chargeIds, status: "DONE" })).status).toBe(404);
  });

  it("protects signed-off work from edits, but a corrected sex keeps the surgery signed off", async () => {
    await setWork(id, "FVRCP_VACCINE", "DONE");
    expect((await staff.patch(`/api/animals/${id}`, { requestedVaccines: [] })).status).toBe(409);
    await setWork(id, "CAT_SPAY", "DONE");
    expect((await staff.patch(`/api/animals/${id}`, { sex: "MALE" })).status).toBe(200);
    expect(await item(id, "CAT_NEUTER")).toMatchObject({ workStatus: "DONE", workByName: DEV_USERS.staff.name });
  });

  it("signs off a vaccine when it's recorded as given here", async () => {
    const a = await add({ name: "Vaxxed", sex: "FEMALE", requestedVaccines: ["FVRCP"] });
    const v = { type: "FVRCP", dateAdministered: "2027-02-06" };
    await staff.post(`/api/animals/${a}/vaccinations`, { ...v, source: "PRIOR_RECORD" });
    expect((await item(a, "FVRCP_VACCINE")).workStatus).toBe("REQUESTED");
    await staff.post(`/api/animals/${a}/vaccinations`, { ...v, source: "ADMINISTERED_HERE" });
    expect((await item(a, "FVRCP_VACCINE")).workStatus).toBe("DONE");
    await staff.post(`/api/animals/${a}/vaccinations`, { type: "FELV", source: "ADMINISTERED_HERE", dateAdministered: "2027-02-06" });
    expect(await item(a, "FELV_VACCINE")).toMatchObject({ workStatus: "DONE", amountCents: 2200 }); // added and billed
    for (const kind of ["quote", "invoice"]) {
      expect((await whiskers.get(`/api/billing/${orgId}/${eventId}/quote.pdf?kind=${kind}`)).status).toBe(200);
    }
    expect((await staff.get(`/api/animals/${a}/surgical-report`)).body.report.vaccinesGiven).toContain("leukemia");
    expect((await staff.get(`/api/animals/${a}/surgical-report.pdf`)).status).toBe(200);
  });
});

describe("rabies next due", () => {
  it("takes 1 or 3 years, or an exact date, and signs the vaccine off", async () => {
    const a = await add({ name: "Rabies Cat", sex: "FEMALE", requestedVaccines: ["RABIES"] });
    const rec = (body: object) => staff.post(`/api/animals/${a}/rabies-vaccination`, { dateAdministered: "2027-02-06", ...body });
    const three = (await rec({ durationYears: 3, productName: "RABVAC 3", lotNumber: "X9", lotExpiration: null })).body;
    expect(three).toMatchObject({ durationYears: 3, productName: "RABVAC 3", lotNumber: "X9", lotExpiration: null });
    expect(three.nextDueDate.slice(0, 10)).toBe("2030-02-06");
    expect((await item(a, "RABIES_VACCINE")).workStatus).toBe("DONE");
    expect((await rec({ nextDueDate: "2028-01-15" })).body.nextDueDate.slice(0, 10)).toBe("2028-01-15");
    const fixed = await staff.patch(`/api/vaccinations/${three.id}`, { durationYears: 1, nextDueDate: "2028-02-06" });
    expect(fixed.body.nextDueDate.slice(0, 10)).toBe("2028-02-06");
  });
});

describe("heartworm SNAP result", () => {
  it("stores the result and parasites, signs the test off and shows the rescue", async () => {
    const d = await add({ name: "Rex", species: "DOG", sex: "MALE", requestedServices: ["HEARTWORM_SNAP"] });
    const put = (body: object, c = staff, a = d) => c.put(`/api/animals/${a}/heartworm-result`, body);
    expect((await put({ result: "NEGATIVE" }, whiskers)).status).toBe(403);
    expect((await put({ result: "POSITIVE" })).status).toBe(400);
    expect((await put({ result: "POSITIVE", positiveFor: ["LYME", "ANAPLASMA"] })).status).toBe(200);
    expect((await item(d, "HEARTWORM_SNAP")).workStatus).toBe("DONE");
    expect((await whiskers.get(`/api/animals/${d}`)).body).toMatchObject({ heartwormResult: "POSITIVE", heartwormPositiveFor: ["LYME", "ANAPLASMA"] });
    expect((await staff.get(`/api/animals/${d}/cornerstone`)).body.text).toContain("Heartworm SNAP result: Positive: Lyme, Anaplasma");
    expect((await staff.get(`/api/animals/${d}/surgical-report.pdf`)).status).toBe(200);
    expect((await put({ result: "NEGATIVE", positiveFor: ["LYME"] })).body.heartwormPositiveFor).toEqual([]);
    expect((await put({ result: "NEGATIVE" }, staff, await add({ name: "Cat" }))).status).toBe(400);
  });
});
