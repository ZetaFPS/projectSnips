// Minimal placeholder client. Every action hits the real API.
const $ = (s) => document.querySelector(s);
const main = $("#main");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (c) => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toFixed(2);
const STATUSES = ["REGISTERED", "CHECKED_IN", "IN_PROGRESS", "COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"];

// API address comes from config.js ("" = same server as these pages).
const API = String(window.SNIPS_API_URL || "").replace(/\/$/, "");

// Session token, sent as a Bearer header so it works when pages and API are on
// different sites. Falls back to memory if browser storage is blocked.
const tokenStore = (() => {
  let mem = null;
  return {
    get: () => { try { return localStorage.getItem("snips_token") ?? mem; } catch { return mem; } },
    set: (t) => { mem = t; try { t ? localStorage.setItem("snips_token", t) : localStorage.removeItem("snips_token"); } catch {} },
  };
})();

async function send(path, opts = {}) {
  if (location.protocol === "file:") throw new Error("Open the app from a web address, not as a file.");
  const token = tokenStore.get();
  const isForm = opts.body instanceof FormData;
  let res;
  try {
    res = await fetch(API + path, {
      ...opts,
      headers: {
        "x-requested-with": "snips",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(opts.body && !isForm ? { "content-type": "application/json" } : {}),
      },
      body: opts.body && !isForm ? JSON.stringify(opts.body) : opts.body,
    });
  } catch {
    throw new Error(API
      ? `Can't reach the Snips server at ${API}. Check that it's running and that its ALLOWED_ORIGINS includes ${location.origin}.`
      : "Can't reach the Snips server. Is it running?");
  }
  if (!res.ok) {
    const data = res.headers.get("content-type")?.includes("json") ? await res.json().catch(() => null) : null;
    if (res.status === 401 && token && path !== "/api/auth/login") tokenStore.set(null); // expired session
    // Always produce a readable message, even if the response isn't our JSON error shape.
    const hint = API ? "" : " If these pages are on a static host (e.g. Weavoa), set SNIPS_API_URL in config.js.";
    const msg = data?.error ?? data?.message ?? `Request failed (${res.status} ${res.statusText || ""}) for ${path}.${hint}`;
    const issues = data?.issues?.map((i) => `${i.path.replace(/^(organization|user)\./, "")}: ${i.message}`).join("\n");
    throw new Error(issues ? `${msg}\n${issues}` : msg);
  }
  return res;
}

async function api(path, opts) {
  const res = await send(path, opts);
  return res.headers.get("content-type")?.includes("json") ? res.json() : null;
}

// Files (PDFs, exports, uploads) need the auth header too, so plain links won't
// work: fetch the file, then hand it to the browser as a download.
async function download(path) {
  const res = await send(path);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? path.split("/").pop();
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
const dl = (path, label) => `<a href="#" data-dl="${esc(path)}">${label}</a>`;
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-dl]");
  if (!a) return;
  e.preventDefault();
  download(a.dataset.dl).catch((err) => alert(err.message));
});

const run = (fn) => (...a) => fn(...a).catch((e) => alert(e.message));

let me = null, events = [], eventId = null, view = () => {};
const clinic = () => me && me.role !== "ORG";

// Live updates over Server-Sent Events, authorized with a single-use ticket.
async function connectLive() {
  try {
    const { ticket } = await api("/api/stream/ticket", { method: "POST" });
    const es = new EventSource(`${API}/api/stream?ticket=${encodeURIComponent(ticket)}`);
    let t;
    es.onmessage = () => { clearTimeout(t); t = setTimeout(() => view(), 300); };
    es.onerror = () => { es.close(); setTimeout(connectLive, 3000); }; // tickets are single-use: get a fresh one
  } catch {
    if (tokenStore.get()) setTimeout(connectLive, 10_000);
  }
}

async function boot() {
  if (new URLSearchParams(location.search).get("paid") === "1") alert("Payment received, thank you! It may take a moment to show as Paid.");
  if (!tokenStore.get()) return loginView();
  try { me = (await api("/api/auth/me")).user; } catch { me = null; }
  if (!me) return loginView();
  events = await api("/api/events");
  eventId = (events.find((e) => e.status === "ACTIVE") ?? events[0])?.id;
  $("#who").textContent = `${me.name} (${me.role})`;
  $("#nav").innerHTML = clinic()
    ? `<a href="#" data-v="dash">Dashboard</a><a href="#" data-v="animals">Animals</a><a href="#" data-v="logout">Log out</a>`
    : `<a href="#" data-v="org">My animals</a><a href="#" data-v="logout">Log out</a>`;
  $("#nav").onclick = run(async (e) => {
    const v = e.target.dataset.v; if (!v) return; e.preventDefault();
    if (v === "logout") {
      await api("/api/auth/logout", { method: "POST" }).catch(() => {});
      tokenStore.set(null); location.reload(); return;
    }
    ({ dash: dashView, animals: () => animalsView(""), org: orgHome })[v]();
  });
  connectLive();
  clinic() ? dashView() : orgHome();
}

function loginView() {
  main.innerHTML = `
    <section><h2>Log in</h2>
      <input id="id" placeholder="Email or phone"> <input id="pw" type="password" placeholder="Password"> <button id="go">Log in</button></section>
    <section><h2>New rescue / shelter</h2>
      <div class="row"><input id="on" placeholder="Organization name"><select id="ot"><option>RESCUE</option><option>ANIMAL_CONTROL</option><option>OTHER</option></select></div>
      <div class="row"><input id="cn" placeholder="Contact name"><input id="cp" placeholder="Contact phone (gets SMS)"></div>
      <div class="row"><input id="ue" placeholder="Your email"><input id="up" type="password" placeholder="Password (10+ chars)"></div>
      <button id="reg">Create account</button></section>`;
  $("#go").onclick = run(async () => {
    const r = await api("/api/auth/login", { method: "POST", body: { identifier: $("#id").value, password: $("#pw").value } });
    tokenStore.set(r.token); location.reload();
  });
  $("#reg").onclick = run(async () => {
    const r = await api("/api/auth/register-org", { method: "POST", body: {
      organization: { name: $("#on").value, type: $("#ot").value, contactName: $("#cn").value, contactPhone: $("#cp").value },
      user: { name: $("#cn").value, email: $("#ue").value.trim() || undefined, password: $("#up").value } } });
    tokenStore.set(r.token); location.reload();
  });
}

const eventPicker = () => `<select id="ev">${events.map((e) => `<option value="${e.id}" ${e.id === eventId ? "selected" : ""}>${esc(e.name)} (${e.date.slice(0, 10)})</option>`).join("")}</select>`;
const bindEventPicker = (rerender) => { $("#ev").onchange = (e) => { eventId = e.target.value; rerender(); }; };

// ─── Admin / staff ──────────────────────────────────────────────────────────
async function dashView() {
  view = dashView;
  if (!eventId) {
    main.innerHTML = "<p>No events yet.</p>";
    if (me.role === "ADMIN") newEventForm();
    return;
  }
  const d = await api(`/api/dashboard?eventId=${eventId}`);
  const t = d.totals;
  main.innerHTML = `<div class="row">${eventPicker()}
      ${dl(`/api/exports/animals.csv?eventId=${eventId}`, "Export CSV")} ${dl(`/api/exports/animals.xlsx?eventId=${eventId}`, "Export Excel")}</div>
    <p>Orgs: <b>${t.organizations}</b> · Animals: <b>${t.animals}</b> · Registered ${t.registered} · Checked in ${t.checkedIn} · In progress <b>${t.inProgress}</b> ·
       Completed ${t.completed} · Ready for pickup <b>${t.readyForPickup}</b> · Picked up ${t.pickedUp}</p>
    <p>Billed ${money(t.billedCents)} · Revenue ${money(t.revenueCents)} · Outstanding <b>${money(t.outstandingCents)}</b></p>
    <table><tr><th>Organization</th><th>Animals</th><th>Done</th><th>Ready</th><th>Total</th><th>Balance</th><th>Payment</th></tr>
    ${d.organizations.map((o) => `<tr><td><span class="dot" style="background:${o.color}"></span> <a href="#" data-org="${o.id}">${esc(o.name)}</a></td>
      <td>${o.animalCount}</td><td>${o.done}</td><td>${o.readyForPickup}</td><td>${money(o.totalCents)}</td><td>${money(o.balanceCents)}</td><td>${o.paymentStatus}</td></tr>`).join("")}</table>`;
  bindEventPicker(dashView);
  main.querySelectorAll("[data-org]").forEach((a) => (a.onclick = run(async (e) => { e.preventDefault(); await orgView(a.dataset.org); })));
  if (me.role === "ADMIN") newEventForm();
}

function newEventForm() {
  main.insertAdjacentHTML("beforeend", `<section><h3>New event</h3>
    <input id="nen" placeholder="Event name"> <input id="ned" type="date"> <input id="nel" placeholder="Location">
    <select id="nes"><option>UPCOMING</option><option>ACTIVE</option></select> <button id="neb">Create event</button></section>`);
  $("#neb").onclick = run(async () => {
    const ev = await api("/api/events", { method: "POST", body: { name: $("#nen").value, date: $("#ned").value, location: $("#nel").value || undefined, status: $("#nes").value } });
    events = await api("/api/events");
    eventId = ev.id;
    dashView();
  });
}

async function animalsView(q) {
  view = () => animalsView(q);
  const list = await api(`/api/animals?eventId=${eventId}${q ? "&q=" + encodeURIComponent(q) : ""}`);
  main.innerHTML = `<div class="row">${eventPicker()}<input id="q" placeholder="Search name or voucher #" value="${esc(q)}"> <button id="s">Search</button></div>
    <table><tr><th>Voucher</th><th>Name</th><th>Org</th><th>Status</th></tr>
    ${list.map((a) => `<tr><td>${a.voucher}</td><td><a href="#" data-a="${a.id}">${esc(a.name)}</a></td>
      <td><span class="dot" style="background:${a.organization.color}"></span> ${esc(a.organization.name)}</td><td class="status">${a.status}</td></tr>`).join("")}</table>`;
  bindEventPicker(() => animalsView(q));
  $("#s").onclick = () => animalsView($("#q").value);
  $("#q").onkeydown = (e) => e.key === "Enter" && animalsView($("#q").value);
  main.querySelectorAll("[data-a]").forEach((a) => (a.onclick = run(async (e) => { e.preventDefault(); await animalView(a.dataset.a); })));
}

async function animalView(id) {
  view = () => animalView(id);
  const a = await api(`/api/animals/${id}`);
  const cs = clinic() ? await api(`/api/animals/${id}/cornerstone`) : null;
  main.innerHTML = `<h2><span class="dot" style="background:${a.organization.color}"></span> ${esc(a.name)} <span class="muted">${a.voucher}</span></h2>
    <p>Status: <span class="status">${a.status}</span> · ${esc(a.organization.name)} · Crate ${esc(a.crate ?? "—")}</p>
    ${clinic() ? `<div class="row">${STATUSES.map((s) => `<button data-st="${s}" ${s === a.status ? "disabled" : ""}>${s.replace(/_/g, " ")}</button>`).join("")}</div>` : ""}
    <section><h3>Charges (${money(a.subtotalCents)})</h3>${a.charges.map((c) => `<div>${esc(c.description)} — ${money(c.amountCents)}</div>`).join("") || "None"}</section>
    <section><h3>Vaccinations</h3>${a.vaccinations.map((v) => `<div>${v.type} ${v.dateAdministered.slice(0, 10)} lot ${esc(v.lotNumber ?? "")}
       ${v.type === "RABIES" ? `${dl(`/api/vaccinations/${v.id}/certificate.pdf`, "Certificate PDF")}` : ""}</div>`).join("") || "None"}</section>
    <section><h3>Documents</h3>${a.documents.map((d) => `<div>${dl(`/api/documents/${d.id}/download`, esc(d.filename))} <span class="muted">${d.kind}</span></div>`).join("") || "None"}
      <div><input type="file" id="file" accept="application/pdf,image/*"> <button id="up">Upload rabies certificate</button></div></section>
    ${cs ? `<section><h3>Cornerstone fields</h3><button id="copyall">Copy whole record</button>
      <table>${cs.fields.map((f, i) => `<tr><td class="muted">${esc(f.label)}</td><td>${esc(f.value)}</td><td><button data-copy="${i}">Copy</button></td></tr>`).join("")}</table></section>` : ""}`;
  main.querySelectorAll("[data-st]").forEach((b) => (b.onclick = run(async () => { await api(`/api/animals/${id}/status`, { method: "POST", body: { status: b.dataset.st } }); animalView(id); })));
  main.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => navigator.clipboard.writeText(cs.fields[b.dataset.copy].value)));
  if (cs) $("#copyall").onclick = () => navigator.clipboard.writeText(cs.text);
  $("#up").onclick = run(async () => {
    const f = $("#file").files[0]; if (!f) return;
    const fd = new FormData(); fd.append("kind", "RABIES_CERT_UPLOAD"); fd.append("file", f);
    await api(`/api/animals/${id}/documents`, { method: "POST", body: fd }); animalView(id);
  });
}

async function orgView(orgId) {
  view = () => orgView(orgId);
  const b = await api(`/api/billing/${orgId}/${eventId}`);
  main.innerHTML = `<h2><span class="dot" style="background:${b.organization.color}"></span> ${esc(b.organization.name)}</h2>
    <p>Total <b>${money(b.totalCents)}</b> · Paid ${money(b.paidCents)} · Balance <b>${money(b.balanceCents)}</b> · ${b.paymentStatus}
      ${b.allAnimalsDone ? "" : '<span class="muted">(animals still processing)</span>'}</p>
    <div class="row">${dl(`/api/billing/${orgId}/${eventId}/quote.pdf`, "Quote PDF")} ${dl(`/api/billing/${orgId}/${eventId}/quote.pdf?kind=invoice`, "Invoice PDF")}
      ${clinic() ? `<button id="cash">Record cash payment of balance</button>` : `<button id="pay" ${b.readyToPay ? "" : "disabled"}>Pay online</button>`}</div>
    <table><tr><th>Voucher</th><th>Name</th><th>Status</th><th>Charges</th><th>Subtotal</th></tr>
    ${b.animals.map((a) => `<tr><td>${a.voucher}</td><td><a href="#" data-a="${a.animalId}">${esc(a.name)}</a></td><td class="status">${a.status}</td>
      <td>${a.lines.map((l) => `${esc(l.description)} ${money(l.amountCents)}`).join("<br>")}</td><td>${money(a.subtotalCents)}</td></tr>`).join("")}
    ${b.groupLines.map((l) => `<tr><td></td><td colspan="3">${esc(l.description)}</td><td>${money(l.amountCents)}</td></tr>`).join("")}</table>
    ${clinic() ? `<section><h3>Add charge / adjustment</h3><select id="ca"><option value="">Whole group</option>${b.animals.map((a) => `<option value="${a.animalId}">${a.voucher} ${esc(a.name)}</option>`).join("")}</select>
      <select id="ck"><option>VACCINE</option><option>PROCEDURE</option><option>MEDICATION</option><option>ADJUSTMENT</option><option>DISCOUNT</option></select>
      <input id="cd" placeholder="Description"> <input id="cm" placeholder="Amount $" size="6"> <button id="cadd">Add</button></section>` : ""}
    <h3>Payments</h3>${b.payments.map((p) => `<div>${p.createdAt.slice(0, 16)} ${p.method} ${money(p.amountCents)} — ${p.status}</div>`).join("") || "None"}`;
  main.querySelectorAll("[data-a]").forEach((a) => (a.onclick = run(async (e) => { e.preventDefault(); await animalView(a.dataset.a); })));
  if ($("#cash")) $("#cash").onclick = run(async () => { await api(`/api/billing/${orgId}/${eventId}/payments`, { method: "POST", body: { method: "CASH" } }); orgView(orgId); });
  if ($("#pay")) $("#pay").onclick = run(async () => { location.href = (await api(`/api/billing/${orgId}/${eventId}/checkout`, { method: "POST" })).url; });
  if ($("#cadd")) $("#cadd").onclick = run(async () => {
    await api("/api/charges", { method: "POST", body: { animalId: $("#ca").value || undefined, organizationId: orgId, eventId, kind: $("#ck").value, description: $("#cd").value, amountCents: Math.round(parseFloat($("#cm").value) * 100) } });
    orgView(orgId);
  });
}

// ─── Shelter ────────────────────────────────────────────────────────────────
async function orgHome() {
  view = orgHome;
  await orgView(me.organizationId);
  const ev = events.find((e) => e.id === eventId);
  main.insertAdjacentHTML("afterbegin", `<div class="row">${eventPicker()}</div>`);
  main.insertAdjacentHTML("beforeend", ev?.status === "CLOSED" ? "" : `<section><h3>Register cats</h3>
    <p class="muted">One per line: name, sex (M/F/U), age, weight lbs, color, breed</p>
    <textarea id="batch" rows="5" cols="60" placeholder="Mittens, F, ~1 yr, 7.5, gray tabby, DSH"></textarea><br><button id="reg">Register</button></section>`);
  bindEventPicker(orgHome);
  if ($("#reg")) $("#reg").onclick = run(async () => {
    const sexes = { M: "MALE", F: "FEMALE", U: "UNKNOWN" };
    const animals = $("#batch").value.split("\n").filter((l) => l.trim()).map((l) => {
      const [name, sex, ageText, w, color, breed] = l.split(",").map((s) => s.trim());
      return { name, sex: sexes[(sex || "U")[0].toUpperCase()] ?? "UNKNOWN", ageText, weightLbs: w ? Number(w) : undefined, color, breed, species: "CAT" };
    });
    await api("/api/animals/batch", { method: "POST", body: { eventId, animals } });
    orgHome();
  });
}

boot();
