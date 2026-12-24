// "Add animals": one card per animal, following the SNIPs Surgery Intake Form.
import { api, post } from "../api.js";
import {
  $, $$, act, ECOLLAR_NOTICE, esc, eventLimits, field, fmtDate, HOSPITAL_DISCLOSURES, intakeChoices, money, orgTag, readChoices, readForm,
  seg, SEX, SPECIES, toast,
} from "../ui.js";
import { currentEvent, isClinic, loadEvents } from "../state.js";
import { noEventCard } from "./shelter.js";

let prices = {}; // price-list code -> cents

function estimate(f) {
  const species = f.elements.species.value;
  const sex = f.elements.sex.value;
  const surgery = sex && sex !== "UNKNOWN" && species !== "OTHER" ? prices[`${species}_${sex === "FEMALE" ? "SPAY" : "NEUTER"}`] : null;
  const { requestedServices } = readChoices(f);
  const extras = requestedServices.reduce((s, c) => s + (prices[c] ?? 0), 0);
  const hasVoucher = f.elements.ctVoucherNumber.value.trim() !== "";
  const credit = hasVoucher && surgery != null ? -(prices[`CT_VOUCHER_${species}_${sex === "FEMALE" ? "SPAY" : "NEUTER"}`] ?? 0) : 0;
  return { surgery: surgery ?? null, extras, credit };
}

const animalCard = (defaults = {}) => {
  const species = defaults.species ?? "CAT";
  return `
  <form class="card animal-form stack" data-animal>
    <div class="spread"><h3><span class="num-tag">Animal</span></h3>
      <button type="button" class="btn small danger" data-remove>Remove</button></div>
    ${field('Name or impound # <span class="req">*</span>', `<input name="name" required maxlength="100" placeholder="e.g. Mittens, or ACS-114">`)}
    <div class="grid grid-2">
      ${field("Species", seg("species", SPECIES, species))}
      ${field("Sex", seg("sex", { FEMALE: "Female", MALE: "Male", UNKNOWN: "Not sure" }, "UNKNOWN"))}
    </div>
    <div class="grid grid-3">
      ${field("Age", `<input name="ageText" maxlength="50" placeholder="e.g. 8 weeks, ~2 years">`)}
      ${field("Weight (lbs)", `<input name="weightLbs" data-type="number" type="number" min="0" max="300" step="0.1" inputmode="decimal" placeholder="e.g. 7.5">`)}
      ${field("Breed", `<input name="breed" maxlength="100" placeholder="e.g. domestic shorthair">`)}
      ${field("Color", `<input name="color" maxlength="100" placeholder="e.g. gray tabby">`)}
      ${field("Microchip # (if it has one)", `<input name="microchip" maxlength="50">`)}
      ${field("CT voucher #", `<input name="ctVoucherNumber" maxlength="50" placeholder="if you have one">`, "Deducted from your invoice.")}
    </div>
    <label class="check" data-feral ${species === "CAT" ? "" : 'style="display:none"'}><input type="checkbox" name="feral"> <span><strong>Feral cat</strong> <span class="muted small">(all ferals are ear tipped at no additional cost)</span></span></label>
    <div class="grid grid-2" data-choices>${intakeChoices(species, [], [], prices)}</div>
    ${field("Notes for the vet", `<textarea name="notes" maxlength="4000" placeholder="Anything we should know: pregnant, health problems, medications, hard to handle…"></textarea>`)}
    <div class="muted small" data-est></div>
  </form>`;
};

export async function addAnimalsView(main) {
  await loadEvents(); // fresh count of spots left
  const ev = currentEvent();
  if (!ev) { main.innerHTML = noEventCard(); return; }
  if (ev.status === "CLOSED") {
    main.innerHTML = `<div class="card empty"><h2>${esc(ev.name)} is closed</h2><p>Registration for this event has ended. Pick another event at the top of the page.</p></div>`;
    return;
  }
  const clinic = isClinic();
  const [rules, orgs] = await Promise.all([api("/api/price-rules").catch(() => []), clinic ? api("/api/organizations") : null]);
  prices = Object.fromEntries(rules.filter((r) => r.active).map((r) => [r.code, r.amountCents]));

  main.innerHTML = `
    <div class="page-head"><div><h1>Add animals</h1>
      <div class="muted">For <strong>${esc(ev.name)}</strong> · ${fmtDate(ev.date)} · one card per animal</div></div></div>
    ${clinic ? `<div class="card">${field('Organization <span class="req">*</span>', `<select id="org"><option value="">Choose the rescue / shelter…</option>
        ${orgs.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join("")}</select>`)}</div>`
      : `<div class="notice">The SNIPs package includes surgery (spay/neuter) and up to 2 vaccines (Lyme not included). Only the name is required, but more detail saves time at check-in. You can make changes until the clinic checks the animal in.</div>`}
    ${eventLimits(ev).length ? `<div class="notice ${eventLimits(ev).some((l) => !l.left) ? "warn" : ""}"><strong>Spots left:</strong>
      ${eventLimits(ev).map((l) => (l.left ? `${l.left} of ${l.max} for ${l.label}s` : `full for ${l.label}s`)).join(" · ")}${clinic ? ". Clinic staff can still go over the limit." : ""}</div>` : ""}
    <div id="cards"></div>
    <button type="button" class="btn big block" id="more">+ Add another animal</button>

    <div class="card stack" style="margin-top:16px" id="ack">
      <h2>Notices${clinic ? ' <span class="muted small">(optional for clinic staff)</span>' : ""}</h2>
      <div><h3>Notice about e-collars</h3><p style="margin:0 0 8px">${esc(ECOLLAR_NOTICE)}</p>
        ${field(`I acknowledge that I have read the Notice about E-Collars. Your initials${clinic ? "" : ' <span class="req">*</span>'}`, `<input name="ecollarInitials" maxlength="10" style="max-width:140px" autocomplete="off">`)}</div>
      <div><h3>Hospital disclosures</h3><ul style="margin:0 0 8px;padding-left:20px">${HOSPITAL_DISCLOSURES.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>
        ${field(`I acknowledge that I have read the Hospital Disclosures. Type your full name to sign${clinic ? "" : ' <span class="req">*</span>'}`, `<input name="disclosuresName" maxlength="100" autocomplete="name">`)}
        <p class="muted small" style="margin:4px 0 0">Applies to every animal on this page. Dated automatically.</p></div>
    </div>

    <div class="total-bar">
      <div><strong id="count"></strong><div class="muted small" id="total"></div></div>
      <button class="btn primary big" id="save">Register animals</button>
    </div>`;

  const cards = $("#cards");
  const refresh = () => {
    const forms = $$("[data-animal]", cards);
    let total = 0, unpriced = 0;
    forms.forEach((f, i) => {
      $(".num-tag", f).textContent = `Animal ${i + 1}`;
      $("[data-remove]", f).classList.toggle("hidden", forms.length === 1);
      const e = estimate(f);
      if (e.surgery == null) unpriced++;
      total += (e.surgery ?? 0) + e.extras - e.credit;
      $("[data-est]", f).textContent = e.surgery == null
        ? `Surgery priced by the clinic once sex is known${e.extras ? ` · services ${money(e.extras)}` : ""}.`
        : `Estimated: ${money(e.surgery + e.extras - e.credit)} (surgery ${money(e.surgery)}${e.extras ? ` + services ${money(e.extras)}` : ""}${e.credit ? ` − CT voucher credit ${money(e.credit)}` : ""}).`;
    });
    $("#count").textContent = `${forms.length} animal${forms.length === 1 ? "" : "s"}`;
    $("#total").textContent = !Object.keys(prices).length ? ""
      : unpriced === forms.length && total === 0 ? "Choose each animal's sex to see an estimated price."
      : `Estimated ${money(total)}${unpriced ? ` (${unpriced} not priced until sex is known)` : ""} · CT voucher credits are subtracted`;
    $("#save").textContent = `Register ${forms.length} animal${forms.length === 1 ? "" : "s"}`;
  };
  const addCard = () => {
    const last = $$("[data-animal]", cards).pop();
    cards.insertAdjacentHTML("beforeend", animalCard({ species: last?.elements.species.value }));
    refresh();
  };
  addCard();

  cards.addEventListener("change", (e) => {
    // Switching species changes which vaccines/services apply.
    if (e.target.name === "species") {
      const f = e.target.closest("[data-animal]");
      const species = e.target.value;
      const keep = readChoices(f);
      $("[data-choices]", f).innerHTML = intakeChoices(species, keep.requestedVaccines, keep.requestedServices, prices);
      $("[data-feral]", f).style.display = species === "CAT" ? "" : "none";
    }
    refresh();
  });
  cards.addEventListener("input", (e) => { if (e.target.name === "ctVoucherNumber") refresh(); });
  cards.addEventListener("submit", (e) => e.preventDefault()); // Enter key shouldn't reload the page
  cards.addEventListener("click", (e) => {
    if (e.target.closest("[data-remove]")) { e.target.closest("[data-animal]").remove(); refresh(); }
  });
  $("#more").onclick = () => {
    addCard();
    const f = $$("[data-animal]", cards).pop();
    f.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => f.elements.name.focus({ preventScroll: true }), 300);
  };

  $("#save").onclick = (e) => {
    const forms = $$("[data-animal]", cards);
    const missing = forms.find((f) => !f.elements.name.value.trim());
    if (missing) {
      missing.scrollIntoView({ behavior: "smooth", block: "center" });
      missing.elements.name.focus({ preventScroll: true });
      toast("Every animal needs a name or impound #.", "error");
      return;
    }
    const organizationId = clinic ? $("#org").value : undefined;
    if (clinic && !organizationId) { toast("Choose the organization first.", "error"); $("#org").focus(); return; }
    const over = !clinic && eventLimits(ev).find((l) => forms.filter((f) => f.elements.species.value === l.label.toUpperCase()).length > l.left);
    if (over) {
      toast(over.left ? `Only ${over.left} ${over.label} spot${over.left === 1 ? " is" : "s are"} left for this event.` : `This event is full for ${over.label}s.`, "error");
      return;
    }
    const ack = { ecollarInitials: $('[name="ecollarInitials"]').value.trim(), disclosuresName: $('[name="disclosuresName"]').value.trim() };
    if (!clinic && (!ack.ecollarInitials || ack.disclosuresName.length < 2)) {
      $("#ack").scrollIntoView({ behavior: "smooth", block: "center" });
      toast("Please initial the e-collar notice and sign the hospital disclosures.", "error");
      return;
    }
    act(e.currentTarget, async () => {
      const animals = forms.map((f) => ({ ...readForm(f), ...readChoices(f) }));
      const created = await post("/api/animals/batch", {
        eventId: ev.id, organizationId, animals,
        acknowledgements: ack.ecollarInitials && ack.disclosuresName ? ack : undefined,
      });
      showDone(main, created, organizationId && orgs.find((o) => o.id === organizationId));
    });
  };
}

function showDone(main, created, org) {
  window.scrollTo?.(0, 0);
  main.innerHTML = `<div class="card" style="max-width:640px">
    <h1>✓ ${created.length} animal${created.length === 1 ? "" : "s"} registered</h1>
    ${org ? `<p>${orgTag(org)}</p>` : `<p class="muted">Each animal has a voucher number. Bring this list on surgery day.</p>`}
    <div class="table-wrap"><table><tr><th>Voucher</th><th>Name</th><th>Sex</th></tr>
      ${created.map((a) => `<tr><td class="voucher">${esc(a.voucher)}</td><td>${esc(a.name)}</td><td>${SEX[a.sex]}</td></tr>`).join("")}
    </table></div>
    <div class="row" style="margin-top:16px">
      <a class="btn primary" href="#/">Done</a>
      <button class="btn" id="again">Add more animals</button>
      <button class="btn" onclick="window.print()">Print this list</button>
    </div></div>`;
  $("#again").onclick = () => addAnimalsView(main);
}
