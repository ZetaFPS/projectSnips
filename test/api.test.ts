import { beforeAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import { execSync } from "node:child_process";
import { prisma } from "../src/db.js";
import { smsOutbox } from "../src/services/sms.js";
import { subscribe } from "../src/lib/realtime.js";
import { client, DEV_USERS, getApp, login, type Client } from "./helpers.js";

let admin: Client, staff: Client, paws: Client, acs: Client, whiskers: Client, anon: Client;
let eventId: string;
const orgId: Record<string, string> = {};

beforeAll(async () => {
  execSync("npx tsx prisma/seed.ts", { env: process.env, stdio: "ignore" });
  const app = await getApp();
  anon = client(app);
  admin = await login(app, DEV_USERS.admin.email, DEV_USERS.admin.password);
  staff = await login(app, DEV_USERS.staff.email, DEV_USERS.staff.password);
  paws = await login(app, DEV_USERS.paws.email, DEV_USERS.paws.password);
  acs = await login(app, "(860) 555-0142", DEV_USERS.acs.password); // phone login, loose formatting
  whiskers = await login(app, DEV_USERS.whiskers.email, DEV_USERS.whiskers.password);
  eventId = (await prisma.event.findFirstOrThrow({ where: { status: "ACTIVE" } })).id;
  for (const o of await prisma.organization.findMany()) orgId[o.name] = o.id;
});

const PAWS = "Paws & Claws Rescue", ACS = "Lebanon Animal Control", WH = "Whisker Haven";
const ACK = { ecollarInitials: "MP", disclosuresName: "Morgan Price" };

function multipart(fields: Record<string, string>, file: { name: string; type: string; data: Buffer }) {
  const boundary = "----snipsTest" + Date.now();
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
  parts.push(file.data, Buffer.from(`\r\n--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

async function tokenFor(email: string, password: string) {
  const app = await getApp();
  return (await app.inject({ method: "POST", url: "/api/auth/login", payload: { identifier: email, password } })).json().token as string;
}

/** Signs off every requested item for an organization's animals. */
async function signOffAll(organizationId: string) {
  for (const a of await prisma.animal.findMany({ where: { organizationId, eventId, voidedAt: null } })) {
    const { workIds } = (await staff.get(`/api/animals/${a.id}`)).body;
    if (workIds.length) expect((await staff.post(`/api/animals/${a.id}/work/status`, { chargeIds: workIds, status: "DONE" })).status).toBe(200);
  }
}

describe("authentication", () => {
  it("rejects bad passwords and anonymous access", async () => {
    const app = await getApp();
    const bad = await app.inject({ method: "POST", url: "/api/auth/login", payload: { identifier: DEV_USERS.admin.email, password: "wrong" } });
    expect(bad.statusCode).toBe(401);
    expect((await anon.get("/api/auth/me")).status).toBe(401);
    expect((await anon.get("/api/animals")).status).toBe(401);
  });

  it("sets an httpOnly session cookie and requires the CSRF header for cookie auth", async () => {
    const app = await getApp();
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { identifier: DEV_USERS.paws.email, password: DEV_USERS.paws.password } });
    const cookie = res.cookies.find((c) => c.name === "snips_session")!;
    expect(cookie.httpOnly).toBe(true);
    const cookieHeader = { cookie: `snips_session=${cookie.value}` };
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: cookieHeader })).statusCode).toBe(200);
    const noCsrf = await app.inject({ method: "POST", url: "/api/auth/logout", headers: cookieHeader });
    expect(noCsrf.statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: "/api/auth/logout", headers: { ...cookieHeader, "x-requested-with": "snips" } });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers: cookieHeader })).statusCode).toBe(401);
  });

  it("lets a shelter sign up with its organization", async () => {
    const res = await anon.post("/api/auth/register-org", {
      organization: { name: "Second Chance Cats", contactName: "Pat Doe", contactPhone: "860-555-0199" },
      user: { name: "Pat Doe", email: "pat@secondchance.test", password: "correct-horse-battery" },
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe("ORG");
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: res.body.user.organizationId } });
    expect(org.contactPhone).toBe("+18605550199");
    expect(org.color).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("organization isolation", () => {
  it("only returns the caller's own animals, even when asking for another org", async () => {
    const own = await paws.get(`/api/animals?eventId=${eventId}`);
    expect(own.body.length).toBe(7);
    expect(new Set(own.body.map((a: any) => a.organizationId))).toEqual(new Set([orgId[PAWS]]));
    const sneaky = await paws.get(`/api/animals?organizationId=${orgId[WH]}`);
    expect(sneaky.body.every((a: any) => a.organizationId === orgId[PAWS])).toBe(true);
  });

  it("404s on another org's animal, bill and organization", async () => {
    const other = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[WH] } });
    expect((await paws.get(`/api/animals/${other.id}`)).status).toBe(404);
    expect((await paws.patch(`/api/animals/${other.id}`, { name: "x" })).status).toBe(404);
    expect((await paws.get(`/api/billing/${orgId[WH]}/${eventId}`)).status).toBe(404);
    expect((await paws.get(`/api/organizations/${orgId[WH]}`)).status).toBe(404);
    expect((await paws.get("/api/organizations")).body.length).toBe(1);
  });

  it("blocks shelters from clinic-only actions", async () => {
    const own = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS] } });
    expect((await paws.post(`/api/animals/${own.id}/status`, { status: "PICKED_UP" })).status).toBe(403);
    expect((await paws.get(`/api/dashboard?eventId=${eventId}`)).status).toBe(403);
    expect((await paws.get(`/api/exports/animals.csv`)).status).toBe(403);
    expect((await paws.post("/api/charges", { animalId: own.id, kind: "DISCOUNT", description: "free", amountCents: 10000 })).status).toBe(403);
    expect((await paws.get(`/api/animals/${own.id}/cornerstone`)).status).toBe(403);
    expect((await staff.post("/api/charges", { animalId: own.id, kind: "DISCOUNT", description: "x", amountCents: 1 })).status).toBe(403); // pricing is admin-only
  });
});

describe("registration", () => {
  it("batch-registers cats with vouchers and price-list charges", async () => {
    const res = await whiskers.post("/api/animals/batch", {
      eventId,
      acknowledgements: ACK,
      animals: [
        { name: "Sprout", sex: "FEMALE", ageText: "6 months", weightLbs: 5.5, color: "Tabby" },
        { name: "Bean", sex: "MALE", ageText: "~1 yr", weightLbs: 8 },
        { name: "Mystery", sex: "UNKNOWN" },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body[0].voucher).toMatch(/^V\d{5}$/);
    const [sprout, bean, mystery] = await Promise.all(
      res.body.map((a: any) => prisma.charge.findMany({ where: { animalId: a.id } })),
    );
    expect(sprout[0].amountCents).toBe(16000); // intake form: feline spay $160
    expect(bean[0].amountCents).toBe(12000); // feline neuter $120
    expect(mystery).toHaveLength(0); // sex unknown -> admin prices it

    // Correcting sex swaps the procedure charge.
    await whiskers.patch(`/api/animals/${res.body[2].id}`, { sex: "FEMALE" });
    const after = await prisma.charge.findMany({ where: { animalId: res.body[2].id } });
    expect(after.map((c) => c.priceRuleCode)).toEqual(["CAT_SPAY"]);
  });

  it("finds animals by voucher number or name", async () => {
    const a = await prisma.animal.findFirstOrThrow({ where: { name: "Pickles" } });
    const byVoucher = await staff.get(`/api/animals?q=V${String(a.voucherSeq).padStart(5, "0")}`);
    expect(byVoucher.body.map((x: any) => x.id)).toContain(a.id);
    const byName = await staff.get(`/api/animals?q=pick`);
    expect(byName.body.map((x: any) => x.id)).toContain(a.id);
  });

  it("locks shelter edits after check-in", async () => {
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS], status: "CHECKED_IN" } });
    expect((await paws.patch(`/api/animals/${a.id}`, { name: "Renamed" })).status).toBe(403);
    expect((await staff.patch(`/api/animals/${a.id}`, { name: "Renamed", crate: "P9" })).status).toBe(200);
  });
});

describe("status tracking and SMS", () => {
  it("records history, publishes live updates and texts when the whole group is ready", async () => {
    const live: any[] = [];
    const off = subscribe((m) => live.push(m));
    smsOutbox.length = 0;
    const animals = await prisma.animal.findMany({ where: { organizationId: orgId[WH], voidedAt: null }, orderBy: { voucherSeq: "asc" } });
    for (const [i, a] of animals.entries()) {
      for (const status of ["CHECKED_IN", "IN_PROGRESS", "COMPLETED", "READY_FOR_PICKUP"]) {
        const r = await staff.post(`/api/animals/${a.id}/status`, { status });
        expect(r.status).toBe(200);
      }
      // Whisker Haven doesn't opt in to per-animal texts: nothing until the last one.
      if (i < animals.length - 1) expect(smsOutbox).toHaveLength(0);
    }
    off();
    expect(smsOutbox).toHaveLength(1);
    expect(smsOutbox[0]!.to).toBe("+18605550177");
    expect(smsOutbox[0]!.body).toContain(`All ${animals.length}`);
    expect(live.filter((m) => m.type === "animal.updated").length).toBe(animals.length * 4);

    const history = await prisma.statusChange.findMany({ where: { animalId: animals[0]!.id } });
    expect(history.map((h) => h.toStatus)).toEqual(["CHECKED_IN", "IN_PROGRESS", "COMPLETED", "READY_FOR_PICKUP"]);
    const notes = await prisma.notification.findMany({ where: { organizationId: orgId[WH] } });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.status).toBe("SKIPPED"); // Twilio not configured in tests

    // A re-toggle doesn't send a duplicate "all ready" text.
    await staff.post(`/api/animals/${animals[0]!.id}/status`, { status: "COMPLETED" });
    await staff.post(`/api/animals/${animals[0]!.id}/status`, { status: "READY_FOR_PICKUP" });
    expect(smsOutbox).toHaveLength(1);
  });

  it("texts per animal when an org opts in", async () => {
    smsOutbox.length = 0;
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[ACS], status: "COMPLETED" } });
    await staff.post(`/api/animals/${a.id}/status`, { status: "READY_FOR_PICKUP" });
    expect(smsOutbox).toHaveLength(1);
    expect(smsOutbox[0]!.body).toContain("is ready for pickup");
  });
});

describe("pricing, quotes and payments", () => {
  it("computes the group bill with adjustments", async () => {
    const before = (await admin.get(`/api/billing/${orgId[ACS]}/${eventId}`)).body;
    const animalsSum = before.animals.reduce((s: number, a: any) => s + a.subtotalCents, 0);
    expect(before.totalCents).toBe(animalsSum - 2500); // seeded municipal discount
    // Work that isn't signed off is only an estimate.
    expect(before.pendingCount).toBeGreaterThan(0);
    expect(before.estimatedTotalCents).toBeGreaterThan(before.totalCents);
    const add = await admin.post("/api/charges", { organizationId: orgId[ACS], eventId, kind: "DISCOUNT", description: "Extra", amountCents: 1000 });
    expect(add.body.amountCents).toBe(-1000);
    const after = (await acs.get(`/api/billing/${orgId[ACS]}/${eventId}`)).body;
    expect(after.totalCents).toBe(before.totalCents - 1000);
    expect(after.paymentStatus).toBe("UNPAID");
  });

  it("generates quote and invoice PDFs", async () => {
    const res = await paws.get(`/api/billing/${orgId[PAWS]}/${eventId}/quote.pdf?kind=invoice`);
    expect(res.status).toBe(200);
    expect(res.raw.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("only opens payment once every animal is done", async () => {
    const r = await paws.post(`/api/billing/${orgId[PAWS]}/${eventId}/checkout`);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("NOT_READY");
    // Whisker Haven is finished, but nobody has signed off the work: the bill isn't final.
    expect((await whiskers.post(`/api/billing/${orgId[WH]}/${eventId}/checkout`)).body.code).toBe("NOT_SIGNED_OFF");
    await signOffAll(orgId[WH]!);
    // Whisker Haven is all done; Stripe isn't configured in tests.
    expect((await whiskers.post(`/api/billing/${orgId[WH]}/${eventId}/checkout`)).body.code).toBe("STRIPE_DISABLED");
  });

  it("marks payments paid from a verified Stripe webhook, once", async () => {
    const app = await getApp();
    const bill = (await admin.get(`/api/billing/${orgId[WH]}/${eventId}`)).body;
    const payment = await prisma.payment.create({
      data: { organizationId: orgId[WH]!, eventId, amountCents: bill.balanceCents, method: "STRIPE_CHECKOUT", stripeCheckoutId: "cs_test_snips_1" },
    });
    expect((await admin.get(`/api/billing/${orgId[WH]}/${eventId}`)).body.paymentStatus).toBe("PENDING");

    const payload = JSON.stringify({
      id: "evt_test_1", object: "event", type: "checkout.session.completed",
      data: { object: { id: "cs_test_snips_1", object: "checkout.session", payment_status: "paid", amount_total: bill.balanceCents, payment_intent: "pi_test_1" } },
    });
    const send = (sig: string) =>
      app.inject({ method: "POST", url: "/api/webhooks/stripe", payload, headers: { "content-type": "application/json", "stripe-signature": sig } });

    expect((await send("t=1,v1=forged")).statusCode).toBe(400);
    const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test_snips" });
    expect((await send(sig)).statusCode).toBe(200);
    const paid = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(paid.status).toBe("PAID");
    expect(paid.stripePaymentIntentId).toBe("pi_test_1");
    expect((await send(sig)).json().duplicate).toBe(true);

    const after = (await whiskers.get(`/api/billing/${orgId[WH]}/${eventId}`)).body;
    expect(after.paymentStatus).toBe("PAID");
    expect(after.balanceCents).toBe(0);
  });

  it("lets staff record an in-clinic payment for the balance", async () => {
    await signOffAll(orgId[ACS]!);
    const r = await staff.post(`/api/billing/${orgId[ACS]}/${eventId}/payments`, { method: "CHECK", reference: "1042" });
    expect(r.status).toBe(201);
    const bill = (await admin.get(`/api/billing/${orgId[ACS]}/${eventId}`)).body;
    expect(bill.balanceCents).toBe(0);
    expect(bill.paymentStatus).toBe("PAID");
  });
});

describe("documents and certificates", () => {
  it("stores uploads privately and serves them only to permitted users", async () => {
    const app = await getApp();
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS] } });
    const pdf = Buffer.from("%PDF-1.4\n% prior rabies certificate\n");
    const token = await tokenFor(DEV_USERS.paws.email, DEV_USERS.paws.password);
    const mp = multipart({ kind: "RABIES_CERT_UPLOAD" }, { name: "rabies.pdf", type: "application/pdf", data: pdf });
    const up = await app.inject({ method: "POST", url: `/api/animals/${a.id}/documents`, payload: mp.payload, headers: { ...mp.headers, authorization: `Bearer ${token}` } });
    expect(up.statusCode).toBe(201);
    expect(up.json().storageKey).toBeUndefined();

    const dl = await admin.get(`/api/documents/${up.json().id}/download`);
    expect(dl.raw.rawPayload.equals(pdf)).toBe(true);
    expect((await whiskers.get(`/api/documents/${up.json().id}/download`)).status).toBe(404);

    const exe = multipart({}, { name: "x.exe", type: "application/x-msdownload", data: Buffer.from("MZ") });
    const bad = await app.inject({ method: "POST", url: `/api/animals/${a.id}/documents`, payload: exe.payload, headers: { ...exe.headers, authorization: `Bearer ${token}` } });
    expect(bad.statusCode).toBe(400);
  });

  it("fills and files a rabies certificate PDF", async () => {
    const v = await prisma.vaccination.findFirstOrThrow({ where: { type: "RABIES" } });
    const get = await admin.get(`/api/vaccinations/${v.id}/certificate.pdf`);
    expect(get.raw.rawPayload.subarray(0, 4).toString()).toBe("%PDF");
    const filed = await admin.post(`/api/vaccinations/${v.id}/certificate`);
    expect(filed.status).toBe(201);
    expect(filed.body.kind).toBe("RABIES_CERT_GENERATED");
  });

  it("only lets shelters add prior vaccination records", async () => {
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS] } });
    const body = { type: "RABIES", source: "ADMINISTERED_HERE", dateAdministered: "2026-01-05", durationYears: 3 };
    expect((await paws.post(`/api/animals/${a.id}/vaccinations`, body)).status).toBe(403);
    const ok = await paws.post(`/api/animals/${a.id}/vaccinations`, { ...body, source: "PRIOR_RECORD" });
    expect(ok.status).toBe(201);
    expect(ok.body.nextDueDate.slice(0, 10)).toBe("2029-01-05");
  });
});

describe("Cornerstone and exports", () => {
  it("returns labeled copyable fields and exports CSV/Excel", async () => {
    const a = await prisma.animal.findFirstOrThrow({ where: { name: "Mittens" } });
    const cs = await staff.get(`/api/animals/${a.id}/cornerstone`);
    const f = Object.fromEntries(cs.body.fields.map((x: any) => [x.key, x.value]));
    expect(f.patientName).toBe("Mittens");
    expect(f.clientName).toBe(PAWS);
    expect(f.rabiesLot).toBe("R4471A");
    expect(cs.body.text).toContain("Patient Name: Mittens");

    const csv = await admin.get(`/api/exports/animals.csv?eventId=${eventId}`);
    const text = csv.raw.body;
    expect(text).toContain("Snips voucher #");
    expect(text).toContain("CT voucher #");
    expect(text).toContain("Mittens");
    const xlsx = await admin.get(`/api/exports/animals.xlsx?eventId=${eventId}`);
    expect(xlsx.raw.rawPayload.subarray(0, 2).toString()).toBe("PK");
  });
});

describe("controlled substances", () => {
  it("logs administrations against a container and prevents overdraw", async () => {
    const c = await prisma.drugContainer.findFirstOrThrow();
    const a = await prisma.animal.findFirstOrThrow({ where: { name: "Biscuit" } });
    const ok = await staff.post("/api/controlled-entries", { containerId: c.id, animalId: a.id, doseMg: 25, volumeMl: 0.25, route: "IM" });
    expect(ok.status).toBe(201);
    expect(ok.body.remainingMl).toBe("9.75");
    const over = await staff.post("/api/controlled-entries", { containerId: c.id, animalId: a.id, volumeMl: 50 });
    expect(over.status).toBe(409);
    expect((await staff.post("/api/controlled-entries", { containerId: c.id, kind: "WASTE", volumeMl: 0.1 })).status).toBe(400); // needs witness
    expect((await paws.get("/api/controlled-entries")).status).toBe(403);
  });
});

describe("retention guards (database level)", () => {
  it("blocks deleting animals and editing append-only records", async () => {
    const a = await prisma.animal.findFirstOrThrow();
    await expect(prisma.animal.delete({ where: { id: a.id } })).rejects.toThrow(/retained/);
    const entry = await prisma.controlledSubstanceEntry.findFirstOrThrow();
    await expect(prisma.controlledSubstanceEntry.update({ where: { id: entry.id }, data: { notes: "edited" } })).rejects.toThrow(/append-only/);
    const log = await prisma.auditLog.findFirstOrThrow();
    await expect(prisma.auditLog.delete({ where: { id: log.id } })).rejects.toThrow(/append-only/);
  });

  it("voids instead of deleting, with an audit trail", async () => {
    const a = await prisma.animal.findFirstOrThrow({ where: { organizationId: orgId[PAWS], status: "CHECKED_IN" } });
    const r = await staff.post(`/api/animals/${a.id}/void`, { reason: "Shelter withdrew" });
    expect(r.body.voidedAt).toBeTruthy();
    expect((await paws.get(`/api/animals?eventId=${eventId}`)).body.map((x: any) => x.id)).not.toContain(a.id);
    const trail = (await admin.get(`/api/audit?entityType=Animal&entityId=${a.id}`)).body;
    expect(trail.map((t: any) => t.action)).toContain("animal.void");
  });
});

describe("dashboard", () => {
  it("summarizes the event", async () => {
    const d = (await admin.get(`/api/dashboard?eventId=${eventId}`)).body;
    expect(d.totals.organizations).toBe(3);
    expect(d.totals.animals).toBe(await prisma.animal.count({ where: { eventId, voidedAt: null } }));
    const wh = d.organizations.find((o: any) => o.name === WH);
    expect(wh.paymentStatus).toBe("PAID");
    expect(wh.color).toBe("#16a34a");
    expect(d.totals.revenueCents).toBeGreaterThan(0);
  });
});

describe("split hosting (pages on Weavoa, API elsewhere)", () => {
  const SITE = "https://snips.weavoa.com";

  it("allows CORS only from configured origins", async () => {
    const app = await getApp();
    const preflight = (origin: string) =>
      app.inject({
        method: "OPTIONS",
        url: "/api/auth/login",
        headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type,authorization,x-requested-with" },
      });
    const ok = await preflight(SITE);
    expect(ok.headers["access-control-allow-origin"]).toBe(SITE);
    expect(String(ok.headers["access-control-allow-headers"])).toContain("authorization");
    const evil = await preflight("https://evil.example");
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("signs up and logs in cross-origin with a Bearer token, no cookie needed", async () => {
    const app = await getApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register-org",
      headers: { origin: SITE, "x-requested-with": "snips" },
      payload: {
        organization: { name: "Cross Origin Cats", contactName: "Kai", contactPhone: "8605550188" },
        user: { name: "Kai", email: "kai@crossorigin.test", password: "long-enough-pw" },
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.headers["access-control-allow-origin"]).toBe(SITE);
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { origin: SITE, authorization: `Bearer ${res.json().token}` } });
    expect(me.json().user.email).toBe("kai@crossorigin.test");
    // Downloads must expose the filename header to cross-origin pages.
    const pdf = await app.inject({
      method: "GET",
      url: `/api/billing/${me.json().user.organizationId}/${eventId}/quote.pdf`,
      headers: { origin: SITE, authorization: `Bearer ${res.json().token}` },
    });
    expect(String(pdf.headers["access-control-expose-headers"])).toContain("content-disposition");
  });

  it("issues single-use stream tickets and rejects bad ones", async () => {
    const t = await paws.post("/api/stream/ticket");
    expect(t.status).toBe(200);
    expect(t.body.ticket).toMatch(/^[\w-]{20,}$/);
    expect((await anon.post("/api/stream/ticket")).status).toBe(401);
    expect((await anon.get("/api/stream?ticket=not-a-real-ticket")).status).toBe(401);
  });
});
