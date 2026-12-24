// Clinic screens: event dashboard, animal search/list, organizations.
import { api, download, post } from "../api.js";
import { $, $$, act, esc, fmtDate, money, orgTag, payBadge, SEX, SPECIES, STATUSES, statusBadge, statusLabel } from "../ui.js";
import { currentEvent, isAdmin } from "../state.js";

const noEvent = () => `<div class="card empty"><h2>No events yet</h2>
  <p>Create the first spay/neuter day to start taking registrations.</p>
  ${isAdmin() ? `<a class="btn primary" href="#/settings">Create an event</a>` : `<p>Ask an admin to create one.</p>`}</div>`;

const NEXT = Object.fromEntries(STATUSES.map((s, i) => [s.key, STATUSES[i + 1]?.key]));

export async function dashboardView(main) {
  const ev = currentEvent();
  if (!ev) { main.innerHTML = noEvent(); return; }
  const [d, ready] = await Promise.all([
    api(`/api/dashboard?eventId=${ev.id}`),
    api(`/api/animals?eventId=${ev.id}&status=READY_FOR_PICKUP`),
  ]);
  const t = d.totals;
  const stat = (n, label, href) => `<a class="stat" style="text-decoration:none;color:inherit" ${href ? `href="${href}"` : ""}><div class="num">${n}</div><div class="label">${label}</div></a>`;

  main.innerHTML = `
    <div class="page-head">
      <div><h1>${esc(ev.name)}</h1><div class="muted">${fmtDate(ev.date)}${ev.location ? " · " + esc(ev.location) : ""} · ${ev.status.toLowerCase()}</div></div>
      <div class="row"><button class="btn" data-export="csv">Export CSV</button><button class="btn" data-export="xlsx">Export Excel</button></div>
    </div>
    <div class="stats">
      ${stat(t.organizations, "Organizations", "#/orgs")}
      ${stat(t.animals, "Animals", "#/animals")}
      ${stat(t.registered, "Not checked in yet", "#/animals?status=REGISTERED")}
      ${stat(t.checkedIn + t.inProgress, "Checked in / in progress", "#/animals?status=IN_PROGRESS")}
      ${stat(t.completed, "Completed", "#/animals?status=COMPLETED")}
      ${stat(t.readyForPickup, "Ready for pickup", "#/animals?status=READY_FOR_PICKUP")}
      ${stat(t.pickedUp, "Picked up", "#/animals?status=PICKED_UP")}
    </div>
    <div class="stats">
      ${stat(money(t.billedCents), "Total billed")}
      ${stat(money(t.revenueCents), "Collected")}
      ${stat(money(t.outstandingCents), "Still owed")}
    </div>

    <div class="card"><h2>Organizations</h2>
      ${d.organizations.length ? `<div class="table-wrap"><table>
        <tr><th>Organization</th><th class="num">Animals</th><th>Progress</th><th class="num hide-sm">Ready</th><th class="num">Balance</th><th>Payment</th></tr>
        ${d.organizations.map((o) => `<tr class="click" data-href="#/org/${o.id}">
          <td>${orgTag(o)}</td><td class="num">${o.animalCount}</td>
          <td style="min-width:110px"><div style="background:#eef0f3;border-radius:99px;height:8px"><div style="width:${o.animalCount ? Math.round((o.done / o.animalCount) * 100) : 0}%;background:${esc(o.color)};height:8px;border-radius:99px"></div></div>
            <span class="muted small">${o.done} of ${o.animalCount} done${o.pendingCount ? ` · ${o.pendingCount} to sign off` : ""}</span></td>
          <td class="num hide-sm">${o.readyForPickup}</td><td class="num">${money(o.balanceCents)}</td><td>${payBadge(o.paymentStatus)}</td></tr>`).join("")}
      </table></div>` : `<p class="muted">No animals registered for this event yet.</p>`}
    </div>

    <div class="card"><h2>Ready for pickup (${ready.length})</h2>
      ${ready.length ? ready.map((a) => `<a class="list-item" href="#/animal/${a.id}"><span class="voucher">${esc(a.voucher)}</span>
          <span class="grow"><strong>${esc(a.name)}</strong> ${a.crate ? `<span class="muted small">· crate ${esc(a.crate)}</span>` : ""}<br>${orgTag(a.organization)}</span>
          <button class="btn small" data-picked="${a.id}">Picked up ✓</button></a>`).join("")
        : `<p class="muted">Nothing waiting.</p>`}
    </div>`;

  $$("tr[data-href]", main).forEach((tr) => (tr.onclick = () => (location.hash = tr.dataset.href)));
  $$("[data-export]", main).forEach((b) => (b.onclick = () => act(b, () => download(`/api/exports/animals.${b.dataset.export}?eventId=${ev.id}`))));
  $$("[data-picked]", main).forEach((b) => (b.onclick = (e) => {
    e.preventDefault();
    act(b, async () => { await post(`/api/animals/${b.dataset.picked}/status`, { status: "PICKED_UP" }); await dashboardView(main); }, "Marked picked up");
  }));
}

// Filters survive live refreshes and coming back to the page.
const filters = { q: "", status: "", org: "" };

export async function animalsListView(main) {
  const ev = currentEvent();
  if (!ev) { main.innerHTML = noEvent(); return; }
  const fromHash = new URLSearchParams(location.hash.split("?")[1] ?? "").get("status");
  if (fromHash !== null) { filters.status = fromHash; history.replaceState(null, "", "#/animals"); }
  const orgs = await api("/api/organizations");

  main.innerHTML = `
    <div class="page-head"><div><h1>Animals</h1><div class="muted">${esc(ev.name)}</div></div>
      <a class="btn primary" href="#/add">+ Add animals</a></div>
    <div class="card">
      <div class="grid grid-2">
        <input id="q" type="search" placeholder="Search name, voucher # or crate…" value="${esc(filters.q)}" autocomplete="off">
        <select id="org"><option value="">All organizations</option>${orgs.map((o) => `<option value="${o.id}" ${o.id === filters.org ? "selected" : ""}>${esc(o.name)}</option>`).join("")}</select>
      </div>
      <div class="tabs" style="margin:12px 0 0;border:0">
        <a href="#" data-st="" class="${!filters.status ? "active" : ""}">All</a>
        ${STATUSES.map((s) => `<a href="#" data-st="${s.key}" class="${filters.status === s.key ? "active" : ""}">${s.label}</a>`).join("")}
      </div>
    </div>
    <div id="results"><p class="muted">Loading…</p></div>`;

  const load = async () => {
    const qs = new URLSearchParams({ eventId: ev.id });
    if (filters.q) qs.set("q", filters.q);
    if (filters.status) qs.set("status", filters.status);
    if (filters.org) qs.set("organizationId", filters.org);
    const list = await api(`/api/animals?${qs}`);
    $("#results", main).innerHTML = list.length
      ? `<p class="muted small">${list.length} animal${list.length === 1 ? "" : "s"}</p>` + list.map((a) => `
        <a class="list-item" href="#/animal/${a.id}" style="border-left:4px solid ${esc(a.organization.color)}">
          <span class="voucher">${esc(a.voucher)}</span>
          <span class="grow"><strong>${esc(a.name)}</strong>${a.crate ? ` <span class="muted small">· crate ${esc(a.crate)}</span>` : ""}<br>
            <span class="muted small">${esc(a.organization.name)} · ${SPECIES[a.species]} · ${SEX[a.sex]}${a.weightLbs ? ` · ${esc(a.weightLbs)} lbs` : ""}</span></span>
          <span style="text-align:right">${statusBadge(a.status)}
            ${NEXT[a.status] ? `<br><button class="btn small" style="margin-top:6px" data-next="${a.id}" data-to="${NEXT[a.status]}">→ ${statusLabel(NEXT[a.status])}</button>` : ""}</span>
        </a>`).join("")
      : `<div class="card empty">No animals match.</div>`;
    $$("[data-next]", main).forEach((b) => (b.onclick = (e) => {
      e.preventDefault();
      act(b, async () => { await post(`/api/animals/${b.dataset.next}/status`, { status: b.dataset.to }); await load(); }, `${statusLabel(b.dataset.to)}`);
    }));
  };

  let timer;
  $("#q", main).oninput = (e) => { filters.q = e.target.value.trim(); clearTimeout(timer); timer = setTimeout(load, 250); };
  $("#org", main).onchange = (e) => { filters.org = e.target.value; load(); };
  $$("[data-st]", main).forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    filters.status = a.dataset.st;
    $$("[data-st]", main).forEach((x) => x.classList.toggle("active", x === a));
    load();
  }));
  await load();
}

export async function orgsView(main) {
  const ev = currentEvent();
  const [orgs, d] = await Promise.all([api("/api/organizations"), ev ? api(`/api/dashboard?eventId=${ev.id}`) : null]);
  const byId = Object.fromEntries((d?.organizations ?? []).map((o) => [o.id, o]));
  main.innerHTML = `
    <div class="page-head"><div><h1>Organizations</h1><div class="muted">${orgs.length} rescues and shelters${ev ? ` · numbers for ${esc(ev.name)}` : ""}</div></div></div>
    <div class="card"><div class="table-wrap"><table>
      <tr><th>Organization</th><th class="hide-sm">Contact</th><th class="num">Animals</th><th class="num">Balance</th><th>Payment</th></tr>
      ${orgs.map((o) => {
        const s = byId[o.id];
        return `<tr class="click" data-href="#/org/${o.id}"><td>${orgTag(o)}</td>
          <td class="hide-sm">${esc(o.contactName)}<br><span class="muted small">${esc(o.contactPhone)}</span></td>
          <td class="num">${s?.animalCount ?? 0}</td><td class="num">${s ? money(s.balanceCents) : "—"}</td><td>${s ? payBadge(s.paymentStatus) : ""}</td></tr>`;
      }).join("")}
    </table></div></div>`;
  $$("tr[data-href]", main).forEach((tr) => (tr.onclick = () => (location.hash = tr.dataset.href)));
}

