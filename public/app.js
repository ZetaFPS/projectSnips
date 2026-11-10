// Minimal placeholder client. Every action hits the real API.
const $ = (s) => document.querySelector(s);
const main = $("#main");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (c) => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toFixed(2);
const STATUSES = ["REGISTERED", "CHECKED_IN", "IN_PROGRESS", "COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"];

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "x-requested-with": "snips", ...(opts.body && !(opts.body instanceof FormData) ? { "content-type": "application/json" } : {}) },
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) throw new Error(data?.error + (data?.issues ? ": " + data.issues.map((i) => `${i.path} ${i.message}`).join("; ") : ""));
  return data;
}
const run = (fn) => (...a) => fn(...a).catch((e) => alert(e.message));

let me = null, events = [], eventId = null, view = () => {};
const clinic = () => me && me.role !== "ORG";

async function boot() {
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
    if (v === "logout") { await api("/api/auth/logout", { method: "POST" }); location.reload(); }
    ({ dash: dashView, animals: () => animalsView(""), org: orgHome })[v]();
  });
  // Live updates: re-render the current view when anything relevant changes.
  const es = new EventSource("/api/stream");
  let t; es.onmessage = () => { clearTimeout(t); t = setTimeout(() => view(), 300); };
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
  $("#go").onclick = run(async () => { await api("/api/auth/login", { method: "POST", body: { identifier: $("#id").value, password: $("#pw").value } }); location.reload(); });
  $("#reg").onclick = run(async () => {
    await api("/api/auth/register-org", { method: "POST", body: {
      organization: { name: $("#on").value, type: $("#ot").value, contactName: $("#cn").value, contactPhone: $("#cp").value },
      user: { name: $("#cn").value, email: $("#ue").value, password: $("#up").value } } });
    location.reload();
  });
}

const eventPicker = () => `<select id="ev">${events.map((e) => `<option value="${e.id}" ${e.id === eventId ? "selected" : ""}>${esc(e.name)} (${e.date.slice(0, 10)})</option>`).join("")}</select>`;
const bindEventPicker = (rerender) => { $("#ev").onchange = (e) => { eventId = e.target.value; rerender(); }; };

// ─── Admin / staff ──────────────────────────────────────────────────────────
async function dashView() {
  view = dashView;
  const d = await api(`/api/dashboard?eventId=${eventId}`);
  const t = d.totals;
  main.innerHTML = `<div class="row">${eventPicker()}
      <a href="/api/exports/animals.csv?eventId=${eventId}">Export CSV</a> <a href="/api/exports/animals.xlsx?eventId=${eventId}">Export Excel</a></div>
    <p>Orgs: <b>${t.organizations}</b> · Animals: <b>${t.animals}</b> · Registered ${t.registered} · Checked in ${t.checkedIn} · In progress <b>${t.inProgress}</b> ·
       Completed ${t.completed} · Ready for pickup <b>${t.readyForPickup}</b> · Picked up ${t.pickedUp}</p>
    <p>Billed ${money(t.billedCents)} · Revenue ${money(t.revenueCents)} · Outstanding <b>${money(t.outstandingCents)}</b></p>
    <table><tr><th>Organization</th><th>Animals</th><th>Done</th><th>Ready</th><th>Total</th><th>Balance</th><th>Payment</th></tr>
    ${d.organizations.map((o) => `<tr><td><span class="dot" style="background:${o.color}"></span> <a href="#" data-org="${o.id}">${esc(o.name)}</a></td>
      <td>${o.animalCount}</td><td>${o.done}</td><td>${o.readyForPickup}</td><td>${money(o.totalCents)}</td><td>${money(o.balanceCents)}</td><td>${o.paymentStatus}</td></tr>`).join("")}</table>`;
  bindEventPicker(dashView);
  main.querySelectorAll("[data-org]").forEach((a) => (a.onclick = run(async (e) => { e.preventDefault(); await orgView(a.dataset.org); })));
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
       ${v.type === "RABIES" ? `<a target="_blank" href="/api/vaccinations/${v.id}/certificate.pdf">Certificate PDF</a>` : ""}</div>`).join("") || "None"}</section>
    <section><h3>Documents</h3>${a.documents.map((d) => `<div><a href="/api/documents/${d.id}/download">${esc(d.filename)}</a> <span class="muted">${d.kind}</span></div>`).join("") || "None"}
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
    <div class="row"><a href="/api/billing/${orgId}/${eventId}/quote.pdf">Quote PDF</a> <a href="/api/billing/${orgId}/${eventId}/quote.pdf?kind=invoice">Invoice PDF</a>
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
