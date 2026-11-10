// Creates a clinic admin/staff account, or resets an existing account's password.
//
// Easiest (asks for everything, nothing to escape):
//   npm run create-admin -- --live            create an account on the live database
//   npm run create-admin -- --live --reset    set a new password for an existing account
//
// Optional flags instead of answering prompts: --db "<connection string>" --email you@clinic.com
// --name "Your Name" --role STAFF (default ADMIN).
// Without --live or --db, it uses DATABASE_URL from .env, i.e. your LOCAL dev database.
import { parseArgs } from "node:util";
import { createInterface } from "node:readline";

const { values: args } = parseArgs({
  options: {
    live: { type: "boolean", default: false },
    db: { type: "string" },
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "ADMIN" },
    reset: { type: "boolean", default: false },
  },
});

// Line reader that also works when several answers arrive at once (pasted together).
const rl = createInterface({ input: process.stdin });
const pending: string[] = [];
const waiting: ((line: string | null) => void)[] = [];
let inputClosed = false;
rl.on("line", (l) => { const w = waiting.shift(); if (w) w(l); else pending.push(l); });
rl.on("close", () => { inputClosed = true; waiting.splice(0).forEach((w) => w(null)); });
const fail = (msg: string): never => {
  console.error(`\n${msg}\n`);
  rl.close();
  process.exit(1);
};
const ask = async (q: string): Promise<string> => {
  process.stdout.write(q);
  const line = pending.length ? pending.shift()! : inputClosed ? null : await new Promise<string | null>((r) => waiting.push(r));
  if (line === null) fail("No answer given.");
  return line!.trim();
};

let dbUrl = args.db?.trim();
if (args.live && !dbUrl) {
  console.log("\nPaste your Supabase connection string (Supabase > Connect > Session pooler),");
  console.log("with your database password in place of [YOUR-PASSWORD], then press Enter.");
  dbUrl = (await ask("Connection string: ")).replace(/^["']|["']$/g, "");
}
if (dbUrl) {
  if (!/^postgres(ql)?:\/\//.test(dbUrl)) fail("That doesn't look like a connection string. It should start with postgresql://");
  if (/\[|\]/.test(dbUrl)) fail("The connection string still has [ ] in it. Replace [YOUR-PASSWORD], brackets included, with your database password.");
  process.env.DATABASE_URL = dbUrl; // must be set before Prisma loads
}

const { prisma } = await import("../src/db.js");
const { hashPassword } = await import("../src/lib/auth.js");
const { DEFAULT_PRICE_RULES } = await import("../src/services/billing.js");

// Show exactly which database this will change.
let url: URL;
try {
  url = new URL(process.env.DATABASE_URL ?? "");
} catch {
  fail("Couldn't read that connection string. Copy it again from Supabase.");
}
const isLocal = ["localhost", "127.0.0.1"].includes(url!.hostname);
console.log(`\nDatabase: ${url!.hostname}${url!.pathname}  ${isLocal ? "(LOCAL dev database on this computer, NOT the live site)" : "(live)"}`);
if (isLocal && !dbUrl) {
  const ok = await ask("This is your local test database, not the live site. Continue anyway? (y/N) ");
  if (!/^y/i.test(ok)) { console.log('To use the live database, run:  npm run create-admin -- --live'); rl.close(); process.exit(0); }
}

await prisma.$queryRaw`SELECT 1`.catch((e: Error) => {
  const line = e.message.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? e.message;
  fail(`Can't connect to that database: ${line}\nCheck the password in the connection string.`);
});
console.log("Connected.\n");

if (!["ADMIN", "STAFF"].includes(args.role!)) fail("--role must be ADMIN or STAFF");
const email = (args.email ?? (await ask("Login email: "))).trim().toLowerCase();
if (!email.includes("@")) fail("That isn't an email address.");

const existing = await prisma.user.findUnique({ where: { email } });
if (args.reset && !existing) fail(`No account with email ${email} in this database. Run without --reset to create it.`);
if (!args.reset && existing) fail(`An account with ${email} already exists. Run again with --reset to set a new password.`);

const name = args.reset ? "" : (args.name ?? (await ask("Your name (shown in the app): "))).trim();
if (!args.reset && !name) fail("A name is required.");

const password = process.env.SNIPS_ADMIN_PASSWORD ?? (await ask("Choose a password for logging in (10+ characters): "));
rl.close();
if (password.length < 10) fail("Password must be at least 10 characters.");

if (existing) {
  await prisma.user.update({ where: { id: existing.id }, data: { passwordHash: await hashPassword(password), active: true } });
  await prisma.session.deleteMany({ where: { userId: existing.id } });
  console.log(`\nPassword reset for ${existing.role} ${email}.`);
} else {
  const user = await prisma.user.create({
    data: { email, name, role: args.role as "ADMIN" | "STAFF", passwordHash: await hashPassword(password) },
  });
  console.log(`\nCreated ${user.role} account ${user.email}.`);
}

// Add any missing price-list items (existing prices are never changed).
const added = await prisma.priceRule.createMany({ data: DEFAULT_PRICE_RULES.map((r) => ({ ...r })), skipDuplicates: true });
if (added.count) console.log(`Added ${added.count} price-list items from the intake form (edit them under Settings > Prices).`);
console.log("You can now log in with this email and password.\n");
await prisma.$disconnect();
