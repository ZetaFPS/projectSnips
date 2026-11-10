// App-wide state: who's logged in and which event is selected.
import { api } from "./api.js";

export const state = {
  me: null, // { id, name, role, organizationId, ... }
  org: null, // shelter users: their organization
  events: [],
  eventId: null,
};

export const isClinic = () => state.me && state.me.role !== "ORG";
export const isAdmin = () => state.me?.role === "ADMIN";
export const currentEvent = () => state.events.find((e) => e.id === state.eventId) ?? null;

export async function loadEvents() {
  state.events = await api("/api/events");
  let saved = null;
  try { saved = localStorage.getItem("snips_event"); } catch { /* ignore */ }
  const valid = (id) => state.events.some((e) => e.id === id);
  if (!valid(state.eventId)) {
    state.eventId = valid(saved)
      ? saved
      : (state.events.find((e) => e.status === "ACTIVE") ?? state.events.find((e) => e.status === "UPCOMING") ?? state.events[0])?.id ?? null;
  }
}

export function setEvent(id) {
  state.eventId = id;
  try { localStorage.setItem("snips_event", id); } catch { /* ignore */ }
}
