// Creates a clinic admin (or staff) account in whatever DATABASE_URL points at.
// Usage: npx tsx scripts/create-admin.ts <email> "<Full Name>" [ADMIN|STAFF]
// The password is read from the SNIPS_ADMIN_PASSWORD env var, or asked for interactively.
import { createInterface } from "node:readline/promises";
import { prisma } from "../src/db.js";
import { hashPassword } from "../src/lib/auth.js";
import { DEFAULT_PRICE_RULES } from "../src/services/billing.js";

const [email, name, role = "ADMIN"] = process.argv.slice(2);
if (!email || !name || !["ADMIN", "STAFF"].includes(role)) {
  console.error('Usage: npx tsx scripts/create-admin.ts <email> "<Full Name>" [ADMIN|STAFF]');
  process.exit(1);
}

let password = process.env.SNIPS_ADMIN_PASSWORD ?? "";
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question("Password (10+ characters): ");
  rl.close();
}
if (password.length < 10) {
  console.error("Password must be at least 10 characters.");
  process.exit(1);
}

const user = await prisma.user.create({
  data: { email: email.toLowerCase(), name, role: role as "ADMIN" | "STAFF", passwordHash: await hashPassword(password) },
});
console.log(`Created ${user.role} ${user.email}`);

if ((await prisma.priceRule.count()) === 0) {
  await prisma.priceRule.createMany({ data: DEFAULT_PRICE_RULES.map((r) => ({ ...r })) });
  console.log("Added the default price list (placeholder amounts; edit them before the first event).");
}
await prisma.$disconnect();
