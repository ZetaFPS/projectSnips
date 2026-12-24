// One animal: status, details, vaccines, documents, charges, notes, drugs, Cornerstone.
import { api, del, download, patch, post, send } from "../api.js";
import {
  $, $$, act, ALTER, confirmBox, copyText, esc, field, fmtDate, fmtDateTime, heartwormText, intakeChoices, isoDay, modal, money, orgTag, PARASITES,
  readChoices, readForm, seg, serviceLabel, SEX, SPECIES, STATUSES, statusBadge, statusLabel, toast, vaccineLabel,
} from "../ui.js";
import { isAdmin, isClinic } from "../state.js";

const VACCINES = { RABIES: "Rabies", FVRCP: "FVRCP", FELV: "FeLV", DHPP: "DHPP", BORDETELLA: "Bordetella", OTHER: "Other" };
const DOC_KINDS = { RABIES_CERT_UPLOAD: "Rabies certificate", VACCINE_RECORD: "Other vaccine record", OTHER: "Other document", RABIES_CERT_GENERATED: "Rabies certificate (made here)" };
const CHARGE_KINDS = { VACCINE: "Vaccine", PROCEDURE: "Procedure", MEDICATION: "Medication", ADJUSTMENT: "Adjustment (+/−)", DISCOUNT: "Discount" };

const num = (v) => (v === null || v === undefined ? "" : esc(v));
const surgicalForm = (r, saved, id) => `
  <form id="surgical" class="stack" data-animal="${esc(id)}">
    <p class="muted small" style="margin:0">${saved ? `Last saved ${fmtDateTime(r.updatedAt)}.` : "Not saved yet. Pre-filled from registration; change anything that's different."}</p>
    <div class="grid grid-3">
      ${field("Surgery date", `<input name="surgeryDate" type="date" data-empty="null" value="${isoDay(r.surgeryDate)}">`)}
      ${field("SX", seg("procedure", { SPAY: "Spay", NEUTER: "Neuter", NONE: "Not done" }, r.procedure ?? ""))}
      ${field("Updated weight (lbs)", `<input name="updatedWeightLbs" data-type="number" data-empty="null" type="number" step="0.01" min="0" value="${num(r.updatedWeightLbs)}">`)}
    </div>
    <div class="grid grid-3">
      ${field("TTDex (mL IM)", `<input name="ttdexMl" data-type="number" data-empty="null" type="number" step="0.001" min="0" value="${num(r.ttdexMl)}">`)}
      ${field("Atipamezole HCl 5 mg/mL (mL IM)", `<input name="atipamezoleMl" data-type="number" data-empty="null" type="number" step="0.001" min="0" value="${num(r.atipamezoleMl)}">`)}
      ${field("NSAID (mL SQ)", `<input name="nsaidMl" data-type="number" data-empty="null" type="number" step="0.001" min="0" value="${num(r.nsaidMl)}">`)}
    </div>
    ${field("Notes: anesthesia", `<textarea name="anesthesiaNotes" data-empty="null" rows="2">${esc(r.anesthesiaNotes ?? "")}</textarea>`)}
    ${field("Notes: procedure", `<textarea name="procedureNotes" data-empty="null" rows="2">${esc(r.procedureNotes ?? "")}</textarea>`)}
    ${field("Other post-op", `<input name="otherPostOp" data-empty="null" value="${esc(r.otherPostOp ?? "")}">`)}
    ${field("Vaccines given", `<input name="vaccinesGiven" data-empty="null" value="${esc(r.vaccinesGiven ?? "")}">`, 'What prints on this record. To add and bill another vaccine, test or tattoo, use "Work done" above.')}
    <div class="row">
      <label class="check"><input type="checkbox" name="tattoo" ${r.tattoo ? "checked" : ""}> Tattoo</label>
      <label class="check"><input type="checkbox" name="earTip" ${r.earTip ? "checked" : ""}> Ear tip</label>
    </div>
    <div class="grid grid-2">
      ${field("FeLV/FIV test result", `<input name="felvFivTest" data-empty="null" value="${esc(r.felvFivTest ?? "")}" placeholder="e.g. Negative/Negative">`)}
      ${field("Microchip #", `<input name="microchipNumber" data-empty="null" value="${esc(r.microchipNumber ?? "")}">`)}
    </div>
    ${field("Other notes", `<textarea name="otherNotes" data-empty="null" rows="2">${esc(r.otherNotes ?? "")}</textarea>`)}
    ${field("Recovery", `<textarea name="recoveryNotes" data-empty="null" rows="2">${esc(r.recoveryNotes ?? "")}</textarea>`)}
    <div class="grid grid-2">
      ${field("Technician", `<input name="technicianName" data-empty="null" value="${esc(r.technicianName ?? "")}">`)}
      ${field("Doctor", `<input name="veterinarianName" data-empty="null" value="${esc(r.veterinarianName ?? "")}" placeholder="e.g. Steven R. Zickmann, DVM">`)}
    </div>
    <div class="row"><button class="btn primary">Save surgical record</button>
      <button type="button" class="btn" data-print-surgical>Download PDF</button></div>
  </form>`;

/** Work the clinic does on one animal. Signing a line off is what puts it on the bill. */
const workCard = (a, work, extras) => {
  const pending = work.filter((c) => c.workStatus === "REQUESTED").length;
  return `<div class="card">
    <div class="spread"><h2>Work done</h2>${pending > 1 ? `<button class="btn small primary" id="work-all">Mark all done</button>` : ""}</div>
    <p class="muted small" style="margin-top:0">Mark each item once it's done. That signs it off under your name and adds it to the bill.</p>
    ${work.map((c) => {
      const hw = c.priceRuleCode === "HEARTWORM_SNAP";
      return `<div class="work-row ${c.workStatus}">
        <div class="grow"><strong>${esc(c.description)}</strong> <span class="muted small">${money(c.amountCents)}</span>
          ${hw && a.heartwormResult ? `<div class="small"><strong>Result: ${esc(heartwormText(a))}</strong></div>` : ""}
          <div class="muted small">${c.workStatus === "REQUESTED" ? "Requested, not billed yet"
            : `${c.workStatus === "DONE" ? "✓ Done" : "Not done, not billed"}${c.workByName ? ` · ${esc(c.workByName)} · ${fmtDateTime(c.workAt)}` : ""}`}</div></div>
        <div class="row">${c.workStatus === "REQUESTED"
          ? `<button class="btn small primary" data-work="${c.id}" data-to="DONE">Done</button><button class="btn small" data-work="${c.id}" data-to="NOT_DONE">Not done</button>`
          : `${hw && c.workStatus === "DONE" ? `<button class="btn small" id="hw-result">${a.heartwormResult ? "Change result" : "Enter result"}</button>` : ""}<button class="btn small" data-work="${c.id}" data-to="REQUESTED">Undo</button>`}</div>
      </div>`;
    }).join("") || `<p class="muted">Nothing requested yet.${a.sex === "UNKNOWN" ? " Set the animal's sex under Details to add the spay/neuter." : ""}</p>`}
    ${extras.length ? `<form id="work-add" class="row" style="margin-top:12px">
      <select name="code" required style="flex:1;min-width:200px" aria-label="Vaccine, test or service to add"><option value="">Asked for something else at drop-off? Choose it here…</option>
        ${extras.map((r) => `<option value="${esc(r.code)}">${esc(r.description)} · ${money(r.amountCents)}</option>`).join("")}</select>
      <button class="btn">+ Add</button></form>` : ""}
  </div>`;
};

/** Fills "Next due" from date given + years, until someone types their own date. */
function autoDue(dlg) {
  const given = $('[name="dateAdministered"]', dlg), years = $('[name="durationYears"]', dlg), due = $('[name="nextDueDate"]', dlg);
  const fill = () => {
    if (!given.value || !years.value) return;
    const d = new Date(`${given.value}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() + Number(years.value));
    due.value = d.toISOString().slice(0, 10);
  };
  years.addEventListener("change", fill);
  given.addEventListener("change", fill);
  if (!due.value) fill();
}
const yearsSelect = (value) => `<select name="durationYears" data-type="number" data-empty="null">
  ${[["", "—"], [1, "1 year"], [3, "3 years"]].map(([v, l]) => `<option value="${v}" ${String(v) === String(value ?? "") ? "selected" : ""}>${l}</option>`).join("")}</select>`;

/** Refreshing the page must not wipe a surgical record someone is still typing. */
const formValues = (f) => [...f.elements].filter((el) => el.name).map((el) => [el.name, el.type === "checkbox" ? el.checked : el.value]);
function restoreForm(f, values) {
  for (const [name, v] of values) {
    const el = f.elements[name];
    if (el.type === "checkbox") el.checked = v;
    else el.value = v;
    if (el.type === "hidden") $$("button", el.previousElementSibling).forEach((b) => b.classList.toggle("on", b.dataset.value === v));
  }
  f.dataset.dirty = "1";
}

export async function animalView(main, { id }) {
  const a = await api(`/api/animals/${id}`);
  const clinic = isClinic();
  const editable = clinic || a.status === "REGISTERED";
  const cs = clinic ? await api(`/api/animals/${id}/cornerstone`) : null;
  const surgical = clinic ? await api(`/api/animals/${id}/surgical-report`) : a.surgicalReport ? { saved: true, report: a.surgicalReport } : null;
  const tags = (list, label) => (list.length ? list.map((x) => `<span class="tagline">${esc(label(x))}</span>`).join("") : "—");
  const voided = Boolean(a.voidedAt);
  const work = a.charges.filter((c) => a.workIds.includes(c.id));
  const extras = clinic && !voided
    ? (await api("/api/price-rules")).filter((r) => r.active && !/^CT_VOUCHER_|^(CAT|DOG)_(SPAY|NEUTER)$/.test(r.code) && !a.charges.some((c) => c.priceRuleCode === r.code)
        && (!r.species || r.species === a.species) && (!r.sex || r.sex === a.sex))
    : [];
  const open = $("#surgical", main); // read last, right before the page is replaced
  const unsaved = open?.dataset.animal === id && open.dataset.dirty ? formValues(open) : null;

  main.innerHTML = `
    <p><a href="${clinic ? "#/animals" : "#/"}">← Back</a></p>
    <div class="page-head">
      <div><div class="voucher">${esc(a.voucher)}</div><h1>${esc(a.name)}</h1>
        <div>${orgTag(a.organization)} <span class="muted">· ${esc(a.event.name)}</span></div></div>
      <div>${voided ? `<span class="badge big pay-FAILED">Registration withdrawn</span>` : statusBadge(a.status, true)}</div>
    </div>
    ${voided ? `<div class="notice warn">Withdrawn: ${esc(a.voidedReason ?? "")}. The record is kept for the clinic's files.</div>` : ""}

    ${clinic && !voided ? `<div class="card"><h2>Status</h2><div class="status-buttons">
      ${STATUSES.map((s) => `<button class="btn big ${s.key === a.status ? "current primary" : ""}" data-status="${s.key}">${s.label}</button>`).join("")}
      </div><p class="muted small" style="margin-bottom:0">Tap to change. Marking "Ready for pickup" texts the organization when all of its animals are ready.</p></div>` : ""}

    <div class="grid grid-2">
      <div class="card">
        <div class="spread"><h2>Details</h2>${editable && !voided ? `<button class="btn small" id="edit">Edit</button>` : ""}</div>
        <dl class="kv">
          <dt>Species</dt><dd>${SPECIES[a.species]}</dd>
          <dt>Sex</dt><dd>${SEX[a.sex]}</dd>
          <dt>Age</dt><dd>${esc(a.ageText ?? "—")}</dd>
          <dt>Weight</dt><dd>${a.weightLbs ? `${esc(a.weightLbs)} lbs` : "—"}</dd>
          <dt>Color</dt><dd>${esc(a.color ?? "—")}</dd>
          <dt>Breed</dt><dd>${esc(a.breed ?? "—")}</dd>
          <dt>Microchip</dt><dd>${esc(a.microchip ?? "—")}</dd>
          ${clinic ? `<dt>Crate</dt><dd>${esc(a.crate ?? "—")}</dd><dt>Location</dt><dd>${esc(a.location ?? "—")}</dd>` : ""}
          <dt>Spay/neuter</dt><dd>${ALTER[a.alterStatus]}${a.earTipped ? " · ear tipped" : ""}</dd>
          <dt>Notes</dt><dd>${esc(a.notes ?? "—")}</dd>
          ${a.species === "CAT" ? `<dt>Feral</dt><dd>${a.feral ? "Yes (ear tip, no charge)" : "No"}</dd>` : ""}
          <dt>Vaccines</dt><dd>${tags(a.requestedVaccines, vaccineLabel)}</dd>
          <dt>Services</dt><dd>${tags(a.requestedServices, serviceLabel)}</dd>
          ${a.heartwormResult ? `<dt>Heartworm test</dt><dd>${esc(heartwormText(a))}</dd>` : ""}
          <dt>CT voucher #</dt><dd>${esc(a.ctVoucherNumber ?? "—")}${clinic && !voided ? ` <button class="linkbtn small" id="edit-ct">${a.ctVoucherNumber ? "change" : "add"}</button>` : ""}</dd>
          ${clinic ? `<dt>Cornerstone ID</dt><dd>${esc(a.cornerstonePatientId ?? "—")}</dd>
            <dt>Markings</dt><dd>${esc(a.markings ?? "—")}</dd><dt>Birthday</dt><dd>${fmtDate(a.birthDate) || "—"}</dd>` : ""}
          <dt>Signed</dt><dd class="small">${a.ecollarAckAt ? `E-collar notice: ${esc(a.ecollarAckInitials)} · Disclosures: ${esc(a.disclosuresAckName)} · ${fmtDate(a.disclosuresAckAt)}` : '<span class="muted">Not signed (entered by the clinic)</span>'}</dd>
        </dl>
        ${!clinic && !editable ? `<p class="muted small">This animal is checked in, so changes go through the clinic.</p>` : ""}
      </div>

      <div class="card">
        <div class="spread"><h2>Cost</h2><div style="text-align:right"><strong>${money(a.subtotalCents)}</strong>
          ${a.pendingCount ? `<div class="muted small">${money(a.estimatedCents)} estimated when all work is done</div>` : ""}</div></div>
        ${a.charges.length ? a.charges.map((c) => `<div class="spread" style="padding:6px 0;border-bottom:1px solid var(--line)">
            <span class="${c.workStatus === "REQUESTED" || c.workStatus === "NOT_DONE" ? "muted" : ""}">${c.workStatus === "NOT_DONE" ? `<s>${esc(c.description)}</s>` : esc(c.description)}
              ${c.workStatus === "REQUESTED" ? '<span class="small">· not billed yet</span>' : c.workStatus === "NOT_DONE" ? '<span class="small">· not done</span>' : ""}</span>
            <span class="row">${money(c.amountCents)}${isAdmin() ? ` <button class="btn small" data-charge-edit="${c.id}">Edit</button>` : ""}</span></div>`).join("")
          : `<p class="muted">No charges yet.</p>`}
        ${isAdmin() && !voided ? `<button class="btn small" id="add-charge" style="margin-top:10px">+ Add charge or discount</button>` : ""}
      </div>
    </div>

    ${clinic && !voided ? workCard(a, work, extras) : ""}

    <div class="card">
      <h2>Paperwork</h2>
      <div class="row">
        <button class="btn" data-print-rabies>🖨 Rabies certificate</button>
        ${clinic && !voided ? `<button class="btn" id="quick-rabies">+ Record rabies vaccine</button>` : ""}
        ${surgical?.saved || clinic ? `<button class="btn" data-print-surgical>🖨 Surgical record</button>` : ""}
      </div>
      <p class="muted small" style="margin-bottom:0">${clinic
        ? "The rabies certificate fills in everything from registration plus the latest rabies vaccine recorded below (or the clinic's vaccine defaults), ready to print and sign."
        : surgical?.saved ? "Download the rabies certificate and surgical record for your files." : "The surgical record will be available here after surgery."}</p>
    </div>

    ${clinic && !voided ? `<div class="card"><h2>Surgical record</h2>${surgicalForm(surgical.report, surgical.saved, id)}</div>` : ""}

    <div class="card">
      <div class="spread"><h2>Vaccinations</h2>${!voided ? `<button class="btn small" id="add-vax">+ Add ${clinic ? "vaccination" : "previous vaccination"}</button>` : ""}</div>
      ${a.vaccinations.length ? `<div class="table-wrap"><table><tr><th>Vaccine</th><th>Given</th><th class="hide-sm">Lot</th><th>Next due</th><th></th></tr>
        ${a.vaccinations.map((v) => `<tr><td><strong>${VACCINES[v.type]}</strong><div class="muted small">${v.source === "PRIOR_RECORD" ? "Previous record" : "Given here"}</div></td>
          <td>${fmtDate(v.dateAdministered)}</td><td class="hide-sm">${esc(v.lotNumber ?? "—")}</td><td>${fmtDate(v.nextDueDate) || "—"}${v.durationYears ? `<div class="muted small">${v.durationYears}-year</div>` : ""}
            ${clinic && !voided ? `<button class="linkbtn small" data-due="${v.id}">${v.nextDueDate ? "change" : "add"}</button>` : ""}</td>
          <td class="num">${v.type === "RABIES" ? `<button class="btn small" data-cert="${v.id}">Certificate PDF</button>` : ""}
            ${clinic && v.type === "RABIES" ? `<button class="btn small" data-cert-save="${v.id}">Save to records</button>` : ""}</td></tr>`).join("")}
        </table></div>` : `<p class="muted">None recorded.</p>`}
    </div>

    <div class="card">
      <h2>Documents</h2>
      ${a.documents.length ? a.documents.map((d) => `<div class="spread" style="padding:6px 0;border-bottom:1px solid var(--line)">
          <span>📄 ${esc(d.filename)} <span class="muted small">· ${DOC_KINDS[d.kind] ?? d.kind} · ${fmtDate(d.createdAt)}</span></span>
          <button class="btn small" data-doc="${d.id}">Download</button></div>`).join("") : `<p class="muted">No documents yet.</p>`}
      ${!voided ? `<form id="upload" class="row" style="margin-top:12px">
        <select name="kind" style="width:auto">${Object.entries(DOC_KINDS).filter(([k]) => k !== "RABIES_CERT_GENERATED").map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
        <input type="file" name="file" accept="application/pdf,image/*" required style="flex:1;min-width:200px">
        <button class="btn primary">Upload</button></form>
        <p class="muted small">PDF or photo, up to 15 MB. You can take a picture of a paper certificate.</p>` : ""}
    </div>

    ${clinic ? `
    <div class="card">
      <h2>Medical notes</h2>
      ${a.medicalNotes.length ? a.medicalNotes.map((n) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)">
          <div class="muted small">${fmtDateTime(n.createdAt)} · ${esc(n.kind.toLowerCase())}</div><div style="white-space:pre-wrap">${esc(n.body)}</div></div>`).join("")
        : `<p class="muted">No notes yet.</p>`}
      <form id="note" class="stack" style="margin-top:12px">
        <textarea name="body" required placeholder="Add a note (surgery notes, treatment, observations)…"></textarea>
        <div class="row"><select name="kind" style="width:auto"><option value="NOTE">Note</option><option value="SURGERY">Surgery</option><option value="TREATMENT">Treatment</option><option value="CORRECTION">Correction</option></select>
        <button class="btn primary">Add note</button></div>
        <p class="muted small" style="margin:0">Notes can't be edited or deleted (medical record rules). To fix one, add a Correction.</p>
      </form>
    </div>

    <div class="card">
      <div class="spread"><h2>Controlled drugs given</h2>${!voided ? `<button class="btn small" id="add-drug">+ Record a dose</button>` : ""}</div>
      ${a.controlledUses.length ? `<div class="table-wrap"><table><tr><th>When</th><th>Drug</th><th class="num">Dose</th><th class="num">Volume</th><th class="hide-sm">Route</th></tr>
        ${a.controlledUses.map((u) => `<tr><td>${fmtDateTime(u.administeredAt)}</td><td>${esc(u.container.drugName)} <span class="muted small">(C-${esc(u.container.schedule)}, lot ${esc(u.container.lotNumber)})</span></td>
          <td class="num">${u.doseMg ? `${esc(u.doseMg)} mg` : "—"}</td><td class="num">${esc(u.volumeMl)} mL</td><td class="hide-sm">${esc(u.route ?? "")}</td></tr>`).join("")}</table></div>`
        : `<p class="muted">None recorded.</p>`}
    </div>

    <div class="card">
      <div class="spread"><h2>Copy into Cornerstone</h2><button class="btn small primary" id="copy-all">Copy whole record</button></div>
      ${cs.fields.map((f, i) => `<div class="copy-row"><span class="k">${esc(f.label)}</span><span class="v">${esc(f.value) || '<span class="muted">—</span>'}</span>
        ${f.value ? `<button class="btn small" data-copy="${i}">Copy</button>` : ""}</div>`).join("")}
    </div>` : ""}

    ${a.statusHistory.length ? `<div class="card"><h2>History</h2>${a.statusHistory.map((h) => `<div class="small">${fmtDateTime(h.createdAt)} · ${statusLabel(h.fromStatus ?? "")} → <strong>${statusLabel(h.toStatus)}</strong></div>`).join("")}</div>` : ""}

    ${!voided && (clinic || a.status === "REGISTERED") ? `<p><button class="btn danger" id="void">Withdraw this registration</button></p>` : ""}`;

  const reload = () => animalView(main, { id });
  const form = $("#surgical", main);
  if (form) {
    if (unsaved) restoreForm(form, unsaved);
    const dirty = () => (form.dataset.dirty = "1");
    form.addEventListener("input", dirty);
    form.addEventListener("change", dirty);
  }

  // Work sign-off. Rabies and heartworm ask for their details first.
  const setWork = async (chargeIds, status) => { await post(`/api/animals/${id}/work/status`, { chargeIds, status }); await reload(); };
  const hasRabies = a.vaccinations.some((v) => v.type === "RABIES" && v.source === "ADMINISTERED_HERE");
  const needsDetails = (c) => (c.priceRuleCode === "RABIES_VACCINE" && !hasRabies) || (c.priceRuleCode === "HEARTWORM_SNAP" && !a.heartwormResult);
  const heartwormDialog = async (charge) => {
    const d = await modal({
      title: "Heartworm SNAP test",
      body: `<div class="stack">
        ${field("Result", `<select name="result" required><option value="">Choose…</option>
          ${charge.workStatus === "REQUESTED" ? '<option value="PENDING">Test done, result not ready yet</option>' : ""}
          <option value="NEGATIVE" ${a.heartwormResult === "NEGATIVE" ? "selected" : ""}>Negative for everything</option>
          <option value="POSITIVE" ${a.heartwormResult === "POSITIVE" ? "selected" : ""}>Positive</option></select>`)}
        <div data-parasites><strong class="small">Positive for</strong>
          ${Object.entries(PARASITES).map(([k, l]) => `<label class="check" style="padding:6px 0"><input type="checkbox" name="${k}" ${a.heartwormPositiveFor.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}</div></div>`,
      onMount: (dlg) => {
        const sel = $('[name="result"]', dlg), boxes = $$("[data-parasites] input", dlg);
        const sync = () => {
          $("[data-parasites]", dlg).classList.toggle("hidden", sel.value !== "POSITIVE");
          boxes[0].setCustomValidity(sel.value === "POSITIVE" && !boxes.some((b) => b.checked) ? "Choose at least one" : "");
        };
        dlg.addEventListener("change", sync);
        sync();
      },
    });
    if (!d) return;
    act(null, async () => {
      if (d.result === "PENDING") return setWork([charge.id], "DONE");
      await api(`/api/animals/${id}/heartworm-result`, { method: "PUT", body: { result: d.result, positiveFor: Object.keys(PARASITES).filter((k) => d[k]) } });
      await reload();
    }, d.result === "PENDING" ? "Signed off. Enter the result when it's ready." : "Result saved");
  };
  $$("[data-work]", main).forEach((b) => (b.onclick = () => {
    const c = work.find((x) => x.id === b.dataset.work);
    if (b.dataset.to === "DONE" && needsDetails(c)) return c.priceRuleCode === "HEARTWORM_SNAP" ? heartwormDialog(c) : rabiesDialog();
    act(b, () => setWork([c.id], b.dataset.to), { DONE: "Signed off and billed", NOT_DONE: "Marked not done", REQUESTED: "Sign-off undone" }[b.dataset.to]);
  }));
  $("#work-all", main)?.addEventListener("click", (e) => {
    const todo = work.filter((c) => c.workStatus === "REQUESTED");
    const simple = todo.filter((c) => !needsDetails(c));
    const left = todo.filter(needsDetails).map((c) => (c.priceRuleCode === "HEARTWORM_SNAP" ? "heartworm result" : "rabies vaccine details"));
    if (!simple.length) { toast(`Still needed: ${left.join(" and ")}. Tap Done on each.`); return; }
    act(e.currentTarget, () => setWork(simple.map((c) => c.id), "DONE"), left.length ? `Signed off. Still needed: ${left.join(" and ")}.` : "All signed off and billed");
  });
  $("#hw-result", main)?.addEventListener("click", () => heartwormDialog(work.find((c) => c.priceRuleCode === "HEARTWORM_SNAP")));
  $("#work-add", main)?.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = e.target.elements.code.value;
    act(e.submitter, async () => { await post(`/api/animals/${id}/work`, { code }); await reload(); }, "Added. Mark it done once it's done.");
  });

  // Status
  $$("[data-status]", main).forEach((b) => (b.onclick = () =>
    act(b, async () => { await post(`/api/animals/${id}/status`, { status: b.dataset.status }); await reload(); }, `Now: ${statusLabel(b.dataset.status)}`)));

  // Edit details
  $("#edit", main)?.addEventListener("click", async () => {
    let dialogRoot = null, choices = {};
    const capture = (e) => { if (dialogRoot && e.target === $("form", dialogRoot)) choices = readChoices(dialogRoot); };
    document.addEventListener("submit", capture, true);
    const d = await modal({
      title: `Edit ${a.name}`,
      body: `<div class="stack">
        ${field("Name or ID", `<input name="name" required value="${esc(a.name)}">`)}
        ${field("Species", seg("species", SPECIES, a.species))}
        ${field("Sex", seg("sex", { FEMALE: "Female", MALE: "Male", UNKNOWN: "Not sure" }, a.sex))}
        <div class="grid grid-2">
          ${field("Age", `<input name="ageText" data-empty="null" value="${esc(a.ageText ?? "")}">`)}
          ${field("Weight (lbs)", `<input name="weightLbs" data-type="number" data-empty="null" type="number" step="0.1" min="0" value="${esc(a.weightLbs ?? "")}">`)}
          ${field("Color / markings", `<input name="color" data-empty="null" value="${esc(a.color ?? "")}">`)}
          ${field("Breed", `<input name="breed" data-empty="null" value="${esc(a.breed ?? "")}">`)}
          ${field("Microchip #", `<input name="microchip" data-empty="null" value="${esc(a.microchip ?? "")}">`)}
          ${clinic ? field("Crate", `<input name="crate" data-empty="null" value="${esc(a.crate ?? "")}">`) : ""}
        </div>
        ${clinic ? `${field("Where is it now?", `<input name="location" data-empty="null" value="${esc(a.location ?? "")}" placeholder="holding, prep, surgery, recovery…">`)}
          ${field("Spay/neuter result", `<select name="alterStatus">${Object.entries(ALTER).map(([k, l]) => `<option value="${k}" ${k === a.alterStatus ? "selected" : ""}>${l}</option>`).join("")}</select>`)}
          <label class="check"><input type="checkbox" name="earTipped" ${a.earTipped ? "checked" : ""}> Ear tipped</label>` : ""}
        ${field("CT voucher #", `<input name="ctVoucherNumber" data-empty="null" value="${esc(a.ctVoucherNumber ?? "")}">`)}
        ${a.species === "CAT" ? `<label class="check"><input type="checkbox" name="feral" ${a.feral ? "checked" : ""}> Feral (ear tipped at no cost)</label>` : ""}
        <div class="grid grid-2" data-edit-choices>${intakeChoices(a.species, a.requestedVaccines, a.requestedServices)}</div>
        ${clinic ? `<div class="grid grid-3">
          ${field("Cornerstone patient ID", `<input name="cornerstonePatientId" data-empty="null" value="${esc(a.cornerstonePatientId ?? "")}">`)}
          ${field("Markings", `<input name="markings" data-empty="null" value="${esc(a.markings ?? "")}">`)}
          ${field("Birthday", `<input name="birthDate" type="date" data-empty="null" value="${isoDay(a.birthDate)}">`)}</div>` : ""}
        ${field("Notes", `<textarea name="notes" data-empty="null">${esc(a.notes ?? "")}</textarea>`)}</div>`,
      onMount: (dlg) => {
        dialogRoot = dlg;
        // Species change in the dialog refreshes which vaccines/services apply.
        dlg.addEventListener("change", (e) => {
          if (e.target.name !== "species") return;
          const keep = readChoices(dlg);
          $("[data-edit-choices]", dlg).innerHTML = intakeChoices(e.target.value, keep.requestedVaccines, keep.requestedServices);
        });
      },
    });
    document.removeEventListener("submit", capture, true);
    if (d) act(null, async () => { await patch(`/api/animals/${id}`, { ...d, ...choices }); await reload(); }, "Saved");
  });

  // Paperwork
  $$("[data-print-rabies]", main).forEach((b) => (b.onclick = () => act(b, () => download(`/api/animals/${id}/rabies-certificate.pdf`))));
  $$("[data-print-surgical]", main).forEach((b) => (b.onclick = () => act(b, () => download(`/api/animals/${id}/surgical-report.pdf`))));
  const rabiesDialog = async () => {
    const def = await act(null, () => api("/api/settings/rabies-defaults"));
    if (!def) return;
    const d = await modal({
      title: "Record rabies vaccine",
      body: `<p class="muted small">Uses the clinic's saved rabies vaccine details (producer, brand, lot, doctor). Admins change those under Settings → Rabies vaccine.</p>
        <div class="grid grid-2">${field("Tag number", `<input name="rabiesTagNumber" placeholder="e.g. LVH 2201">`)}
        ${field("Date given", `<input name="dateAdministered" type="date" required value="${isoDay(a.event.date)}">`)}
        ${field("Good for", yearsSelect(def.durationYears))}
        ${field("Next due", `<input name="nextDueDate" type="date" required>`, "Fills in from the date and years. You can change it.")}
        ${field("Brand", `<input name="productName" value="${esc(def.brand)}">`, "Check this matches a 1-year or 3-year vaccine.")}
        ${field("Lot number", `<input name="lotNumber" value="${esc(def.lotNumber)}">`)}
        ${field("Lot expiration", `<input name="lotExpiration" type="date" data-empty="null" value="${esc(def.lotExpiration ?? "")}">`)}</div>`,
      submit: "Record and sign off",
      onMount: autoDue,
    });
    if (d) act(null, async () => {
      await post(`/api/animals/${id}/rabies-vaccination`, { ...d, durationYears: d.durationYears ?? undefined });
      await reload();
    }, "Rabies vaccine recorded and signed off");
  };
  $("#quick-rabies", main)?.addEventListener("click", rabiesDialog);
  $$("[data-due]", main).forEach((b) => (b.onclick = async () => {
    const v = a.vaccinations.find((x) => x.id === b.dataset.due);
    const d = await modal({
      title: `${VACCINES[v.type]}: next due`,
      body: `<input type="hidden" name="dateAdministered" value="${isoDay(v.dateAdministered)}"><div class="grid grid-2">
        ${field("Good for", yearsSelect(v.durationYears))}
        ${field("Next due", `<input name="nextDueDate" type="date" required value="${isoDay(v.nextDueDate)}">`)}</div>
        <p class="muted small">Given ${fmtDate(v.dateAdministered)}. Prints as the expiration date on the rabies certificate.</p>`,
      onMount: autoDue,
    });
    if (d) act(null, async () => { await patch(`/api/vaccinations/${v.id}`, { durationYears: d.durationYears, nextDueDate: d.nextDueDate }); await reload(); }, "Saved");
  }));
  $("#edit-ct", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: "CT voucher #",
      body: field("CT voucher number", `<input name="ctVoucherNumber" data-empty="null" value="${esc(a.ctVoucherNumber ?? "")}" autofocus>`, "The voucher credit is added to the bill automatically (amounts are set under Settings > Prices). Leave blank to remove it."),
    });
    if (d) act(null, async () => { await patch(`/api/animals/${id}`, { ctVoucherNumber: d.ctVoucherNumber ?? null }); await reload(); }, "Saved");
  });
  $("#surgical", main)?.addEventListener("submit", (e) => {
    e.preventDefault();
    const body = readForm(e.target);
    if (!body.procedure) body.procedure = null;
    act(e.submitter, async () => { await api(`/api/animals/${id}/surgical-report`, { method: "PUT", body }); delete e.target.dataset.dirty; await reload(); }, "Surgical record saved");
  });

  // Charges (admin)
  $("#add-charge", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: "Add charge or discount",
      body: `<div class="stack">${field("Type", `<select name="kind">${Object.entries(CHARGE_KINDS).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>`)}
        ${field("Description", `<input name="description" required placeholder="e.g. Rabies vaccine">`)}
        ${field("Amount ($)", `<input name="amountCents" data-type="cents" required inputmode="decimal" placeholder="15.00">`, "Discounts are subtracted automatically. For an adjustment, use a minus sign to subtract.")}</div>`,
      submit: "Add",
    });
    if (d) act(null, async () => { await post("/api/charges", { ...d, animalId: id }); await reload(); }, "Added");
  });
  $$("[data-charge-edit]", main).forEach((b) => (b.onclick = async () => {
    const c = a.charges.find((x) => x.id === b.dataset.chargeEdit);
    const d = await modal({
      title: "Edit charge",
      body: `<div class="stack">${field("Description", `<input name="description" required value="${esc(c.description)}">`)}
        ${field("Amount ($)", `<input name="amountCents" data-type="cents" required value="${(c.amountCents / 100).toFixed(2)}">`)}
        <button type="button" class="linkbtn" data-del-charge>Delete this charge</button></div>`,
      onMount: (dlg) => ($("[data-del-charge]", dlg).onclick = async () => {
        dlg.close();
        if (await confirmBox("Delete charge?", `Remove "${c.description}" (${money(c.amountCents)})?`, "Delete")) {
          act(null, async () => { await del(`/api/charges/${c.id}`); await reload(); }, "Deleted");
        }
      }),
    });
    if (d) act(null, async () => { await patch(`/api/charges/${c.id}`, d); await reload(); }, "Saved");
  }));

  // Vaccinations
  $("#add-vax", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: clinic ? "Add vaccination" : "Add a previous vaccination",
      body: `<div class="stack">
        ${clinic ? field("Where was it given?", `<select name="source"><option value="ADMINISTERED_HERE">Given here today</option><option value="PRIOR_RECORD">Previous record (from shelter)</option></select>`) : `<input type="hidden" name="source" value="PRIOR_RECORD"><p class="muted">Add a vaccine the animal already had, and upload the certificate under Documents.</p>`}
        <div class="grid grid-2">
          ${field("Vaccine", `<select name="type">${Object.entries(VACCINES).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>`)}
          ${field("Date given", `<input name="dateAdministered" type="date" required value="${clinic ? isoDay(a.event.date) : ""}">`)}
          ${field("Good for (years)", yearsSelect(null))}
          ${field("Next due", `<input name="nextDueDate" type="date">`, "Fills in from the date and years. You can change it.")}
          ${field("Rabies tag #", `<input name="rabiesTagNumber">`)}
          ${field("Manufacturer", `<input name="manufacturer">`)}
          ${field("Product", `<input name="productName">`)}
          ${field("Lot / serial #", `<input name="lotNumber">`)}
          ${field("Lot expiration", `<input name="lotExpiration" type="date">`)}
          ${clinic ? field("Route", `<input name="route" placeholder="SQ">`) + field("Site", `<input name="site" placeholder="Right hind">`) : ""}
          ${field("Veterinarian", `<input name="veterinarianName">`)}
          ${field("Vet license #", `<input name="vetLicenseNumber">`)}
        </div></div>`,
      submit: "Add",
      onMount: autoDue,
    });
    if (d) act(null, async () => { await post(`/api/animals/${id}/vaccinations`, d); await reload(); }, "Vaccination added");
  });
  $$("[data-cert]", main).forEach((b) => (b.onclick = () => act(b, () => download(`/api/vaccinations/${b.dataset.cert}/certificate.pdf`))));
  $$("[data-cert-save]", main).forEach((b) => (b.onclick = () =>
    act(b, async () => { await post(`/api/vaccinations/${b.dataset.certSave}/certificate`); await reload(); }, "Certificate saved to documents")));

  // Documents
  $$("[data-doc]", main).forEach((b) => (b.onclick = () => act(b, () => download(`/api/documents/${b.dataset.doc}/download`))));
  $("#upload", main)?.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    const file = f.elements.file.files[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) { toast("That file is over 15 MB.", "error"); return; }
    const fd = new FormData();
    fd.append("kind", f.elements.kind.value);
    fd.append("file", file);
    act(e.submitter, async () => { await send(`/api/animals/${id}/documents`, { method: "POST", body: fd }); await reload(); }, "Uploaded");
  });

  // Notes, drugs, Cornerstone (clinic)
  $("#note", main)?.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    act(e.submitter, async () => { await post(`/api/animals/${id}/notes`, { body: f.elements.body.value, kind: f.elements.kind.value }); await reload(); }, "Note added");
  });
  $("#add-drug", main)?.addEventListener("click", async () => {
    const containers = await api("/api/drug-containers?open=true");
    if (!containers.length) { toast("No open drug bottles. An admin adds them under Controlled drugs.", "error"); return; }
    const d = await modal({
      title: `Record a dose for ${a.name}`,
      body: `<div class="stack">
        ${field("Bottle", `<select name="containerId">${containers.map((c) => `<option value="${c.id}">${esc(c.drugName)} ${esc(c.concentrationMgPerMl)} mg/mL · lot ${esc(c.lotNumber)}${c.bottleLabel ? ` · ${esc(c.bottleLabel)}` : ""} · ${esc(c.remainingMl)} mL left</option>`).join("")}</select>`)}
        <div class="grid grid-2">
          ${field("Dose (mg)", `<input name="doseMg" data-type="number" type="number" step="0.001" min="0">`)}
          ${field("Volume drawn (mL)", `<input name="volumeMl" data-type="number" type="number" step="0.001" min="0.001" required>`)}
          ${field("Route", `<select name="route"><option>IM</option><option>IV</option><option>SQ</option><option>PO</option></select>`)}
          ${field("Witness (optional)", `<input name="witnessName">`)}
        </div>
        ${field("Notes", `<input name="notes">`)}</div>`,
      submit: "Record",
    });
    if (d) act(null, async () => { await post("/api/controlled-entries", { ...d, animalId: id, kind: "ADMINISTER" }); await reload(); }, "Dose recorded");
  });
  $$("[data-copy]", main).forEach((b) => (b.onclick = () => copyText(cs.fields[b.dataset.copy].value, `Copied ${cs.fields[b.dataset.copy].label}`)));
  $("#copy-all", main)?.addEventListener("click", () => copyText(cs.text, "Copied whole record"));

  // Withdraw
  $("#void", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: "Withdraw this registration?",
      body: `<p>${esc(a.name)} will be removed from the event and the bill. The record is kept, as required for medical records.</p>
        ${field("Reason", `<input name="reason" required placeholder="e.g. adopted before the event">`)}`,
      submit: "Withdraw",
      danger: true,
    });
    if (d) act(null, async () => { await post(`/api/animals/${id}/void`, d); location.hash = clinic ? "#/animals" : "#/"; }, "Registration withdrawn");
  });
}
