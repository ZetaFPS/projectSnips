// Per-animal clinical documents: the LVH rabies certificate and the SNIPs surgical record.
// Both are pre-filled from what the shelter entered at registration, so staff only
// add what happened on the day. Either can be printed blank-but-prefilled to fill by hand.
import PDFDocument from "pdfkit";
import type { Animal, Charge, Event, Organization, SurgicalReport, Vaccination } from "@prisma/client";
import { prisma } from "../db.js";
import { config } from "../config.js";
import { voucher } from "../lib/format.js";
import { heartwormText } from "./records.js";
import { isProcedureCode, isVoucherCode } from "./billing.js";

type FullAnimal = Animal & { organization: Organization; event: Event; vaccinations: Vaccination[]; surgicalReport: SurgicalReport | null; charges: Charge[] };

export const animalInclude = { organization: true, event: true, vaccinations: true, surgicalReport: true, charges: { orderBy: { createdAt: "asc" } } } as const;

// ─── Settings: rabies vaccine defaults ────────────────────────────────────────

export interface RabiesDefaults {
  vaccineName: string;
  producer: string;
  brand: string;
  vaccineKind: string;
  route: string;
  durationYears: number;
  lotNumber: string;
  lotExpiration: string | null; // YYYY-MM-DD
  veterinarianName: string;
  vetLicenseNumber: string;
  tagPrefix: string;
}
export const RABIES_DEFAULTS: RabiesDefaults = {
  vaccineName: "SNIPS Rabies Vaccine",
  producer: "ELANCO",
  brand: "RABVAC 1",
  vaccineKind: "Killed Virus",
  route: "SQ",
  durationYears: 1,
  lotNumber: "",
  lotExpiration: null,
  veterinarianName: "",
  vetLicenseNumber: "",
  tagPrefix: "LVH",
};
export async function getRabiesDefaults(): Promise<RabiesDefaults> {
  const row = await prisma.setting.findUnique({ where: { key: "rabies_defaults" } });
  return { ...RABIES_DEFAULTS, ...((row?.value as Partial<RabiesDefaults>) ?? {}) };
}

// ─── Formatting ───────────────────────────────────────────────────────────────

const us = (d: Date | string | null | undefined) => {
  if (!d) return "";
  const x = new Date(d);
  return `${String(x.getUTCMonth() + 1).padStart(2, "0")}/${String(x.getUTCDate()).padStart(2, "0")}/${x.getUTCFullYear()}`;
};
const speciesWord = (s: string) => (s === "CAT" ? "Feline" : s === "DOG" ? "Canine" : "Other");
function sexWord(a: Animal) {
  const altered = ["SPAYED", "NEUTERED", "ALREADY_ALTERED"].includes(a.alterStatus);
  if (a.sex === "FEMALE") return altered ? "Spayed Female" : "Female";
  if (a.sex === "MALE") return altered ? "Neutered Male" : "Male";
  return "Unknown";
}
/** "3 Zvingilas Ct, Hopeville, CT 06351" -> ["3 Zvingilas Ct", "Hopeville, CT 06351"] */
function splitAddress(addr: string | null | undefined): [string, string] {
  if (!addr) return ["", ""];
  const i = addr.indexOf(",");
  return i < 0 ? [addr.trim(), ""] : [addr.slice(0, i).trim(), addr.slice(i + 1).trim()];
}
const num = (d: unknown) => (d === null || d === undefined ? "" : String(d));

// ─── Rabies certificate ──────────────────────────────────────────────────────

export interface RabiesCertData {
  voucher: string;
  clientId: string; clientName: string; address1: string; address2: string; phone: string;
  patientId: string; patientName: string; species: string; breed: string; sex: string; color: string;
  markings: string; birthday: string; weight: string; microchip: string;
  tagNumber: string; vaccine: string; producer: string; brand: string; type: string; route: string;
  vaccinationDate: string; expirationDate: string; lotNumber: string; drugExpiration: string;
  staffName: string; license: string;
}

/** Most relevant rabies vaccination: given here first, newest first. */
export function pickRabies(vaccinations: Vaccination[]): Vaccination | null {
  const rabies = vaccinations.filter((v) => v.type === "RABIES");
  rabies.sort((a, b) =>
    a.source !== b.source
      ? a.source === "ADMINISTERED_HERE" ? -1 : 1
      : +b.dateAdministered - +a.dateAdministered || +b.createdAt - +a.createdAt, // same day: latest entry wins
  );
  return rabies[0] ?? null;
}

export function rabiesCertData(a: FullAnimal, v: Vaccination | null, d: RabiesDefaults): RabiesCertData {
  const [address1, address2] = splitAddress(a.organization.address);
  const sr = a.surgicalReport;
  const weightLbs = sr?.updatedWeightLbs ?? a.weightLbs;
  const weightDate = sr?.updatedWeightLbs ? sr.surgeryDate ?? a.event.date : null;
  return {
    voucher: voucher(a.voucherSeq),
    clientId: a.organization.cornerstoneClientId ?? "",
    clientName: a.organization.name,
    address1, address2,
    phone: a.organization.contactPhone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1)$2-$3"),
    patientId: a.cornerstonePatientId ?? "",
    patientName: a.name,
    species: speciesWord(a.species),
    breed: a.breed ?? "",
    sex: sexWord(a),
    color: a.color ?? "",
    markings: a.markings ?? "",
    birthday: a.birthDate ? us(a.birthDate) : a.ageText ? `(age ${a.ageText})` : "",
    weight: weightLbs != null ? `${Number(weightLbs).toFixed(2)} pounds${weightDate ? ` on ${us(weightDate)}` : ""}` : "",
    microchip: sr?.microchipNumber || a.microchip || "",
    // Vaccine section: the recorded vaccination, else the clinic's defaults (date/tag left for the doctor).
    tagNumber: v?.rabiesTagNumber ?? d.tagPrefix,
    vaccine: v?.vaccineName ?? d.vaccineName,
    producer: v?.manufacturer ?? d.producer,
    brand: v?.productName ?? d.brand,
    type: v?.vaccineKind ?? d.vaccineKind,
    route: v?.route ?? d.route,
    vaccinationDate: us(v?.dateAdministered),
    expirationDate: us(v?.nextDueDate),
    lotNumber: v?.lotNumber ?? d.lotNumber,
    drugExpiration: us(v?.lotExpiration ?? d.lotExpiration),
    staffName: v?.veterinarianName ?? d.veterinarianName,
    license: v?.vetLicenseNumber ?? d.vetLicenseNumber,
  };
}

function drawRabies(doc: PDFKit.PDFDocument, c: RabiesCertData) {
  const L = 40, R = 572, top = 36;
  const [addr1, addr2] = splitAddress(config.CLINIC_ADDRESS);
  doc.fillColor("#000").font("Helvetica").fontSize(11);
  let y = top + 14;
  for (const line of [config.CLINIC_NAME, addr1, addr2, config.CLINIC_PHONE].filter(Boolean)) {
    doc.text(line, L, y, { width: R - L, align: "center" });
    y += 15;
  }
  y += 22;
  doc.font("Helvetica-Bold").fontSize(13).text("Rabies Certificate", L, y, { width: R - L, align: "center" });
  y += 36;

  const row = (x: number, label: string, value: string, yy: number, opts: { bold?: boolean; labelW?: number; valueW?: number } = {}) => {
    doc.font(opts.bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).fillColor("#000")
      .text(label, x, yy, { width: opts.labelW ?? 105 });
    doc.font(opts.bold ? "Helvetica-Bold" : "Helvetica")
      .text(value || "", x + (opts.labelW ?? 105) + 5, yy, { width: opts.valueW ?? 150, ellipsis: true, lineBreak: false });
  };
  const LX = L + 10, RX = 315, LH = 15.5;

  // Client / patient
  const s1 = y;
  row(LX, "Client ID:", c.clientId, s1);
  row(LX, "Client Name:", c.clientName, s1 + LH);
  row(LX, "Address:", c.address1, s1 + LH * 2);
  row(LX, "", c.address2, s1 + LH * 3);
  row(LX, "Phone:", c.phone, s1 + LH * 5);
  const right: [string, string][] = [
    ["Patient ID:", c.patientId], ["Patient Name:", c.patientName], ["Species:", c.species], ["Breed:", c.breed],
    ["Sex:", c.sex], ["Color:", c.color], ["Markings:", c.markings], ["Birthday:", c.birthday],
    ["Weight:", c.weight], ["Microchip ID:", c.microchip],
  ];
  right.forEach(([l, v], i) => row(RX, l, v, s1 + LH * i, { labelW: 110, valueW: 140 }));
  y = s1 + LH * right.length + 6;
  doc.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor("#000").stroke();

  // Vaccine
  const s2 = y + 12;
  row(LX, "Tag Number:", c.tagNumber, s2);
  row(LX, "Vaccine:", c.vaccine, s2 + LH);
  row(LX, "Producer:", c.producer, s2 + LH * 2);
  row(LX, "Brand:", c.brand, s2 + LH * 3);
  row(LX, "Type:", c.type, s2 + LH * 4);
  row(LX, "Manner of\nAdministration:", c.route, s2 + LH * 5);
  row(RX, "Vaccination Date:", c.vaccinationDate, s2, { labelW: 110, valueW: 140 });
  row(RX, "Expiration Date:", c.expirationDate, s2 + LH, { bold: true, labelW: 110, valueW: 140 });
  row(RX, "Lot Number:", c.lotNumber, s2 + LH * 2, { labelW: 110, valueW: 140 });
  row(RX, "Drug Expiration Date:", c.drugExpiration, s2 + LH * 3, { labelW: 110, valueW: 140 });
  y = s2 + LH * 7;
  doc.moveTo(L, y).lineTo(R, y).stroke();

  // Doctor
  const s3 = y + 14;
  row(LX, "Staff Name:", c.staffName, s3, { valueW: 300 });
  row(LX, "License Number:", c.license, s3 + LH, { valueW: 300 });
  doc.font("Helvetica").fontSize(10).text("Doctor Signature:", LX, s3 + LH * 3.2);
  doc.moveTo(LX + 110, s3 + LH * 3.2 + 11).lineTo(LX + 420, s3 + LH * 3.2 + 11).lineWidth(0.8).stroke();
  const bottom = s3 + LH * 5;

  doc.rect(L - 4, top, R - L + 8, bottom - top).lineWidth(1).stroke();
  doc.font("Helvetica").fontSize(7.5).fillColor("#777").text(`Snips voucher ${c.voucher}`, L, bottom + 6, { width: R - L, align: "right" });
  doc.fillColor("#000");
}

// ─── Surgical record ─────────────────────────────────────────────────────────

export const SURGERY_TEXT = {
  anesthesia: "Maintained on masked isoflurane gas anesthesia, multiparameter monitoring - uneventful",
  procedure: "Routine Procedure",
  recovery: (species: string) =>
    `Pet was placed back in the owner's carrier/trap with e-collar and kept on a warming pad for recovery. Recovery was uneventful and ${species === "DOG" ? "dog" : "cat"} was sent home once ambulatory.`,
};

/** A new surgical record pre-filled from the registration (nothing saved). */
export function surgicalDefaults(a: FullAnimal, d: RabiesDefaults) {
  // Requested at registration or added at drop-off, minus anything marked "not done".
  const work = a.charges.filter((c) => c.workStatus !== null && c.workStatus !== "NOT_DONE");
  const vaccines = work.filter((c) => c.kind === "VACCINE").map((c) => c.description.replace(/\s*\(included\)$/, "")).join(", ");
  return {
    surgeryDate: a.event.date,
    procedure: a.sex === "FEMALE" ? "SPAY" : a.sex === "MALE" ? "NEUTER" : null,
    updatedWeightLbs: a.weightLbs,
    ttdexMl: null,
    anesthesiaNotes: SURGERY_TEXT.anesthesia,
    procedureNotes: SURGERY_TEXT.procedure,
    atipamezoleMl: null,
    nsaidMl: null,
    otherPostOp: null,
    vaccinesGiven: vaccines || null,
    tattoo: work.some((c) => c.priceRuleCode === "TATTOO"),
    earTip: a.feral,
    felvFivTest: null,
    microchipNumber: a.microchip,
    otherNotes: null,
    recoveryNotes: SURGERY_TEXT.recovery(a.species),
    technicianName: null,
    veterinarianName: d.veterinarianName || null,
  };
}

type SurgicalFields = ReturnType<typeof surgicalDefaults> | SurgicalReport;

function drawSurgical(doc: PDFKit.PDFDocument, a: FullAnimal, r: SurgicalFields | null) {
  const L = 54, R = 558;
  const val = (v: unknown) => num(v);
  doc.fillColor("#000").font("Helvetica-Bold").fontSize(13)
    .text("SNIPs (Spays/Neuters Impact Populations)", L, 48, { width: R - L, align: "center" });
  doc.font("Helvetica-Bold").fontSize(12)
    .text(`Surgical Record - ${a.species === "DOG" ? "Canine" : "Feline"}`, L, 68, { width: R - L, align: "center" });

  // Patient box (identifies the animal; the paper form relies on a sticker for this)
  let y = 96;
  doc.rect(L, y, R - L, 50).lineWidth(0.8).strokeColor("#999").stroke();
  doc.font("Helvetica").fontSize(9).fillColor("#555");
  const cell = (label: string, value: string, x: number, yy: number, w: number) => {
    doc.font("Helvetica").fontSize(8).fillColor("#666").text(label, x, yy, { width: w });
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#000").text(value || "—", x, yy + 10, { width: w, ellipsis: true, lineBreak: false });
  };
  const cw = (R - L - 20) / 4;
  cell("Patient", a.name, L + 8, y + 6, cw);
  cell("Voucher", voucher(a.voucherSeq), L + 8 + cw, y + 6, cw);
  cell("Organization", a.organization.name, L + 8 + cw * 2, y + 6, cw * 2);
  cell("Date", us(r?.surgeryDate ?? a.event.date), L + 8, y + 27, cw);
  cell("Sex", sexWord(a), L + 8 + cw, y + 27, cw);
  cell("Cornerstone patient ID", a.cornerstonePatientId ?? "", L + 8 + cw * 2, y + 27, cw);
  cell("CT voucher #", a.ctVoucherNumber ?? "", L + 8 + cw * 3, y + 27, cw);
  y += 70;

  // "Label: ____value____ suffix" lines, matching the paper form.
  const blank = (label: string, value: string, x: number, yy: number, lineW: number, suffix = "") => {
    doc.font("Helvetica").fontSize(11).fillColor("#000").text(label, x, yy, { lineBreak: false });
    const lx = x + doc.widthOfString(label) + 4;
    doc.moveTo(lx, yy + 13).lineTo(lx + lineW, yy + 13).lineWidth(0.6).strokeColor("#000").stroke();
    if (value) doc.font("Helvetica-Bold").fontSize(11).fillColor("#1c2f8a").text(value, lx + 3, yy, { width: lineW - 6, ellipsis: true, lineBreak: false });
    if (suffix) doc.font("Helvetica").fontSize(11).fillColor("#000").text(suffix, lx + lineW + 4, yy, { lineBreak: false });
    doc.fillColor("#000");
  };
  const para = (text: string | null | undefined, yy: number, indent = 18) => {
    doc.font("Helvetica").fontSize(11).fillColor("#000").text(text ?? "", L + indent, yy, { width: R - L - indent });
    return doc.y;
  };
  const proc = r?.procedure === "SPAY" ? "Spay" : r?.procedure === "NEUTER" ? "Neuter" : r?.procedure === "NONE" ? "Not performed" : "";

  doc.font("Helvetica").fontSize(11).text("SX:", L, y);
  doc.font(proc ? "Helvetica-Bold" : "Helvetica").fillColor(proc ? "#1c2f8a" : "#000").text(proc || "Spay or Neuter", L + 40, y);
  doc.fillColor("#000");
  blank("Updated weight:", val(r?.updatedWeightLbs), 330, y, 70, "pounds");
  y += 26;
  blank("TTDex:", val(r?.ttdexMl), L, y, 90, "mL IM");
  y += 30;
  doc.font("Helvetica-Bold").fontSize(11).text("Notes:", L, y);
  y = para(r?.anesthesiaNotes ?? SURGERY_TEXT.anesthesia, y + 16);
  y = para(r?.procedureNotes ?? SURGERY_TEXT.procedure, y + 4) + 14;

  doc.font("Helvetica-Bold").fontSize(11).text("Post-Op:", L, y);
  y += 18;
  blank("Atipamezole hydrochloride (5mg/ml)", val(r?.atipamezoleMl), L + 18, y, 80, "mL IM");
  y += 24;
  doc.font("Helvetica-Bold").fontSize(11).text("Other:", L, y);
  y += 18;
  blank("NSAID", val(r?.nsaidMl), L + 18, y, 60, "mL SQ");
  if (r?.otherPostOp) doc.font("Helvetica").fontSize(10).fillColor("#1c2f8a").text(r.otherPostOp, L + 220, y + 1, { width: R - L - 220 });
  doc.fillColor("#000");
  y += 30;

  blank("Vaccines:", val(r?.vaccinesGiven), L, y, R - L - 70);
  y += 28;
  const others = [r?.tattoo ? "Tattoo" : "", r?.earTip ? "Ear tip" : "", r?.felvFivTest ? `FeLV/FIV: ${r.felvFivTest}` : ""].filter(Boolean).join(", ");
  doc.font("Helvetica").fontSize(11).text("Other: (tattoo, ear tip, FeLV/FIV test)", L, y, { lineBreak: false });
  if (others) doc.font("Helvetica-Bold").fillColor("#1c2f8a").text(others, L + 215, y, { width: R - L - 215 });
  doc.fillColor("#000");
  y += 22;
  blank("Microchip:", val(r?.microchipNumber), L + 18, y, 220);
  y += 22;
  if (a.heartwormResult) { y = para(`Heartworm SNAP test: ${heartwormText(a)}`, y, 18) + 6; }
  const done = a.charges.filter((c) => c.workStatus === "DONE" && c.workAt && !isProcedureCode(c.priceRuleCode) && !isVoucherCode(c.priceRuleCode));
  if (done.length) {
    y = para(`Signed off: ${done.map((c) => `${c.description.replace(/\s*\(included\)$/, "")} (${c.workByName})`).join("; ")}`, y, 18) + 6;
  }
  if (r?.otherNotes) { y = para(r.otherNotes, y, 18) + 6; }
  y += 14;
  blank("Technician Signature:", val(r?.technicianName), L, y, 300);
  y += 34;
  y = para(r?.recoveryNotes ?? SURGERY_TEXT.recovery(a.species), y, 0) + 30;
  blank("Dr.", val(r?.veterinarianName).replace(/^\s*Dr\.?\s*/i, ""), L, y, 260, "(signature)");
}

// ─── Rendering ───────────────────────────────────────────────────────────────

function render(pages: ((doc: PDFKit.PDFDocument) => void)[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 36, autoFirstPage: false });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    for (const draw of pages) {
      doc.addPage();
      draw(doc);
    }
    doc.end();
  });
}

export async function rabiesCertificatesPdf(animals: FullAnimal[], vaccinationId?: string) {
  const d = await getRabiesDefaults();
  return render(animals.map((a) => (doc) => {
    const v = vaccinationId ? a.vaccinations.find((x) => x.id === vaccinationId) ?? null : pickRabies(a.vaccinations);
    drawRabies(doc, rabiesCertData(a, v, d));
  }));
}

export async function surgicalRecordsPdf(animals: FullAnimal[]) {
  const d = await getRabiesDefaults();
  return render(animals.map((a) => (doc) => drawSurgical(doc, a, a.surgicalReport ?? surgicalDefaults(a, d))));
}
