// Starts a real local PostgreSQL server for development (no Docker/installer needed).
// Data lives in ./.pgdata. Production uses Neon or Supabase via DATABASE_URL.
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import path from "node:path";

const port = Number(process.env.DEV_DB_PORT ?? 5433);
const databaseDir = path.resolve(".pgdata");
const fresh = !existsSync(path.join(databaseDir, "PG_VERSION"));

const pg = new EmbeddedPostgres({
  databaseDir,
  user: "snips",
  password: "snips",
  port,
  persistent: true,
  // Windows defaults to WIN1252; medical records need full UTF-8.
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

if (fresh) await pg.initialise();
await pg.start();
if (fresh) {
  await pg.createDatabase("snips");
  await pg.createDatabase("snips_test");
}
console.log(`Postgres running on localhost:${port} (databases: snips, snips_test). Ctrl+C to stop.`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
