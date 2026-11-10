import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().default(3000),
  APP_URL: z.string().default("http://localhost:3000"),
  NODE_ENV: z.string().default("development"),
  // Where the web pages live, only if hosted apart from this server (Stripe returns payers here).
  // Defaults to APP_URL when pages are served by this server.
  FRONTEND_URL: z.string().optional(),
  // Comma-separated origins allowed to call the API from a different site (not needed when this server serves the pages)
  ALLOWED_ORIGINS: z
    .string()
    .default("")
    .transform((s) => s.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean)),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_DIR: z.string().default("./storage"),
  // S3-compatible bucket (Supabase Storage, Cloudflare R2, AWS S3) when STORAGE_DRIVER=s3
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
  TWILIO_ACCOUNT_SID: z.string().optional().default(""),
  TWILIO_AUTH_TOKEN: z.string().optional().default(""),
  TWILIO_FROM_NUMBER: z.string().optional().default(""),
  // Printed on certificates, surgical records and quotes. Blank values fall back to these.
  CLINIC_NAME: z.string().optional().transform((v) => v?.trim() || "Lebanon Veterinary Hospital, LLC"),
  CLINIC_ADDRESS: z.string().optional().transform((v) => v?.trim() || "920 Trumbull Highway, Lebanon, CT 06249"),
  CLINIC_PHONE: z.string().optional().transform((v) => v?.trim() || "(860) 642-7936"),
});

const parsed = schema.parse(process.env);
export const config = { ...parsed, FRONTEND_URL: (parsed.FRONTEND_URL || parsed.APP_URL).replace(/\/$/, "") };
export const isProd = config.NODE_ENV === "production";

if (config.STORAGE_DRIVER === "s3" && !(config.S3_BUCKET && config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY)) {
  throw new Error("STORAGE_DRIVER=s3 requires S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY");
}
