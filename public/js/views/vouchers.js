// CT voucher credits by month: what LVH bills the state for.
import { api, download } from "../api.js";
import { $, $$, act, esc, fmtDate, money, orgTag, statusBadge } from "../ui.js";
import { currentEvent } from "../state.js";

let month = null; // "YYYY-MM", kept while navigating

const monthLabel = (m) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export async function vouchersView(main) {
  month ??= (currentEvent()?.date ?? new Date().toISOString()).slice(0, 7);
  const r = await api(`/api/reports/ct-vouchers?month=${month}`);

  main.innerHTML = `
    <div class="page-head">
      <div><h1>CT vouchers</h1><div class="muted">Credits given to rescues for ${esc(monthLabel(month))}: the amount to bill the state.</div></div>
      <div class="row">
        <input type="month" id="month" value="${esc(month)}" style="width:auto">
        <button class="btn" data-export="csv">Export CSV</button>
        <button class="btn" data-export="xlsx">Export Excel</button>
      </div>
    </div>
    <div class="stats">
      <div class="stat"><div class="num">${r.totalCount}</div><div class="label">Vouchers</div></div>
      <div class="stat"><div class="num">${money(r.totalCreditCents)}</div><div class="label">Total to bill the state</div></div>
      <div class="stat"><div class="num">${r.issueCount}</div><div class="label">Need a look before submitting</div></div>
    </div>
    ${r.issueCount ? `<div class="notice warn">Check the flagged vouchers below before sending the bill to the state.</div>` : ""}

    ${r.organizations.length ? `<div class="card"><h2>By rescue</h2><div class="table-wrap"><table>
      <tr><th>Organization</th><th class="num">Vouchers</th><th class="num">Credit</th></tr>
      ${r.organizations.map((o) => `<tr><td>${orgTag(o.organization)}</td><td class="num">${o.count}</td><td class="num">${money(o.creditCents)}</td></tr>`).join("")}
      <tr><td><strong>Total</strong></td><td class="num"><strong>${r.totalCount}</strong></td><td class="num"><strong>${money(r.totalCreditCents)}</strong></td></tr>
    </table></div></div>` : ""}

    <div class="card"><h2>Vouchers</h2>
      ${r.rows.length ? `<div class="table-wrap"><table>
        <tr><th>Date</th><th>CT voucher #</th><th>Animal</th><th class="hide-sm">Procedure</th><th class="num">Credit</th><th>Check</th></tr>
        ${r.rows.map((x) => `<tr class="click" data-href="#/animal/${x.animalId}">
          <td>${fmtDate(x.eventDate)}</td>
          <td class="voucher">${esc(x.ctVoucherNumber)}</td>
          <td><strong>${esc(x.name)}</strong> <span class="muted small">${esc(x.voucher)}</span><br>${orgTag(x.organization)}</td>
          <td class="hide-sm">${esc(x.procedure)}<br>${statusBadge(x.status)}</td>
          <td class="num">${money(x.creditCents)}</td>
          <td class="small">${x.issues.length ? x.issues.map((i) => `<span class="badge pay-PENDING" style="white-space:normal;margin:2px 0">${esc(i)}</span>`).join("<br>") : '<span class="badge pay-PAID">OK</span>'}</td>
        </tr>`).join("")}
      </table></div>` : `<p class="muted">No CT vouchers for ${esc(monthLabel(month))}.</p>`}
      <p class="muted small" style="margin-bottom:0">Includes every animal with a CT voucher # whose surgery day is in this month (withdrawn registrations are left out).
        Credit amounts per procedure are set under <a href="#/settings">Settings → Prices</a>; to change one animal's credit, open it and edit the line under Cost.</p>
    </div>`;

  $("#month", main).onchange = (e) => { if (e.target.value) { month = e.target.value; vouchersView(main); } };
  $$("[data-export]", main).forEach((b) => (b.onclick = () => act(b, () => download(`/api/reports/ct-vouchers.${b.dataset.export}?month=${month}`))));
  $$("tr[data-href]", main).forEach((tr) => (tr.onclick = () => (location.hash = tr.dataset.href)));
}
