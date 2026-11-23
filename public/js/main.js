// App shell: login state, header/nav, hash routing, live refresh.
import { api, connectLive, post, tokenStore } from "./api.js";
import { $, esc, fmtDate, toast } from "./ui.js";
import { isAdmin, isClinic, loadEvents, setEvent, state } from "./state.js";
import { loginView, signupView } from "./views/auth.js";
import { homeView } from "./views/home.js";
import { shelterHome, profileView } from "./views/shelter.js";
import { addAnimalsView } from "./views/add-animals.js";
import { animalView } from "./views/animal.js";
import { billView } from "./views/bill.js";
import { dashboardView, animalsListView, orgsView } from "./views/clinic.js";
import { settingsView } from "./views/settings.js";
import { drugsView } from "./views/drugs.js";
import { vouchersView } from "./views/vouchers.js";

const main = $("#main");

// path pattern -> { view, live: re-render on live updates?, clinic: clinic-only? }
const ROUTES = [
  ["/login", { view: loginView, public: true }],
  ["/signup", { view: signupView, public: true }],
  // Signed-out visitors get the public homepage at "/"; signed-in users get their dashboard.
  ["/", { view: (m) => (isClinic() ? dashboardView(m) : shelterHome(m)), guestView: homeView, live: true }],
  ["/add", { view: addAnimalsView }],
  ["/animals", { view: animalsListView, live: true, clinic: true }],
  ["/animal/:id", { view: animalView, live: true }],
  ["/orgs", { view: orgsView, live: true, clinic: true }],
  ["/org/:id", { view: billView, live: true }],
  ["/bill", { view: (m) => billView(m, { id: state.me.organizationId }), live: true }],
  ["/profile", { view: profileView }],
  ["/drugs", { view: drugsView, clinic: true }],
  ["/settings", { view: settingsView, clinic: true }],
  ["/vouchers", { view: vouchersView, admin: true, live: true }],
];

function match(path) {
  for (const [pattern, route] of ROUTES) {
    const names = [];
    const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, n) => (names.push(n), "([^/]+)")) + "$");
    const m = re.exec(path);
    if (m) return { route, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

const currentPath = () => (location.hash.slice(1) || "/").split("?")[0];

function renderHeader() {
  const bar = $("#topbar");
  bar.classList.remove("hidden");
  const signedIn = !!state.me;
  $("#topbar-user").classList.toggle("hidden", !signedIn);
  $("#topbar-public").classList.toggle("hidden", signedIn);
  $("#topbar-nav").classList.toggle("hidden", !signedIn);
  if (!signedIn) return;
  $("#user-chip").textContent = state.me.name ?? "";
  const links = isClinic()
    ? [["/", "Dashboard"], ["/animals", "Animals"], ["/orgs", "Organizations"], ["/add", "Add animals"], ["/drugs", "Controlled drugs"], ...(isAdmin() ? [["/vouchers", "CT vouchers"]] : []), ["/settings", isAdmin() ? "Settings" : "Events"]]
    : [["/", "My animals"], ["/add", "Add animals"], ["/bill", "Bill & payment"], ["/profile", "Our info"]];
  const path = currentPath();
  $("#nav").innerHTML = links
    .map(([href, label]) => `<a href="#${href}" class="${path === href ? "active" : ""}">${label}</a>`)
    .join("");
  const sel = $("#event-select");
  sel.innerHTML = state.events.length
    ? state.events.map((e) => `<option value="${e.id}" ${e.id === state.eventId ? "selected" : ""}>${esc(e.name)} · ${fmtDate(e.date)}${e.status === "CLOSED" ? " (closed)" : ""}</option>`).join("")
    : `<option>No events yet</option>`;
  sel.disabled = !state.events.length;
}

let renderSeq = 0;
export async function render() {
  const seq = ++renderSeq;
  const path = currentPath();
  const found = match(path);
  if (!found) { location.hash = "#/"; return; }
  const guest = !state.me && found.route.guestView;
  if (!found.route.public && !state.me && !guest) { location.hash = "#/login"; return; }
  if (found.route.public && state.me) { location.hash = "#/"; return; }
  if (found.route.clinic && !isClinic()) { location.hash = "#/"; return; }
  if (found.route.admin && !isAdmin()) { location.hash = "#/"; return; }
  renderHeader();
  document.body.classList.toggle("is-home", !!guest);
  try {
    await (guest ? found.route.guestView : found.route.view)(main, found.params);
  } catch (e) {
    if (seq !== renderSeq) return;
    main.innerHTML = `<div class="card"><h2>Couldn't load this page</h2><p class="muted">${esc(e.message)}</p>
      <a class="btn" href="#/">Go home</a></div>`;
  }
  if (seq === renderSeq) window.scrollTo?.(0, window.__keepScroll ?? 0);
  window.__keepScroll = 0;
}

// Live refresh: re-render data screens when something changes, unless the user
// is typing or a dialog is open.
let liveTimer;
function onLive() {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    const found = match(currentPath());
    if (!found?.route.live) return;
    if (document.querySelector("dialog[open]")) return;
    const a = document.activeElement;
    if (a && ["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName) && a.id !== "event-select") return;
    window.__keepScroll = window.scrollY;
    render();
  }, 400);
}

let stopLive = null;
/** (Re)loads the signed-in user. `goTo` (e.g. "#/add") is where to land afterward. */
export async function boot(goTo) {
  stopLive?.();
  state.me = null;
  if (tokenStore.get()) {
    try {
      const r = await api("/api/auth/me");
      state.me = r.user;
      state.org = r.organization;
      await loadEvents();
      stopLive = connectLive(onLive);
    } catch {
      state.me = null;
    }
  }
  const params = new URLSearchParams(location.search);
  if (params.get("paid") === "1") toast("Thank you, payment received. It may take a moment to show as Paid.");
  if (params.has("paid") || goTo) history.replaceState(null, "", location.pathname + (goTo ?? location.hash));
  render();
}

export async function logout() {
  await post("/api/auth/logout").catch(() => {});
  tokenStore.set(null);
  try { localStorage.removeItem("snips_event"); } catch { /* ignore */ }
  location.hash = "#/";
  boot();
}

$("#logout").onclick = logout;
$("#event-select").onchange = (e) => { setEvent(e.target.value); render(); };
window.addEventListener("hashchange", render);
boot();
