// Shelter (organization) screens: home and organization info.
import { api, patch } from "../api.js";
import { $, act, esc, field, fmtDate, fmtDateTime, money, payBadge, readForm, SEX, SPECIES, statusBadge } from "../ui.js";
import { currentEvent, state } from "../state.js";

export const noEventCard = () =>
  `<div class="card empty"><h2>No events yet</h2><p>The clinic hasn't scheduled a spay/neuter day yet. Check back soon.</p></div>`;

export const animalLine = (a) => `<a class="list-item" href="#/animal/${a.id}">
  <span class="voucher">${esc(a.voucher)}</span>
  <span class="grow"><strong>${esc(a.name)}</strong><br>
    <span class="muted small">${[SPECIES[a.species], SEX[a.sex], a.ageText, a.weightLbs ? `${a.weightLbs} lbs` : "", a.color].filter(Boolean).map(esc).join(" · ")}</span></span>
  ${statusBadge(a.status)}</a>`;

export async function shelterHome(main) {
  const ev = currentEvent();
  if (!ev) { main.innerHTML = noEventCard(); return; }
  const orgId = state.me.organizationId;
  const [animals, bill, notes] = await Promise.all([
    api(`/api/animals?eventId=${ev.id}`),
    api(`/api/billing/${orgId}/${ev.id}`),
    api(`/api/notifications`),
  ]);
  const ready = animals.filter((a) => a.status === "READY_FOR_PICKUP").length;
  const done = animals.filter((a) => ["COMPLETED", "READY_FOR_PICKUP", "PICKED_UP"].includes(a.status)).length;
  const closed = ev.status === "CLOSED";

  main.innerHTML = `
    <div class="page-head">
      <div><h1>${esc(ev.name)}</h1><div class="muted">${fmtDate(ev.date)}${ev.location ? " · " + esc(ev.location) : ""}</div></div>
      ${closed ? "" : `<a class="btn primary big" href="#/add">+ Add animals</a>`}
    </div>
    ${ready && ready === animals.length ? `<div class="notice">🎉 All your animals are ready for pickup!</div>` : ""}
    <div class="stats">
      <div class="stat"><div class="num">${animals.length}</div><div class="label">Animals registered</div></div>
      <div class="stat"><div class="num">${done}</div><div class="label">Finished surgery</div></div>
      <div class="stat"><div class="num">${ready}</div><div class="label">Ready for pickup</div></div>
      <div class="stat"><div class="num">${money(bill.pendingCount ? bill.estimatedTotalCents - bill.paidCents : bill.balanceCents)}</div>
        <div class="label">${bill.pendingCount ? "Estimate · final once the work is done" : `Balance · ${payBadge(bill.paymentStatus)}`}</div></div>
    </div>
    <div class="card">
      <div class="spread"><h2>Your animals</h2><a href="#/bill">See full price breakdown →</a></div>
      ${animals.length
        ? animals.map(animalLine).join("")
        : `<div class="empty"><p>You haven't registered any animals for this event yet.</p>
           ${closed ? "" : `<a class="btn primary" href="#/add">+ Add your first animal</a>`}</div>`}
      ${animals.some((a) => a.status === "REGISTERED") ? `<p class="muted small">Tap an animal to fix details or upload its rabies certificate. You can make changes until the clinic checks it in.</p>` : ""}
    </div>
    ${notes.length ? `<div class="card"><h2>Messages we've sent you</h2>
      ${notes.slice(0, 5).map((n) => `<div class="small" style="margin-bottom:6px"><span class="muted">${fmtDateTime(n.createdAt)}</span> · ${esc(n.body)}</div>`).join("")}</div>` : ""}`;
}

export async function profileView(main) {
  const org = await api(`/api/organizations/${state.me.organizationId}`);
  main.innerHTML = `
    <div class="page-head"><div><h1>Our info</h1><div class="muted">Who the clinic contacts and who picks up.</div></div></div>
    <form class="card stack" id="f" style="max-width:640px">
      ${field("Organization name", `<input name="name" value="${esc(org.name)}" required>`)}
      <div class="grid grid-2">
        ${field("Main contact name", `<input name="contactName" value="${esc(org.contactName)}" required>`)}
        ${field("Main contact cell phone", `<input name="contactPhone" type="tel" value="${esc(org.contactPhone)}" required>`, "Gets a text when all animals are ready.")}
      </div>
      ${field("Contact email", `<input name="contactEmail" type="email" data-empty="null" value="${esc(org.contactEmail ?? "")}">`)}
      <div class="grid grid-2">
        ${field("Pickup person (if different)", `<input name="pickupName" data-empty="null" value="${esc(org.pickupName ?? "")}">`)}
        ${field("Pickup person's cell", `<input name="pickupPhone" type="tel" data-empty="null" value="${esc(org.pickupPhone ?? "")}">`, "Also gets the pickup text.")}
      </div>
      ${field("Mailing address (no PO boxes)", `<input name="address" data-empty="null" value="${esc(org.address ?? "")}">`, "Printed on rabies certificates.")}
      <h3 style="margin-top:8px">Who is responsible for billing?</h3>
      <div class="grid grid-2">
        ${field("Billing contact name", `<input name="billingName" data-empty="null" value="${esc(org.billingName ?? "")}">`)}
        ${field("Billing email", `<input name="billingEmail" type="email" data-empty="null" value="${esc(org.billingEmail ?? "")}">`)}
      </div>
      <label class="check"><input type="checkbox" name="notifyEachAnimal" ${org.notifyEachAnimal ? "checked" : ""}> Also text us as <em>each</em> animal becomes ready (not just when all are done)</label>
      <div><button class="btn primary big">Save</button></div>
    </form>`;
  $("#f").onsubmit = (e) => {
    e.preventDefault();
    act(e.submitter, () => patch(`/api/organizations/${org.id}`, readForm(e.target)), "Saved");
  };
}
