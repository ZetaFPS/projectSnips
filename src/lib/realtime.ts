import { EventEmitter } from "node:events";

/**
 * In-process pub/sub for live updates, delivered to browsers over Server-Sent Events.
 * Each message is tagged with an organizationId so ORG users only receive their own.
 * (Single server instance. If you scale to several, swap this for Postgres
 * LISTEN/NOTIFY or Supabase Realtime — the publish() call sites stay the same.)
 */
export interface LiveMessage {
  type: string; // animal.updated, animal.created, charge.changed, payment.updated, org.updated
  organizationId: string | null;
  eventId?: string | null;
  id?: string;
  data?: unknown;
}

const bus = new EventEmitter();
bus.setMaxListeners(0);

export function publish(msg: LiveMessage) {
  bus.emit("msg", msg);
}

export function subscribe(fn: (msg: LiveMessage) => void) {
  bus.on("msg", fn);
  return () => bus.off("msg", fn);
}
