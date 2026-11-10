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
    if (!el.name || el.disabled) continue;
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
