import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { config } from "../config.js";

/**
 * Private document store. Files live outside any public directory and are only
 * served through authorized API routes. Swap for S3 / Supabase Storage by
 * reimplementing put/get with the same signatures.
 */
const root = () => path.resolve(config.STORAGE_DIR);

export async function putFile(buf: Buffer, ext: string) {
  const key = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}${ext}`;
  const full = path.join(root(), key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, buf, { flag: "wx" });
  return { key, sha256: createHash("sha256").update(buf).digest("hex"), size: buf.length };
}

export async function getFile(key: string): Promise<Buffer> {
  const full = path.resolve(root(), key);
  if (!full.startsWith(root() + path.sep)) throw new Error("bad storage key");
  return readFile(full);
}
