import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().default(3000),
  APP_URL: z.string().default("http://localhost:3000"),
  NODE_ENV: z.string().default("development"),
  STORAGE_DIR: z.string().default("./storage"),
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
  TWILIO_ACCOUNT_SID: z.string().optional().default(""),
  TWILIO_AUTH_TOKEN: z.string().optional().default(""),
  TWILIO_FROM_NUMBER: z.string().optional().default(""),
  CLINIC_NAME: z.string().default("Lebanon Veterinary Hospital"),
  CLINIC_ADDRESS: z.string().default(""),
  CLINIC_PHONE: z.string().default(""),
});

export const config = schema.parse(process.env);
export const isProd = config.NODE_ENV === "production";
