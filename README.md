# Snips

Event management for high-volume spay/neuter days at Lebanon Veterinary Hospital: rescue and
animal-control registration, event-day tracking, medical/rabies records, controlled-substance
logging, group billing with Stripe, SMS pickup notices, and fast Cornerstone transfer.

> **Status:** the backend is fully functional and tested. The web UI in `public/` is a deliberately bare
> placeholder that exercises the real API. It's meant to be replaced.

## Stack

| Layer | Choice | Why |
|---|---|---|
| API | Node 20+, TypeScript, Fastify 5 | Fast, typed, one codebase for web + the future iOS app |
| DB | PostgreSQL via Prisma 6 | Neon or Supabase in production, embedded Postgres locally |
| Auth | Server-side sessions (hashed tokens in DB), scrypt passwords | httpOnly cookie for web, `Authorization: Bearer` for iOS |
| Realtime | Server-Sent Events (`/api/stream`) | Dashboard updates live, no client library needed |
| Payments | Stripe Checkout + signature-verified webhooks | One group balance per org per event |
| SMS | Twilio | Dev mode logs instead of sending |
| PDFs | pdfkit | Rabies certificates, quotes, invoices |
| Exports | CSV + Excel (exceljs) | Cornerstone import / manual transfer |

## Getting started

```bash
npm install
cp .env.example .env
npm run db:start        # terminal 1: local Postgres on :5433 (data in .pgdata/)
npm run db:migrate      # terminal 2: create tables + retention triggers
npm run db:seed         # realistic test data
npm run dev             # http://localhost:3000
npm test                # integration tests on a throwaway database
```

Dev logins are in [prisma/dev-users.ts](prisma/dev-users.ts): an admin, a tech, and three shelters
(one logs in by phone number).

## Roles

| Role | Who | Can |
|---|---|---|
| `ADMIN` | Susan / office | Everything: pricing, charges, users, events, drug containers, audit log |
| `STAFF` | Techs / workers | Status buttons, edit any animal, medical notes, vaccinations, controlled-substance entries, record in-clinic payments, Cornerstone view, exports |
| `ORG` | Rescue / animal control | Own org only: register and edit animals before check-in, upload prior rabies certs, view quotes/bill, pay online, see notifications |

Org isolation is enforced in one place (`orgScope()` in [src/lib/auth.ts](src/lib/auth.ts)) and
applied to every query. Records from another org return **404**, not 403, so IDs can't be probed.
Tests cover this directly.

## Data model ([prisma/schema.prisma](prisma/schema.prisma))

```
Organization ─┬─ User (ORG)                Event ─┬─ Animal ─┬─ Charge (per-animal line)
              ├─ Animal ──────────────────────────┘          ├─ Vaccination ── Document
              ├─ Charge (animalId null = group adjustment)   ├─ Document (uploads, generated certs)
              ├─ Payment ── (StripeEvent for idempotency)    ├─ MedicalNote (append-only)
              └─ Notification (SMS log)                      ├─ StatusChange (append-only)
                                                             └─ ControlledSubstanceEntry ── DrugContainer
PriceRule (default price list)   AuditLog (append-only, every write)   Session
```

**Retention (FR-012) and auditability (NFR-007)** are enforced *in the database*, not just the app.
Triggers make `AuditLog`, `MedicalNote`, `StatusChange` and `ControlledSubstanceEntry` append-only.
`Animal`, `Vaccination`, `Document`, `DrugContainer` and `Payment` rows can't be deleted at all.
Animals are *voided* instead.

## Event-day workflow

1. **Before:** shelters sign up (`/api/auth/register-org`) and batch-register cats. Each cat gets a
   voucher (`V00042`) and a procedure charge from the price list (by species and sex).
2. **Check-in → In progress → Completed → Ready for pickup → Picked up:** staff press status buttons.
   Every change is timestamped, logged, and pushed live to dashboards.
   Admins can cap cats and dogs per event (`maxCats` / `maxDogs`). Shelters can't pass the cap; the clinic can.
   Under **Work done**, staff mark each requested item done or not done, and add anything asked for at drop-off.
   Signing work off is what bills it (`Charge.workStatus`); until then it's only an estimate.
3. **Ready for pickup:** once *all* of an org's animals are ready, the primary contact (and pickup
   person) gets one SMS (FR-004). Orgs can opt in to a text per animal (`notifyEachAnimal`).
4. **Billing:** the admin adjusts per-animal or group charges. Quote/invoice PDFs are available at any time.
   **Online payment opens only when every animal is done and all work is signed off.** Stripe webhooks mark it Paid/Failed.
   Staff can also record cash, check, or card payments in the clinic.
5. **After:** Cornerstone view (labeled fields, copy one field or the whole record) and CSV/Excel export.

## API map

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register-org`, `POST /api/auth/login` (email or phone), `POST /api/auth/logout`, `GET /api/auth/me`, `GET/POST /api/users` (admin) |
| Orgs / events | `GET/PATCH /api/organizations[/:id]`, `GET/POST/PATCH /api/events` |
| Animals | `GET /api/animals?eventId&status&q=` (name/voucher/crate), `POST /api/animals/batch`, `GET/PATCH /api/animals/:id`, `POST /api/animals/:id/status`, `/void`, `/notes`, `GET /api/animals/:id/cornerstone`, `POST /api/animals/:id/work` (add an item), `POST /api/animals/:id/work/status` (sign off), `PUT /api/animals/:id/heartworm-result` |
| Records | `POST /api/animals/:id/vaccinations`, `PATCH /api/vaccinations/:id`, `GET /api/vaccinations/:id/certificate.pdf`, `POST /api/vaccinations/:id/certificate` (file a copy), `POST /api/animals/:id/documents` (multipart), `GET /api/documents/:id/download` |
| Pricing | `GET /api/price-rules`, `PUT /api/price-rules/:code`, `POST/PATCH/DELETE /api/charges` |
| Billing | `GET /api/billing/:org/:event`, `GET …/quote.pdf?kind=quote\|invoice`, `POST …/checkout` (Stripe), `POST …/payments` (in-clinic), `POST /api/webhooks/stripe` |
| Controlled | `GET/POST /api/drug-containers`, `POST /api/drug-containers/:id/close`, `GET/POST /api/controlled-entries` |
| Ops | `GET /api/dashboard?eventId`, `GET /api/stream` (SSE), `GET /api/exports/animals.csv\|xlsx`, `GET /api/notifications`, `GET /api/audit` |

Browser requests that use the session cookie must send `X-Requested-With: snips` (CSRF guard).
Bearer-token clients like the iOS app don't need it.

## Deploying for free: Render + Supabase

One Render web service runs the whole app: the API *and* the web pages, at one address.
Supabase holds the database and the uploaded documents. Both free plans cost $0:

```
 Browser ──► https://snips.onrender.com   (Render free: pages + API)
                     ├──► Supabase free: Postgres (500 MB) + private file bucket (1 GB)
                     ├──► Stripe (payments, optional)
                     └──► Twilio (SMS, optional)
```

**Free-plan catches, and how they're handled**
- **Render sleeps after 15 idle minutes**, and the next visit takes about a minute to wake it.
  On event day, open the site a few minutes early. Once people are using it, it stays awake.
  Switching to the paid Starter plan removes this.
- **Supabase pauses a free project after a week with no activity.** The included GitHub Action
  ([.github/workflows/keepalive.yml](.github/workflows/keepalive.yml)) pings the app every 3 days to prevent that.
- **Render's free disk is wiped on restart**, so documents go to Supabase Storage (`STORAGE_DRIVER=s3`),
  never to local disk. Render's own free database is deleted after 30 days, so it isn't used.

**1. Supabase (database + document storage)**
1. Create a free project. Under **Connect**, copy the **Session pooler** connection string
   (with your database password filled in). That's `DATABASE_URL`.
2. **Storage → New bucket** named `snips-documents`. Leave it **private** (not public).
3. **Storage → S3 Connection**: note the Endpoint and Region, and create an access key pair.

**2. Render (the app)**
1. Sign up with GitHub, then **New → Blueprint** and pick this repo. It reads [render.yaml](render.yaml).
2. Fill in the values it asks for: the Supabase values above, and `APP_URL` (the address Render
   gives the service, e.g. `https://snips.onrender.com`. You can set it after the first deploy).
   Leave Stripe and Twilio blank until you want them. Database migrations run automatically on every deploy.
3. Create the first admin account once, **from your own computer** (Render's free plan has no Shell tab).
   In a terminal in this project folder, run:
   ```
   npm run create-admin -- --live
   ```
   It asks you to paste your Supabase connection string, then your login email, name and a password,
   and shows which database it changed. It also adds a starting price list with placeholder amounts.
   Forgot the password? Run `npm run create-admin -- --live --reset`. Don't run the dev seed in production.
   More clinic accounts can then be added in the app under **Settings → Staff accounts**.
4. Open the address, log in as that admin, and create the first event.

Every push to `main` redeploys automatically.

**3. Keep-alive:** GitHub repo → **Settings → Secrets and variables → Actions → Variables** →
new variable `SNIPS_URL` = your Render address.

**4. Stripe (when ready):** add a webhook endpoint `https://<your-app>/api/webhooks/stripe` for `checkout.session.*`,
`payment_intent.payment_failed` and `charge.refunded`, and put its signing secret in `STRIPE_WEBHOOK_SECRET`.
Stripe has no monthly fee and charges per transaction. Locally: `stripe listen --forward-to localhost:3000/api/webhooks/stripe`.

**5. Twilio (when ready):** set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`.
This is the one piece that isn't free: a phone number plus a small charge per text, and US texting needs
A2P 10DLC registration. Until it's set, texts are logged instead of sent.

*Hosting the pages elsewhere:* the API also supports pages on a different site (set `SNIPS_API_URL` in
[public/config.js](public/config.js) and `ALLOWED_ORIGINS` on the server). That isn't needed for the setup above.

## Open items / needs verification

- **Controlled substances (FR-011):** the fields follow DEA dispensing-log requirements (drug, schedule,
  container/lot, dose, volume, patient, administering person, witnessed waste, running balance).
  Confirm with LVH and CT DCP before relying on it, along with biennial inventory and DEA 222 handling.
- **Rabies certificate:** the layout follows the NASPHV Form 51 fields. Confirm it meets CT requirements.
- **Realtime across servers:** the SSE bus is in-process. For more than one server instance, back it with
  Postgres `LISTEN/NOTIFY` or Supabase Realtime.
- **Postgres row-level security:** isolation is currently enforced in the API layer (tested). RLS
  policies would add a second layer if the DB is ever exposed directly (e.g. Supabase client SDK).
- **iOS card payments (NFR-003):** in-clinic card payments are recorded manually today. Stripe Terminal
  Tap to Pay needs a connection-token endpoint and the iOS app.
- **Phone-only shelter login:** phone + password works now. SMS one-time codes could come later.
