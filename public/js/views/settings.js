// Settings: events, price list, clinic staff accounts.
import { api, patch, post, put } from "../api.js";
import { $, $$, act, esc, field, fmtDate, isoDay, modal, money, readForm, SEX, SPECIES, toast } from "../ui.js";
import { isAdmin, loadEvents, setEvent, state } from "../state.js";
import { render } from "../main.js";

let tab = "events";

export async function settingsView(main) {
  const admin = isAdmin();
  if (!admin) tab = "events";
  main.innerHTML = `
    <div class="page-head"><div><h1>${admin ? "Settings" : "Events"}</h1></div></div>
    ${admin ? `<div class="tabs">
      <a href="#" data-tab="events" class="${tab === "events" ? "active" : ""}">Events</a>
      <a href="#" data-tab="prices" class="${tab === "prices" ? "active" : ""}">Prices</a>
      <a href="#" data-tab="users" class="${tab === "users" ? "active" : ""}">Staff accounts</a>
      <a href="#" data-tab="rabies" class="${tab === "rabies" ? "active" : ""}">Rabies vaccine</a></div>` : ""}
    <div id="tab"></div>`;
  $$("[data-tab]", main).forEach((a) => (a.onclick = (e) => { e.preventDefault(); tab = a.dataset.tab; settingsView(main); }));
  const el = $("#tab", main);
  if (tab === "events") await eventsTab(el, admin);
  if (tab === "prices") await pricesTab(el);
  if (tab === "users") await usersTab(el);
  if (tab === "rabies") await rabiesTab(el);
}

const eventForm = (e = {}) => `<div class="stack">
  ${field("Name", `<input name="name" required value="${esc(e.name ?? "")}" placeholder="e.g. March Spay/Neuter Day">`)}
  <div class="grid grid-2">
    ${field("Date", `<input name="date" type="date" required value="${isoDay(e.date)}">`)}
    ${field("Status", `<select name="status">${[["UPCOMING", "Upcoming: shelters can register"], ["ACTIVE", "Active: event day"], ["CLOSED", "Closed: no more registrations"]]
      .map(([k, l]) => `<option value="${k}" ${k === (e.status ?? "UPCOMING") ? "selected" : ""}>${l}</option>`).join("")}</select>`)}
  </div>
  <div class="grid grid-2">
    ${field("Most cats you can take", `<input name="maxCats" data-type="number" data-empty="null" type="number" min="0" step="1" value="${e.maxCats ?? ""}" placeholder="No limit">`)}
    ${field("Most dogs you can take", `<input name="maxDogs" data-type="number" data-empty="null" type="number" min="0" step="1" value="${e.maxDogs ?? ""}" placeholder="No limit">`)}
  </div>
  <p class="muted small" style="margin:4px 0 0">Shelters can't register past these numbers. Leave blank for no limit, or enter 0 to take none. Clinic staff can still add extra animals.</p>
  ${field("Location", `<input name="location" data-empty="null" value="${esc(e.location ?? "")}" placeholder="Lebanon Vet Hospital">`)}</div>`;

async function eventsTab(el, admin) {
  await loadEvents();
  el.innerHTML = `<div class="card">
    <div class="spread"><h2>Events</h2>${admin ? `<button class="btn primary" id="new-event">+ New event</button>` : ""}</div>
    ${state.events.length ? `<div class="table-wrap"><table><tr><th>Event</th><th>Date</th><th>Registered</th><th>Status</th><th></th></tr>
      ${state.events.map((e) => `<tr><td><strong>${esc(e.name)}</strong><div class="muted small">${esc(e.location ?? "")}</div></td><td>${fmtDate(e.date)}</td>
        <td class="small">${[["cat", e.catCount, e.maxCats], ["dog", e.dogCount, e.maxDogs]].map(([w, n, max]) =>
          `${n}${max != null ? ` of ${max}` : ""} ${w}s${max != null && n >= max ? ' <span class="badge pay-PENDING">full</span>' : ""}`).join("<br>")}</td>
        <td><span class="badge ${e.status === "ACTIVE" ? "st-READY_FOR_PICKUP" : e.status === "UPCOMING" ? "st-CHECKED_IN" : ""}">${e.status.toLowerCase()}</span></td>
        <td class="num">${admin ? `<button class="btn small" data-edit="${e.id}">Edit</button>` : ""}</td></tr>`).join("")}</table></div>`
      : `<p class="muted">No events yet.</p>`}
    <p class="muted small">Shelters can register animals for upcoming and active events. Use the menu at the top of the page to switch between events.</p></div>`;

  $("#new-event", el)?.addEventListener("click", async () => {
    const d = await modal({ title: "New event", body: eventForm(), submit: "Create event" });
    if (d) act(null, async () => {
      const ev = await post("/api/events", d);
      await loadEvents();
      setEvent(ev.id);
      await render();
    }, "Event created");
  });
  $$("[data-edit]", el).forEach((b) => (b.onclick = async () => {
    const e = state.events.find((x) => x.id === b.dataset.edit);
    const d = await modal({ title: "Edit event", body: eventForm(e) });
    if (d) act(null, async () => { await patch(`/api/events/${e.id}`, d); await render(); }, "Saved");
  }));
}

const isVoucher = (code) => code.startsWith("CT_VOUCHER_");

async function pricesTab(el) {
  const all = await api("/api/price-rules");
  const rules = all.filter((r) => !isVoucher(r.code));
  const ORDER = ["CT_VOUCHER_CAT_SPAY", "CT_VOUCHER_CAT_NEUTER", "CT_VOUCHER_DOG_SPAY", "CT_VOUCHER_DOG_NEUTER"];
  const vouchers = all.filter((r) => isVoucher(r.code)).sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code));
  el.innerHTML = `<div class="card">
    <h2>CT voucher credits</h2>
    <p class="muted small">When a rescue enters a CT voucher #, this credit is subtracted from their bill automatically.
      LVH bills the state for these amounts each month (see <a href="#/vouchers">CT vouchers</a>).
      Changing an amount also updates vouchers already entered for open events, unless an animal's credit was changed by hand.</p>
    <div class="table-wrap"><table><tr><th>Procedure</th><th class="num">Credit</th><th></th></tr>
      ${vouchers.map((r) => `<tr><td><strong>${esc(r.description.replace(/^CT voucher credit \((.*)\)$/, "$1"))}</strong>
          ${r.amountCents === 0 ? ' <span class="badge pay-PENDING">not set</span>' : ""}</td>
        <td class="num">${money(-r.amountCents)}</td>
        <td class="num"><button class="btn small" data-voucher="${esc(r.code)}">Edit</button></td></tr>`).join("")}
    </table></div></div>
    <div class="card">
    <div class="spread"><h2>Price list</h2><button class="btn primary" id="new-rule">+ Add price</button></div>
    <p class="muted small">Spay/neuter prices are added to each animal automatically when it's registered, based on species and sex
      (codes like CAT_SPAY). Changes apply to animals registered afterward. To change an animal that's already registered, open it.
      Anything else marked "in use" here, including vaccines you add, can be added to an animal at drop-off under "Work done".</p>
    <div class="table-wrap"><table><tr><th>Item</th><th class="hide-sm">Code</th><th class="num">Price</th><th></th></tr>
      ${rules.map((r) => `<tr><td><strong>${esc(r.description)}</strong>${r.active ? "" : ' <span class="muted small">(off)</span>'}
          <div class="muted small">${[r.species && SPECIES[r.species], r.sex && SEX[r.sex]].filter(Boolean).join(" · ")}</div></td>
        <td class="hide-sm voucher">${esc(r.code)}</td><td class="num">${money(r.amountCents)}</td>
        <td class="num"><button class="btn small" data-code="${esc(r.code)}">Edit</button></td></tr>`).join("")}
    </table></div></div>`;

  const ruleForm = (r = {}) => `<div class="stack">
    ${r.code ? "" : field("Code", `<input name="code" required pattern="[A-Z0-9_]+" placeholder="e.g. DOG_SPAY_LARGE">`, "Capital letters, numbers and _ only. CAT_SPAY, CAT_NEUTER, DOG_SPAY, DOG_NEUTER are applied automatically.")}
    ${field("Description", `<input name="description" required value="${esc(r.description ?? "")}">`)}
    ${field("Price ($)", `<input name="amountCents" data-type="cents" required inputmode="decimal" value="${r.amountCents != null ? (r.amountCents / 100).toFixed(2) : ""}">`)}
    <label class="check"><input type="checkbox" name="active" ${r.active === false ? "" : "checked"}> In use</label></div>`;
  const save = async (code, d) => {
    const existing = rules.find((r) => r.code === code);
    await put(`/api/price-rules/${code}`, { description: d.description, amountCents: d.amountCents, active: d.active, species: existing?.species ?? null, sex: existing?.sex ?? null });
    await pricesTab(el);
  };
  $("#new-rule", el).onclick = async () => {
    const d = await modal({ title: "Add a price", body: ruleForm(), submit: "Add" });
    if (d) act(null, () => save(d.code.toUpperCase(), d), "Added");
  };
  $$("[data-voucher]", el).forEach((b) => (b.onclick = async () => {
    const r = vouchers.find((x) => x.code === b.dataset.voucher);
    const d = await modal({
      title: r.description,
      body: field("Credit amount ($)", `<input name="credit" data-type="cents" required inputmode="decimal" value="${(-r.amountCents / 100).toFixed(2)}">`,
        "Enter the amount the state reimburses for this procedure. It's subtracted from the rescue's bill."),
    });
    if (d) act(null, async () => {
      const res = await put(`/api/price-rules/${r.code}`, { description: r.description, amountCents: -Math.abs(d.credit), active: true, species: r.species, sex: r.sex });
      await pricesTab(el);
      if (res.vouchersUpdated) toast(`Updated ${res.vouchersUpdated} voucher credit${res.vouchersUpdated === 1 ? "" : "s"} already entered`);
    }, "Saved");
  }));
  $$("[data-code]", el).forEach((b) => (b.onclick = async () => {
    const r = rules.find((x) => x.code === b.dataset.code);
    const d = await modal({ title: `Edit ${r.description}`, body: ruleForm(r) });
    if (d) act(null, () => save(r.code, d), "Saved");
  }));
}

async function usersTab(el) {
  const users = (await api("/api/users")).filter((u) => u.role !== "ORG");
  el.innerHTML = `<div class="card">
    <div class="spread"><h2>Clinic staff accounts</h2><button class="btn primary" id="new-user">+ Add staff</button></div>
    <p class="muted small"><strong>Admins</strong> can do everything, including prices and staff accounts. <strong>Staff</strong> handle event day:
      statuses, medical records, controlled drugs and taking payments. Shelters create their own accounts.</p>
    <div class="table-wrap"><table><tr><th>Name</th><th>Email</th><th>Role</th></tr>
      ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email ?? u.phone ?? "")}</td><td>${u.role === "ADMIN" ? "Admin" : "Staff"}</td></tr>`).join("")}
    </table></div></div>`;
  $("#new-user", el).onclick = async () => {
    const d = await modal({
      title: "Add a clinic account",
      body: `<div class="stack">${field("Name", `<input name="name" required>`)}
        ${field("Email", `<input name="email" type="email" required>`)}
        ${field("Role", `<select name="role"><option value="STAFF">Staff</option><option value="ADMIN">Admin</option></select>`)}
        ${field("Temporary password", `<input name="password" minlength="10" required>`, "At least 10 characters. Share it with them privately.")}</div>`,
      submit: "Create account",
    });
    if (d) act(null, async () => { await post("/api/users", d); await usersTab(el); }, "Account created");
  };
}

async function rabiesTab(el) {
  const d = await api("/api/settings/rabies-defaults");
  const f = (name, label, hint = "", type = "text") =>
    field(label, `<input name="${name}" type="${type}" value="${esc(d[name] ?? "")}">`, hint);
  el.innerHTML = `<form class="card stack" id="rf" style="max-width:720px">
    <h2>Rabies vaccine defaults</h2>
    <p class="muted small" style="margin:0">Filled in automatically on every rabies certificate and when staff tap "Record rabies vaccine",
      so on event day only the tag number changes. Update the lot when you open a new box.</p>
    <div class="grid grid-2">
      ${f("vaccineName", "Vaccine", "e.g. SNIPS Rabies Vaccine")}
      ${f("producer", "Producer", "e.g. ELANCO")}
      ${f("brand", "Brand", "e.g. RABVAC 1")}
      ${f("vaccineKind", "Type", "e.g. Killed Virus")}
      ${f("route", "Manner of administration", "e.g. SQ")}
      ${field("Good for", `<select name="durationYears" data-type="number"><option value="1" ${d.durationYears === 1 ? "selected" : ""}>1 year</option><option value="3" ${d.durationYears === 3 ? "selected" : ""}>3 years</option></select>`)}
      ${f("lotNumber", "Lot number")}
      ${field("Drug expiration date", `<input name="lotExpiration" type="date" data-empty="null" value="${esc(d.lotExpiration ?? "")}">`)}
      ${f("veterinarianName", "Doctor (staff name)", "e.g. Steven R. Zickmann, DVM")}
      ${f("vetLicenseNumber", "License number")}
      ${f("tagPrefix", "Tag number default", "Printed when no tag # has been entered yet, e.g. LVH")}
    </div>
    <div><button class="btn primary">Save</button></div></form>`;
  $("#rf", el).onsubmit = (e) => {
    e.preventDefault();
    const v = readForm(e.target);
    const body = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x ?? (k === "lotExpiration" ? null : "")]));
    act(e.submitter, () => put("/api/settings/rabies-defaults", body), "Saved");
  };
}
