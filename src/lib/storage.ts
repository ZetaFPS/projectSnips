import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { config } from "../config.js";

/**
 * Private document store. Files are never public; they're served only through
 * authorized API routes.
 *  - local: files under STORAGE_DIR (dev, or a host with a persistent disk)
 *  - s3:    any S3-compatible bucket (Supabase Storage, Cloudflare R2, AWS S3).
 *           Use this on hosts whose disk is wiped on redeploy (e.g. Render).
 */
const MIME: Record<string, string> = {
  ".pdf": "application/pdf", ".jpg": "image/jpeg", ".png": "image/png", ".heic": "image/heic", ".webp": "image/webp",
};

let s3: S3Client | null = null;
const s3Client = () =>
  (s3 ??= new S3Client({
    region: config.S3_REGION,
    endpoint: config.S3_ENDPOINT || undefined,
    forcePathStyle: Boolean(config.S3_ENDPOINT), // Supabase/R2/MinIO style endpoints
    credentials: { accessKeyId: config.S3_ACCESS_KEY_ID!, secretAccessKey: config.S3_SECRET_ACCESS_KEY! },
  }));

const root = () => path.resolve(config.STORAGE_DIR);

export async function putFile(buf: Buffer, ext: string) {
  const key = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}${ext}`;
  const sha256 = createHash("sha256").update(buf).digest("hex");
  if (config.STORAGE_DRIVER === "s3") {
    await s3Client().send(
      new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: buf, ContentType: MIME[ext] ?? "application/octet-stream" }),
    );
  } else {
    const full = path.join(root(), key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, buf, { flag: "wx" });
  }
  return { key, sha256, size: buf.length };
}

export async function getFile(key: string): Promise<Buffer> {
  if (config.STORAGE_DRIVER === "s3") {
    const res = await s3Client().send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }
  const full = path.resolve(root(), key);
  if (!full.startsWith(root() + path.sep)) throw new Error("bad storage key");
  return readFile(full);
}
