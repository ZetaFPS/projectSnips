// Controlled substance log: bottles (containers) with running balances, and their entries.
import { api, post } from "../api.js";
import { $, $$, act, esc, field, fmtDate, fmtDateTime, isoDay, modal } from "../ui.js";
import { isAdmin } from "../state.js";

export async function drugsView(main, _params, openId = null) {
  const containers = await api("/api/drug-containers");
  const open = containers.filter((c) => !c.closedAt);
  const closed = containers.filter((c) => c.closedAt);

  const row = (c) => `<tr>
    <td><strong>${esc(c.drugName)}</strong> <span class="muted small">C-${esc(c.schedule)} · ${esc(c.concentrationMgPerMl)} mg/mL</span>
      <div class="muted small">Lot ${esc(c.lotNumber)}${c.bottleLabel ? ` · bottle ${esc(c.bottleLabel)}` : ""} · expires ${fmtDate(c.expirationDate)}</div></td>
    <td class="num"><strong>${esc(c.remainingMl)}</strong> / ${esc(c.initialVolumeMl)} mL</td>
    <td class="num"><button class="btn small" data-log="${c.id}">Log</button>
      ${c.closedAt ? "" : `<button class="btn small" data-waste="${c.id}">Waste</button>${isAdmin() ? ` <button class="btn small" data-close="${c.id}">Close</button>` : ""}`}</td></tr>`;

  main.innerHTML = `
    <div class="page-head"><div><h1>Controlled drugs</h1><div class="muted">Every bottle's running balance. Doses are recorded from each animal's page.</div></div>
      ${isAdmin() ? `<button class="btn primary" id="new">+ Open a new bottle</button>` : ""}</div>
    <div class="card"><h2>Open bottles</h2>
      ${open.length ? `<div class="table-wrap"><table><tr><th>Drug</th><th class="num">Remaining</th><th></th></tr>${open.map(row).join("")}</table></div>` : `<p class="muted">No open bottles.</p>`}</div>
    ${closed.length ? `<div class="card"><h2>Closed bottles</h2><div class="table-wrap"><table>${closed.map(row).join("")}</table></div></div>` : ""}
    <div id="log"></div>
    <p class="muted small">Entries can't be edited or deleted. Fix mistakes with a correction entry. Field requirements should be confirmed against DEA / CT rules.</p>`;

  const reload = (id) => drugsView(main, _params, id);

  const showLog = async (id) => {
    const c = containers.find((x) => x.id === id);
    const entries = await api(`/api/controlled-entries?containerId=${id}`);
    let bal = Number(c.initialVolumeMl);
    $("#log", main).innerHTML = `<div class="card"><div class="spread"><h2>Log: ${esc(c.drugName)} lot ${esc(c.lotNumber)}</h2>
        ${c.closedAt ? "" : `<button class="btn small" id="correct">+ Correction</button>`}</div>
      <div class="table-wrap"><table><tr><th>When</th><th>Type</th><th>Patient</th><th class="num">mL</th><th class="num">Balance</th><th class="hide-sm">Notes</th></tr>
        <tr><td>${fmtDateTime(c.openedAt)}</td><td>Opened</td><td></td><td class="num"></td><td class="num">${esc(c.initialVolumeMl)}</td><td class="hide-sm"></td></tr>
        ${entries.map((e) => { bal -= Number(e.volumeMl); return `<tr><td>${fmtDateTime(e.administeredAt)}</td><td>${esc(e.kind.toLowerCase())}</td>
          <td>${e.animalId ? `<a href="#/animal/${e.animalId}">view</a>` : ""}</td><td class="num">${esc(e.volumeMl)}</td><td class="num">${bal.toFixed(3).replace(/\.?0+$/, "")}</td>
          <td class="hide-sm small">${esc([e.doseMg ? `${e.doseMg} mg` : "", e.route, e.witnessName ? `witness: ${e.witnessName}` : "", e.notes].filter(Boolean).join(" · "))}</td></tr>`; }).join("")}
      </table></div></div>`;
    $("#correct", main)?.addEventListener("click", async () => {
      const d = await modal({
        title: "Correction entry",
        body: `<div class="stack">${field("Which entry is wrong?", `<select name="correctsId">${entries.map((e) => `<option value="${e.id}">${fmtDateTime(e.administeredAt)} · ${e.kind.toLowerCase()} · ${e.volumeMl} mL</option>`).join("")}</select>`)}
          ${field("Volume change (mL)", `<input name="volumeMl" data-type="number" type="number" step="0.001" required>`, "Negative puts volume back (e.g. −0.2 if 0.2 mL too much was logged).")}
          ${field("Explanation", `<input name="notes" required>`)}</div>`,
        submit: "Add correction",
      });
      if (d) act(null, async () => { await post("/api/controlled-entries", { ...d, containerId: id, kind: "CORRECTION" }); await reload(id); }, "Correction added");
    });
    $("#log", main).scrollIntoView?.({ behavior: "smooth" });
  };

  $$("[data-log]", main).forEach((b) => (b.onclick = () => act(b, () => showLog(b.dataset.log))));
  $$("[data-waste]", main).forEach((b) => (b.onclick = async () => {
    const d = await modal({
      title: "Record waste",
      body: `<div class="stack">${field("Volume wasted (mL)", `<input name="volumeMl" data-type="number" type="number" step="0.001" min="0.001" required>`)}
        ${field("Witness name", `<input name="witnessName" required>`, "Waste must be witnessed.")}
        ${field("Notes", `<input name="notes">`)}</div>`,
      submit: "Record",
    });
    if (d) act(null, async () => { await post("/api/controlled-entries", { ...d, containerId: b.dataset.waste, kind: "WASTE" }); await reload(b.dataset.waste); }, "Waste recorded");
  }));
  $$("[data-close]", main).forEach((b) => (b.onclick = async () => {
    const d = await modal({ title: "Close this bottle?", body: "<p>Closed bottles can't be used for new entries. Their log is kept.</p>", submit: "Close bottle", danger: true });
    if (d) act(null, async () => { await post(`/api/drug-containers/${b.dataset.close}/close`); await reload(); }, "Bottle closed");
  }));
  $("#new", main)?.addEventListener("click", async () => {
    const d = await modal({
      title: "Open a new bottle",
      body: `<div class="stack"><div class="grid grid-2">
        ${field("Drug", `<input name="drugName" required placeholder="e.g. Ketamine HCl">`)}
        ${field("Schedule", `<select name="schedule"><option>II</option><option selected>III</option><option>IV</option><option>V</option></select>`)}
        ${field("Strength (mg/mL)", `<input name="concentrationMgPerMl" data-type="number" type="number" step="0.001" min="0" required>`)}
        ${field("Volume in bottle (mL)", `<input name="initialVolumeMl" data-type="number" type="number" step="0.001" min="0" required>`)}
        ${field("Lot #", `<input name="lotNumber" required>`)}
        ${field("Expiration", `<input name="expirationDate" type="date" required value="${isoDay(new Date().toISOString())}">`)}
        ${field("Bottle label (optional)", `<input name="bottleLabel" placeholder="e.g. K-02">`)}</div></div>`,
      submit: "Open bottle",
    });
    if (d) act(null, async () => { await post("/api/drug-containers", d); await reload(); }, "Bottle added");
  });

  if (openId) await showLog(openId);
}
