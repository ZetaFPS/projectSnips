// Creates a clinic admin/staff account, or resets an existing account's password.
//
//   npm run create-admin -- --db "<Supabase connection string>" --email you@clinic.com --name "Your Name"
//   npm run create-admin -- --db "<...>" --email you@clinic.com --reset      (new password for existing account)
//   options: --role STAFF   (default ADMIN)
//
// --db works in any terminal (PowerShell, Git Bash, Command Prompt). Without it, the
// script uses DATABASE_URL from the environment / .env, i.e. your LOCAL dev database.
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";

const { values: args } = parseArgs({
  options: {
    db: { type: "string" },
    email: { type: "string" },
    name: { type: "string" },
    role: { type: "string", default: "ADMIN" },
    reset: { type: "boolean", default: false },
  },
});

if (args.db) process.env.DATABASE_URL = args.db.trim(); // must be set before Prisma loads
const { prisma } = await import("../src/db.js");
const { hashPassword } = await import("../src/lib/auth.js");
const { DEFAULT_PRICE_RULES } = await import("../src/services/billing.js");

const usage = () => {
  console.error('Usage: npm run create-admin -- --db "<connection string>" --email you@clinic.com --name "Your Name" [--role STAFF] [--reset]');
  process.exit(1);
};
const email = args.email?.trim().toLowerCase();
if (!email || !email.includes("@") || !["ADMIN", "STAFF"].includes(args.role!)) usage();
if (!args.reset && !args.name) usage();

// Show exactly which database this will change.
const url = new URL(process.env.DATABASE_URL ?? "");
const target = `${url.hostname}${url.pathname}`;
const isLocal = ["localhost", "127.0.0.1"].includes(url.hostname);
console.log(`\nDatabase: ${target}  ${isLocal ? "(LOCAL dev database on this computer, NOT the live site)" : "(live)"}`);

const rl = createInterface({ input: process.stdin, output: process.stdout });
if (isLocal && !args.db) {
  const ok = await rl.question('No --db given, so this is your local database. Continue anyway? (y/N) ');
  if (!/^y/i.test(ok)) { rl.close(); process.exit(0); }
}

await prisma.$queryRaw`SELECT 1`.catch((e: Error) => {
  console.error("\nCan't connect to that database:", e.message.split("\n").find((l) => l.trim()) ?? e.message);
  process.exit(1);
});

const existing = await prisma.user.findUnique({ where: { email } });
if (args.reset && !existing) { console.error(`\nNo account with email ${email} in this database.`); process.exit(1); }
if (!args.reset && existing) { console.error(`\nAn account with ${email} already exists. Add --reset to set a new password.`); process.exit(1); }

const password = process.env.SNIPS_ADMIN_PASSWORD ?? (await rl.question("New password (10+ characters): ")).trim();
rl.close();
if (password.length < 10) { console.error("Password must be at least 10 characters."); process.exit(1); }

if (existing) {
  await prisma.user.update({ where: { id: existing.id }, data: { passwordHash: await hashPassword(password), active: true } });
  await prisma.session.deleteMany({ where: { userId: existing.id } });
  console.log(`\nPassword reset for ${existing.role} ${email}.`);
} else {
  const user = await prisma.user.create({
    data: { email, name: args.name!.trim(), role: args.role as "ADMIN" | "STAFF", passwordHash: await hashPassword(password) },
  });
  console.log(`\nCreated ${user.role} account ${user.email}.`);
}

if ((await prisma.priceRule.count()) === 0) {
  await prisma.priceRule.createMany({ data: DEFAULT_PRICE_RULES.map((r) => ({ ...r })) });
  console.log("Added the starting price list (placeholder amounts; edit them under Settings > Prices).");
}
console.log("You can now log in with this email and password.\n");
await prisma.$disconnect();
