// "Add animals": one simple card per animal, register them all at once.
import { api, post } from "../api.js";
import { $, $$, act, esc, field, fmtDate, money, orgTag, readForm, seg, SEX, SPECIES, toast } from "../ui.js";
import { currentEvent, isClinic } from "../state.js";
import { noEventCard } from "./shelter.js";

let priceRules = [];

function estimate(species, sex) {
  if (!species || !sex || sex === "UNKNOWN") return null;
  const code = `${species}_${sex === "FEMALE" ? "SPAY" : "NEUTER"}`;
  return priceRules.find((r) => r.code === code && r.active)?.amountCents ?? null;
}

const animalCard = (n, defaults = {}) => `
  <form class="card animal-form stack" data-animal>
    <div class="spread"><h3><span class="num-tag">Animal ${n}</span></h3>
      <button type="button" class="btn small danger" data-remove>Remove</button></div>
    ${field('Name or ID <span class="req">*</span>', `<input name="name" required maxlength="100" placeholder="e.g. Mittens, or a tag like ACS-114">`)}
    <div class="grid grid-2">
      ${field("Species", seg("species", SPECIES, defaults.species ?? "CAT"))}
      ${field("Sex", seg("sex", { FEMALE: "Female", MALE: "Male", UNKNOWN: "Not sure" }, "UNKNOWN"))}
    </div>
    <div class="grid grid-3">
      ${field("Age", `<input name="ageText" maxlength="50" placeholder="e.g. 8 weeks, ~2 years">`)}
      ${field("Weight (lbs)", `<input name="weightLbs" data-type="number" type="number" min="0" max="300" step="0.1" inputmode="decimal" placeholder="e.g. 7.5">`)}
      ${field("Color / markings", `<input name="color" maxlength="100" placeholder="e.g. gray tabby">`)}
    </div>
    <div class="grid grid-2">
      ${field("Breed", `<input name="breed" maxlength="100" placeholder="e.g. domestic shorthair">`)}
      ${field("Microchip #", `<input name="microchip" maxlength="50" placeholder="if it has one">`)}
    </div>
    ${field("Notes for the vet", `<textarea name="notes" maxlength="4000" placeholder="Anything we should know: pregnant, health problems, medications, feral / hard to handle…"></textarea>`)}
    <div class="muted small" data-est></div>
  </form>`;

export async function addAnimalsView(main) {
  const ev = currentEvent();
  if (!ev) { main.innerHTML = noEventCard(); return; }
  if (ev.status === "CLOSED") {
    main.innerHTML = `<div class="card empty"><h2>${esc(ev.name)} is closed</h2><p>Registration for this event has ended. Pick another event at the top of the page.</p></div>`;
    return;
  }
  const [rules, orgs] = await Promise.all([api("/api/price-rules").catch(() => []), isClinic() ? api("/api/organizations") : null]);
  priceRules = rules;

  main.innerHTML = `
    <div class="page-head"><div><h1>Add animals</h1>
      <div class="muted">For <strong>${esc(ev.name)}</strong> · ${fmtDate(ev.date)}</div></div></div>
    ${isClinic() ? `<div class="card">${field('Organization <span class="req">*</span>', `<select id="org"><option value="">Choose the rescue / shelter…</option>
        ${orgs.map((o) => `<option value="${o.id}">${esc(o.name)}</option>`).join("")}</select>`)}</div>`
      : `<div class="notice">Fill in one card per animal. Only the name is required, but more detail saves time at check-in. You can fix things later until the animal is checked in.</div>`}
    <div id="cards"></div>
    <button type="button" class="btn big block" id="more">+ Add another animal</button>
    <div class="total-bar">
      <div><strong id="count"></strong><div class="muted small" id="total"></div></div>
      <button class="btn primary big" id="save">Register animals</button>
    </div>`;

  const cards = $("#cards");
  const refresh = () => {
    const forms = $$("[data-animal]", cards);
    let total = 0, unknown = 0;
    forms.forEach((f, i) => {
      $(".num-tag", f).textContent = `Animal ${i + 1}`;
      $("[data-remove]", f).classList.toggle("hidden", forms.length === 1);
      const est = estimate(f.elements.species.value, f.elements.sex.value);
      if (est == null) unknown++; else total += est;
      $("[data-est]", f).textContent = est == null ? "Price set by the clinic once sex is known." : `Estimated surgery price: ${money(est)}`;
    });
    $("#count").textContent = `${forms.length} animal${forms.length === 1 ? "" : "s"}`;
    const priced = forms.length - unknown;
    $("#total").textContent = !priceRules.length ? ""
      : priced === 0 ? "Choose each animal's sex to see an estimated price."
      : `Estimated ${money(total)}${unknown ? ` (${unknown} not priced until sex is known)` : ""} · vaccines and extras added by the clinic`;
    $("#save").textContent = `Register ${forms.length} animal${forms.length === 1 ? "" : "s"}`;
  };
  const addCard = () => {
    const last = $$("[data-animal]", cards).pop();
    cards.insertAdjacentHTML("beforeend", animalCard(0, { species: last?.elements.species.value }));
    refresh();
  };
  addCard();

  cards.addEventListener("change", refresh);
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
      toast("Every animal needs a name or ID.", "error");
      return;
    }
    const organizationId = isClinic() ? $("#org").value : undefined;
    if (isClinic() && !organizationId) { toast("Choose the organization first.", "error"); $("#org").focus(); return; }
    act(e.currentTarget, async () => {
      const animals = forms.map((f) => readForm(f));
      const created = await post("/api/animals/batch", { eventId: ev.id, organizationId, animals });
      showDone(main, created, organizationId && orgs.find((o) => o.id === organizationId));
    });
  };
}

function showDone(main, created, org) {
  window.scrollTo?.(0, 0);
  main.innerHTML = `<div class="card" style="max-width:640px">
    <h1>✓ ${created.length} animal${created.length === 1 ? "" : "s"} registered</h1>
    ${org ? `<p>${orgTag(org)}</p>` : `<p class="muted">Each animal has a voucher number. Bring the list on event day.</p>`}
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

