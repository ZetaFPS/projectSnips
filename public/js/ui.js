// Small UI helpers shared by all screens.
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const money = (cents) => (cents < 0 ? "−" : "") + "$" + (Math.abs(cents ?? 0) / 100).toFixed(2);
export const toCents = (v) => Math.round(parseFloat(String(v).replace(/[$,\s]/g, "")) * 100);
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }) : "");
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
export const isoDay = (d) => (d ? String(d).slice(0, 10) : "");

export const STATUSES = [
  { key: "REGISTERED", label: "Registered" },
  { key: "CHECKED_IN", label: "Checked in" },
  { key: "IN_PROGRESS", label: "In progress" },
  { key: "COMPLETED", label: "Completed" },
  { key: "READY_FOR_PICKUP", label: "Ready for pickup" },
  { key: "PICKED_UP", label: "Picked up" },
];
export const statusLabel = (k) => STATUSES.find((s) => s.key === k)?.label ?? k;
export const statusBadge = (k, big = false) => `<span class="badge st-${esc(k)}${big ? " big" : ""}">${esc(statusLabel(k))}</span>`;
export const payBadge = (k) => `<span class="badge pay-${esc(k)}">${esc(k[0] + k.slice(1).toLowerCase())}</span>`;
export const orgTag = (o) => `<span class="org-tag"><span class="dot" style="background:${esc(o.color)}"></span>${esc(o.name)}</span>`;

export const SEX = { FEMALE: "Female", MALE: "Male", UNKNOWN: "Unknown" };

// From the SNIPs Surgery Intake Form. Prices come from the clinic's price list.
export const PACKAGE_VACCINES = [
  { key: "RABIES", code: "RABIES_VACCINE", label: "Rabies", species: ["CAT", "DOG"] },
  { key: "FVRCP", code: "FVRCP_VACCINE", label: "Feline distemper (FVRCP)", species: ["CAT"] },
  { key: "DHPP", code: "DHPP_VACCINE", label: "Canine distemper (DHLPP)", species: ["DOG"] },
];
export const MAX_VACCINES = 2;
export const SERVICES = [
  { code: "MICROCHIP_LVH", label: "Implant microchip: LVH provides chip", group: "microchip", species: ["CAT", "DOG"] },
  { code: "MICROCHIP_RESCUE", label: "Implant microchip: rescue provides chip", group: "microchip", species: ["CAT", "DOG"] },
  { code: "TATTOO", label: "Tattoo: single line on abdomen", group: "tattoo", species: ["CAT", "DOG"] },
  { code: "FELV_FIV_LVH", label: "FeLV/FIV test: LVH provides test", group: "felv", species: ["CAT"] },
  { code: "FELV_FIV_RESCUE", label: "FeLV/FIV test: rescue provides test", group: "felv", species: ["CAT"] },
  { code: "HEARTWORM_SNAP", label: "Heartworm SNAP test", group: "heartworm", species: ["DOG"] },
];
export const vaccineLabel = (k) => PACKAGE_VACCINES.find((v) => v.key === k)?.label ?? k;
export const serviceLabel = (c) => SERVICES.find((s) => s.code === c)?.label ?? c;

export const ECOLLAR_NOTICE =
  "To reduce the risk of self-injury and/or damage to the surgical site, SNIPs will provide a hard plastic e-collar that all dogs and domestic cats should wear after surgery, and I understand that this is recommended.";
export const HOSPITAL_DISCLOSURES = [
  "The above pet/animal, to my knowledge, has not been injured or in an accident in the past 30 days.",
  "The nature of these procedures has been explained to me, and I understand the risks associated with anesthesia.",
  "I understand that this is a DNR program, meaning that all reasonable life saving measures are always attempted as the welfare of the animal is at the forefront of the care that we provide but that extensive lifesaving measures (CPR) are not authorized.",
  "I understand that the Lebanon Veterinary Hospital is NOT a 24-hour facility.",
  "I understand that I will be given after-care instructions that will need to be passed on to whomever will care for the pet/animal post-operatively.",
];

/** Vaccine + service checkboxes for one animal (shared by the add form and the edit dialog). */
export function intakeChoices(species, chosenVax = [], chosenSvc = [], prices = {}) {
  const priceTag = (code) => (prices[code] == null ? "" : prices[code] === 0 ? " · included" : ` · ${money(prices[code])}`);
  const vax = PACKAGE_VACCINES.filter((v) => v.species.includes(species));
  const svc = SERVICES.filter((s) => s.species.includes(species));
  return `
    <fieldset class="choices" data-vaccines>
      <legend>Vaccines <span class="muted small">(choose up to ${MAX_VACCINES}, included in the SNIPs package)</span></legend>
      ${vax.length ? vax.map((v) => {
          const on = chosenVax.includes(v.key);
          const full = !on && chosenVax.filter((k) => vax.some((x) => x.key === k)).length >= MAX_VACCINES;
          return `<label class="check"><input type="checkbox" name="vax" value="${v.key}" ${on ? "checked" : ""} ${full ? "disabled" : ""}> ${esc(v.label)}</label>`;
        }).join("")
        : `<span class="muted small">Ask the clinic about vaccines for this species.</span>`}
    </fieldset>
    <fieldset class="choices" data-services>
      <legend>Additional services <span class="muted small">(optional, extra cost)</span></legend>
      ${svc.length ? svc.map((s) => `<label class="check"><input type="checkbox" name="svc" value="${s.code}" data-group="${s.group}" ${chosenSvc.includes(s.code) ? "checked" : ""}> ${esc(s.label)}<span class="muted small">${priceTag(s.code)}</span></label>`).join("")
        : `<span class="muted small">None for this species.</span>`}
    </fieldset>`;
}
/** Keeps intake checkboxes valid: max 2 vaccines; one option per service group. */
document.addEventListener("change", (e) => {
  const box = e.target;
  if (box.name === "vax") {
    const all = $$('input[name="vax"]', box.closest("[data-vaccines]"));
    const on = all.filter((x) => x.checked);
    all.forEach((x) => { x.disabled = !x.checked && on.length >= MAX_VACCINES; });
  }
  if (box.name === "svc" && box.checked) {
    $$(`input[name="svc"][data-group="${box.dataset.group}"]`, box.closest("[data-services]")).forEach((x) => { if (x !== box) x.checked = false; });
  }
});
export const readChoices = (root) => ({
  requestedVaccines: $$('input[name="vax"]:checked', root).map((x) => x.value),
  requestedServices: $$('input[name="svc"]:checked', root).map((x) => x.value),
});
/** What the heartworm SNAP test checks for. */
export const PARASITES = { HEARTWORM: "Heartworm", LYME: "Lyme", EHRLICHIA: "Ehrlichia", ANAPLASMA: "Anaplasma" };
export const heartwormText = (a) =>
  a.heartwormResult === "POSITIVE" ? `Positive: ${a.heartwormPositiveFor.map((p) => PARASITES[p] ?? p).join(", ")}` : a.heartwormResult === "NEGATIVE" ? "Negative" : "";

/** [{ label, count, max, left }] for each species the event limits. */
export const eventLimits = (e) => [["cat", e.catCount, e.maxCats], ["dog", e.dogCount, e.maxDogs]]
  .filter(([, , max]) => max != null)
  .map(([label, count, max]) => ({ label, count, max, left: Math.max(0, max - count) }));

export const SPECIES = { CAT: "Cat", DOG: "Dog", OTHER: "Other" };
export const ALTER = {
  INTACT: "Not yet altered", SPAYED: "Spayed", NEUTERED: "Neutered", ALREADY_ALTERED: "Already altered (arrived fixed)", NOT_PERFORMED: "Not performed (see notes)",
};

export function toast(msg, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), kind === "error" ? 7000 : 3500);
}

/** Run an async action from a button: disables it, shows errors as a toast. */
export async function act(button, fn, okMsg) {
  if (button) button.disabled = true;
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    toast(e.message, "error");
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}

/** Reads a <form> into an object. Empty fields become undefined.
 *  data-type="number" / "boolean" / "cents" convert values. */
export function readForm(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled || el.closest(".choices")) continue; // intake checkboxes: see readChoices()
    if (el.type === "checkbox") { out[el.name] = el.checked; continue; }
    if (el.type === "radio" && !el.checked) continue;
    const v = el.value.trim();
    if (v === "") { out[el.name] = el.dataset.empty === "null" ? null : undefined; continue; }
    const t = el.dataset.type;
    out[el.name] = t === "number" ? Number(v) : t === "cents" ? toCents(v) : v;
  }
  return out;
}

/** Segmented control: <div class="seg" data-name="sex"> buttons with data-value. Keeps a hidden input in sync. */
export function seg(name, options, value) {
  return `<div class="seg" data-seg="${esc(name)}">${Object.entries(options)
    .map(([k, label]) => `<button type="button" data-value="${esc(k)}" class="${k === value ? "on" : ""}">${esc(label)}</button>`)
    .join("")}</div><input type="hidden" name="${esc(name)}" value="${esc(value ?? "")}">`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".seg button");
  if (!b) return;
  const segEl = b.parentElement;
  $$("button", segEl).forEach((x) => x.classList.toggle("on", x === b));
  const input = segEl.nextElementSibling;
  input.value = b.dataset.value;
  input.dispatchEvent(new Event("change", { bubbles: true }));
});

export const field = (label, input, hint = "") =>
  `<label class="field"><span>${label}</span>${input}${hint ? `<small>${hint}</small>` : ""}</label>`;

/** Modal dialog. Returns a promise of the submitted form data, or null if cancelled. */
export function modal({ title, body, submit = "Save", danger = false, onMount }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `<form method="dialog">
      <div class="dlg-body"><h2>${esc(title)}</h2>${body}</div>
      <div class="dlg-actions"><button type="button" class="btn" data-cancel>Cancel</button>
        <button type="submit" class="btn ${danger ? "danger" : "primary"}">${esc(submit)}</button></div></form>`;
    document.body.append(dlg);
    const form = $("form", dlg);
    let result = null;
    $("[data-cancel]", dlg).onclick = () => dlg.close();
    form.onsubmit = (e) => { e.preventDefault(); result = readForm(form); dlg.close(); };
    dlg.addEventListener("close", () => { dlg.remove(); resolve(result); });
    dlg.showModal();
    onMount?.(dlg);
  });
}
export const confirmBox = (title, text, submit = "Yes", danger = true) =>
  modal({ title, body: `<p>${esc(text)}</p>`, submit, danger }).then((r) => r !== null);

export async function copyText(text, what = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} ✓`);
  } catch {
    toast("Couldn't copy. Select the text and copy it manually.", "error");
  }
}
