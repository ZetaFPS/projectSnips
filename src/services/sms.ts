import twilio from "twilio";
import { config } from "../config.js";

export interface SmsResult {
  status: "SENT" | "FAILED" | "SKIPPED";
  providerId?: string;
  error?: string;
}

let client: ReturnType<typeof twilio> | null = null;
const configured = () =>
  Boolean(config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM_NUMBER);

/** Test hook: lets tests capture outgoing SMS without Twilio. */
export const smsOutbox: { to: string; body: string }[] = [];

export async function sendSms(to: string, body: string): Promise<SmsResult> {
  smsOutbox.push({ to, body });
  if (!configured()) {
    console.log(`[sms:dev] to=${to} :: ${body}`);
    return { status: "SKIPPED", error: "Twilio not configured" };
  }
  try {
    client ??= twilio(config.TWILIO_ACCOUNT_SID, config.TWILIO_AUTH_TOKEN);
    const msg = await client.messages.create({ to, from: config.TWILIO_FROM_NUMBER, body });
    return { status: "SENT", providerId: msg.sid };
  } catch (e) {
    return { status: "FAILED", error: (e as Error).message };
  }
}
