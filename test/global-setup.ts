import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { TEST_ENV } from "../vitest.config.js";

// Each run gets its own brand-new database (never touches dev/prod data),
// migrated from scratch, and dropped afterwards.
const SERVER = process.env.TEST_DB_SERVER ?? "postgresql://snips:snips@localhost:5433";

export default async function setup() {
  const name = `snips_test_${Date.now()}_${process.pid}`;
  const admin = new PrismaClient({ datasourceUrl: `${SERVER}/postgres` });
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  const url = `${SERVER}/${name}`;
  process.env.DATABASE_URL = url; // inherited by test workers
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: url }, stdio: "ignore" });
  rmSync(TEST_ENV.STORAGE_DIR, { recursive: true, force: true });

  return async () => {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.$disconnect();
  };
}
