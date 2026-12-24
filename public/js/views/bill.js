// An organization's bill for the selected event (shelters see their own; clinic sees any).
import { api, download, patch, post } from "../api.js";
import { $, act, esc, field, fmtDateTime, modal, money, orgTag, payBadge, statusBadge, toast } from "../ui.js";
import { currentEvent, isAdmin, isClinic } from "../state.js";
import { noEventCard } from "./shelter.js";

const METHODS = { CASH: "Cash", CHECK: "Check", CARD_PRESENT: "Card (in person)", STRIPE_CHECKOUT: "Online (card)" };

export async function billView(main, { id: orgId }) {
  const ev = currentEvent();
  const clinic = isClinic();
  const org = await api(`/api/organizations/${orgId}`);
  if (!ev) { main.innerHTML = noEventCard(); return; }
  const b = await api(`/api/billing/${orgId}/${ev.id}`);
  const base = `/api/billing/${orgId}/${ev.id}`;
  const estBalance = b.estimatedTotalCents - b.paidCents;
  const isDone = (a) => ["COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"].includes(a.status);
  const waiting = b.animals.filter((a) => isDone(a) && a.pendingCount);
  const workLine = (l) => {
    const text = `${esc(l.description)} ${money(l.amountCents)}`;
    if (l.workStatus === "NOT_DONE") return `<span class="muted"><s>${text}</s> not done</span>`;
    return l.workStatus === "REQUESTED" ? `<span class="muted">${text} · not billed yet</span>` : text;
  };

  main.innerHTML = `
    ${clinic ? `<p><a href="#/orgs">← Organizations</a></p>` : ""}
    <div class="page-head">
      <div><h1>${clinic ? orgTag(org) : "Bill & payment"}</h1><div class="muted">${esc(ev.name)}</div></div>
      <div class="row">
        <button class="btn" data-pdf="quote">Quote PDF</button>
        <button class="btn" data-pdf="invoice">Invoice PDF</button>
        ${clinic ? `<button class="btn" data-batch="rabies-certificates">🖨 All rabies certificates</button>
          <button class="btn" data-batch="surgical-records">🖨 All surgical records</button>` : ""}
      </div>
    </div>

    <div class="stats">
      <div class="stat"><div class="num">${b.animalCount}</div><div class="label">Animals</div></div>
      <div class="stat"><div class="num">${money(b.totalCents)}</div><div class="label">Billed so far${b.pendingCount ? `<br>Estimate ${money(b.estimatedTotalCents)} when all work is done` : ""}</div></div>
      <div class="stat"><div class="num">${money(b.paidCents)}</div><div class="label">Paid</div></div>
      <div class="stat"><div class="num">${money(b.balanceCents)}</div><div class="label">Balance · ${payBadge(b.paymentStatus)}</div></div>
    </div>

    <div class="card">
      ${b.paymentStatus === "PAID" ? `<div class="notice">✓ Paid in full. Thank you!</div>`
        : b.readyToPay ? `<div class="spread"><div><strong>All animals are done.</strong> ${clinic ? "Ready to take payment." : "You can pay the balance now."}</div>
            ${clinic ? `<button class="btn primary big" id="record">Record payment</button>` : `<button class="btn primary big" id="pay">Pay ${money(b.balanceCents)} online</button>`}</div>`
        : b.animalCount === 0 ? `<p class="muted" style="margin:0">No animals registered for this event.</p>`
        : `<div class="spread"><span class="muted">${!b.allAnimalsDone
              ? `Payment opens once every animal has finished surgery (${b.animals.filter(isDone).length} of ${b.animalCount} done)${b.pendingCount ? " and the work is signed off" : ""}.`
              : b.pendingCount ? (clinic ? `${b.pendingCount} item${b.pendingCount === 1 ? "" : "s"} still to sign off. The bill isn't final until each one is marked done or not done.`
                : "The clinic is finalizing your bill. Payment opens as soon as they're done.")
              : "Nothing to pay."}</span>
            ${clinic && estBalance > 0 ? `<button class="btn" id="record">Record payment anyway</button>` : ""}</div>`}
    </div>

    ${clinic && waiting.length ? `<div class="notice warn"><strong>Finished, but not signed off:</strong>
      ${waiting.map((a) => `<a href="#/animal/${a.animalId}">${esc(a.name)} (${a.pendingCount})</a>`).join(", ")}</div>` : ""}

    <div class="card">
      <div class="spread"><h2>Price breakdown</h2>${isAdmin() ? `<button class="btn small" id="group-charge">+ Group discount or charge</button>` : ""}</div>
      ${b.animals.length ? `<div class="table-wrap"><table>
        <tr><th>Animal</th><th class="hide-sm">Status</th><th>Charges</th><th class="num">Subtotal</th></tr>
        ${b.animals.map((a) => `<tr class="click" data-href="#/animal/${a.animalId}">
          <td><span class="voucher">${esc(a.voucher)}</span><br><strong>${esc(a.name)}</strong></td>
          <td class="hide-sm">${statusBadge(a.status)}</td>
          <td class="small">${a.lines.map(workLine).join("<br>") || '<span class="muted">Not priced yet</span>'}</td>
          <td class="num"><strong>${money(a.subtotalCents)}</strong></td></tr>`).join("")}
        ${b.groupLines.map((l) => `<tr><td colspan="2" class="hide-sm"></td><td>${esc(l.description)}</td><td class="num">${money(l.amountCents)}</td></tr>`).join("")}
        <tr><td colspan="3"><strong>Billed so far</strong></td><td class="num"><strong>${money(b.totalCents)}</strong></td></tr>
      </table></div>` : `<p class="muted">Nothing yet.</p>`}
      ${isAdmin() ? `<p class="muted small">To change one animal's price, open the animal.</p>` : ""}
    </div>

    <div class="card"><h2>Payments</h2>
      ${b.payments.length ? `<div class="table-wrap"><table><tr><th>Date</th><th>Method</th><th class="num">Amount</th><th>Status</th></tr>
        ${b.payments.map((p) => `<tr><td>${fmtDateTime(p.createdAt)}</td><td>${METHODS[p.method] ?? p.method}${p.reference ? ` <span class="muted small">#${esc(p.reference)}</span>` : ""}</td>
          <td class="num">${money(p.amountCents)}</td><td>${payBadge(p.status === "CANCELED" || p.status === "REFUNDED" ? "UNPAID" : p.status)} ${p.status === "CANCELED" ? '<span class="muted small">canceled</span>' : p.status === "REFUNDED" ? '<span class="muted small">refunded</span>' : ""}</td></tr>`).join("")}
      </table></div>` : `<p class="muted">No payments yet.</p>`}
    </div>

    ${clinic ? `<div class="card"><div class="spread"><h2>Contact</h2>${isAdmin() ? `<button class="btn small" id="edit-org">Edit</button>` : ""}</div>
      <dl class="kv">
        <dt>Main contact</dt><dd>${esc(org.contactName)} · <a href="tel:${esc(org.contactPhone)}">${esc(org.contactPhone)}</a></dd>
        <dt>Pickup person</dt><dd>${org.pickupName || org.pickupPhone ? `${esc(org.pickupName ?? "")} ${org.pickupPhone ? `· <a href="tel:${esc(org.pickupPhone)}">${esc(org.pickupPhone)}</a>` : ""}` : "Same as main contact"}</dd>
        <dt>Email</dt><dd>${esc(org.contactEmail ?? "—")}</dd>
        <dt>Billing</dt><dd>${org.billingName || org.billingEmail ? esc([org.billingName, org.billingEmail].filter(Boolean).join(" · ")) : "Same as main contact"}</dd>
        <dt>Cornerstone client ID</dt><dd>${esc(org.cornerstoneClientId ?? "—")} <button class="linkbtn small" id="edit-csid">${org.cornerstoneClientId ? "change" : "add"}</button></dd>
        <dt>Address</dt><dd>${esc(org.address ?? "—")}</dd>
        <dt>Logins</dt><dd>${(org.users ?? []).map((u) => esc(u.email ?? u.phone)).join(", ") || "—"}</dd>
      </dl></div>` : ""}`;

  const reload = () => billView(main, { id: orgId });
  main.querySelectorAll("tr[data-href]").forEach((tr) => (tr.onclick = () => (location.hash = tr.dataset.href)));
  main.querySelectorAll("[data-batch]").forEach((btn) => (btn.onclick = () =>
    act(btn, () => download(`/api/exports/${btn.dataset.batch}.pdf?eventId=${ev.id}&organizationId=${orgId}`))));
  $("#edit-csid", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: "Cornerstone client ID",
      body: field("Client ID in Cornerstone", `<input name="cornerstoneClientId" data-empty="null" value="${esc(org.cornerstoneClientId ?? "")}">`, "Printed on this organization's rabies certificates."),
    });
    if (d) act(null, async () => { await patch(`/api/organizations/${orgId}`, { cornerstoneClientId: d.cornerstoneClientId ?? null }); await reload(); }, "Saved");
  });
  main.querySelectorAll("[data-pdf]").forEach((btn) => (btn.onclick = () => act(btn, () => download(`${base}/quote.pdf?kind=${btn.dataset.pdf}`))));

  $("#pay", main)?.addEventListener("click", (e) => act(e.currentTarget, async () => {
    try {
      const r = await post(`${base}/checkout`);
      location.href = r.url;
    } catch (err) {
      if (err.code === "STRIPE_DISABLED") toast("Online payment isn't set up yet. Please pay the clinic at pickup.", "error");
      else throw err;
    }
  }));

  $("#record", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: "Record a payment",
      body: `<div class="stack">${field("How did they pay?", `<select name="method"><option value="CASH">Cash</option><option value="CHECK">Check</option><option value="CARD_PRESENT">Card (in person)</option></select>`)}
        ${field("Amount ($)", `<input name="amountCents" data-type="cents" required inputmode="decimal" value="${(Math.max(b.pendingCount ? estBalance : b.balanceCents, 0) / 100).toFixed(2)}">`,
          b.pendingCount ? "This is the estimate: some work isn't signed off yet." : "")}
        ${field("Check # or receipt # (optional)", `<input name="reference">`)}</div>`,
      submit: "Record payment",
    });
    if (d) act(null, async () => { await post(`${base}/payments`, d); await reload(); }, "Payment recorded");
  });

  $("#group-charge", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: "Group discount or charge",
      body: `<div class="stack">${field("Type", `<select name="kind"><option value="DISCOUNT">Discount</option><option value="ADJUSTMENT">Adjustment (+/−)</option><option value="PROCEDURE">Extra charge</option></select>`)}
        ${field("Description", `<input name="description" required placeholder="e.g. Partner discount">`)}
        ${field("Amount ($)", `<input name="amountCents" data-type="cents" required inputmode="decimal">`, "Discounts are subtracted automatically.")}</div>`,
      submit: "Add",
    });
    if (d) act(null, async () => { await post("/api/charges", { ...d, organizationId: orgId, eventId: ev.id }); await reload(); }, "Added");
  });

  $("#edit-org", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: `Edit ${org.name}`,
      body: `<div class="stack">
        ${field("Name", `<input name="name" required value="${esc(org.name)}">`)}
        ${field("Color on the dashboard", `<input name="color" type="color" value="${esc(org.color)}" style="height:44px;padding:4px">`)}
        <div class="grid grid-2">
          ${field("Main contact", `<input name="contactName" required value="${esc(org.contactName)}">`)}
          ${field("Main contact phone", `<input name="contactPhone" required value="${esc(org.contactPhone)}">`)}
          ${field("Pickup person", `<input name="pickupName" data-empty="null" value="${esc(org.pickupName ?? "")}">`)}
          ${field("Pickup phone", `<input name="pickupPhone" data-empty="null" value="${esc(org.pickupPhone ?? "")}">`)}
          ${field("Billing contact", `<input name="billingName" data-empty="null" value="${esc(org.billingName ?? "")}">`)}
          ${field("Billing email", `<input name="billingEmail" type="email" data-empty="null" value="${esc(org.billingEmail ?? "")}">`)}
        </div>
        ${field("Email", `<input name="contactEmail" type="email" data-empty="null" value="${esc(org.contactEmail ?? "")}">`)}
        ${field("Address", `<input name="address" data-empty="null" value="${esc(org.address ?? "")}">`)}
        <label class="check"><input type="checkbox" name="notifyEachAnimal" ${org.notifyEachAnimal ? "checked" : ""}> Text for each animal as it's ready</label></div>`,
    });
    if (d) act(null, async () => { await patch(`/api/organizations/${orgId}`, d); await reload(); }, "Saved");
  });
}
