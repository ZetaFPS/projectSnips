import Stripe from "stripe";
import { config } from "../config.js";

let stripe: Stripe | null = null;

export function getStripe(): Stripe | null {
  if (!config.STRIPE_SECRET_KEY) return null;
  stripe ??= new Stripe(config.STRIPE_SECRET_KEY);
  return stripe;
}

/** Verifies the Stripe-Signature header against the raw request body. Throws if invalid. */
export function verifyWebhook(rawBody: Buffer, signature: string | undefined): Stripe.Event {
  if (!config.STRIPE_WEBHOOK_SECRET) throw new Error("STRIPE_WEBHOOK_SECRET not set");
  if (!signature) throw new Error("Missing Stripe-Signature header");
  // constructEvent only needs the secret, not a live API key.
  return Stripe.webhooks.constructEvent(rawBody, signature, config.STRIPE_WEBHOOK_SECRET);
}
