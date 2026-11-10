import PDFDocument from "pdfkit";
import type { Animal, Organization, Vaccination, Event } from "@prisma/client";
import { config } from "../config.js";
import { dollars, isoDate, voucher } from "../lib/format.js";
import type { OrgBill } from "./billing.js";

function render(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    build(doc);
    doc.end();
  });
}

function header(doc: PDFKit.PDFDocument, title: string) {
  doc.font("Helvetica-Bold").fontSize(16).text(config.CLINIC_NAME, { align: "center" });
  doc.font("Helvetica").fontSize(9).text([config.CLINIC_ADDRESS, config.CLINIC_PHONE].filter(Boolean).join("  ·  "), { align: "center" });
  doc.moveDown(0.6).font("Helvetica-Bold").fontSize(14).text(title, { align: "center" }).moveDown(0.8);
}

/** Two-column labeled grid. */
function grid(doc: PDFKit.PDFDocument, section: string, pairs: [string, string][]) {
  doc.font("Helvetica-Bold").fontSize(10).fillColor("#333").text(section.toUpperCase());
  const top = doc.y + 4;
  const colW = (doc.page.width - 100) / 2;
  pairs.forEach(([label, value], i) => {
    const x = 50 + (i % 2) * colW;
    const y = top + Math.floor(i / 2) * 30;
    doc.font("Helvetica").fontSize(7).fillColor("#666").text(label, x, y, { width: colW - 10 });
    doc.font("Helvetica").fontSize(10).fillColor("#000").text(value || "—", x, y + 9, { width: colW - 10 });
    doc.moveTo(x, y + 23).lineTo(x + colW - 14, y + 23).strokeColor("#ccc").lineWidth(0.5).stroke();
  });
  doc.x = 50;
  doc.y = top + Math.ceil(pairs.length / 2) * 30 + 10;
}

/**
 * Standardized rabies vaccination certificate, laid out after the NASPHV
 * "Rabies Vaccination Certificate" (Form 51) fields. Printed and signed by the
 * veterinarian (FR-005). Verify against current CT requirements before go-live.
 */
export function rabiesCertificate(
  a: Animal & { organization: Organization; event: Event },
  v: Vaccination,
): Promise<Buffer> {
  return render((doc) => {
    header(doc, "Rabies Vaccination Certificate");
    doc.font("Helvetica").fontSize(9).text(`Certificate for voucher ${voucher(a.voucherSeq)}  ·  Tag # ${v.rabiesTagNumber ?? "—"}`, { align: "center" }).moveDown();

    grid(doc, "Owner / Responsible organization", [
      ["Name", a.organization.name],
      ["Contact", a.organization.contactName],
      ["Address", a.organization.address ?? ""],
      ["Phone", a.organization.contactPhone],
    ]);
    grid(doc, "Animal", [
      ["Name", a.name],
      ["Species", a.species],
      ["Sex", `${a.sex}${["SPAYED", "NEUTERED", "ALREADY_ALTERED"].includes(a.alterStatus) ? " (altered)" : ""}`],
      ["Age", a.ageText ?? (a.ageMonths != null ? `${a.ageMonths} months` : "")],
      ["Breed", a.breed ?? ""],
      ["Color / Markings", a.color ?? ""],
      ["Weight (lbs)", a.weightLbs?.toString() ?? ""],
      ["Microchip", a.microchip ?? ""],
    ]);
    grid(doc, "Vaccine", [
      ["Manufacturer", v.manufacturer ?? ""],
      ["Product", v.productName ?? ""],
      ["Serial / Lot #", [v.serialNumber, v.lotNumber].filter(Boolean).join(" / ")],
      ["Lot expiration", isoDate(v.lotExpiration)],
      ["Date vaccinated", isoDate(v.dateAdministered)],
      ["Duration", v.durationYears ? `${v.durationYears} year` : ""],
      ["Next vaccination due by", isoDate(v.nextDueDate)],
      ["Route / Site", [v.route, v.site].filter(Boolean).join(" / ")],
    ]);
    grid(doc, "Veterinarian", [
      ["Veterinarian", v.veterinarianName ?? ""],
      ["License #", v.vetLicenseNumber ?? ""],
    ]);
    doc.moveDown(2);
    const y = doc.y;
    doc.moveTo(50, y).lineTo(330, y).strokeColor("#000").lineWidth(1).stroke();
    doc.moveTo(370, y).lineTo(562, y).stroke();
    doc.fontSize(8).fillColor("#333").text("Veterinarian signature", 50, y + 4).text("Date", 370, y + 4);
  });
}

export function quotePdf(bill: OrgBill, eventName: string, kind: "Quote" | "Invoice"): Promise<Buffer> {
  return render((doc) => {
    header(doc, `${kind} — ${bill.organization.name}`);
    doc.font("Helvetica").fontSize(9).text(`Event: ${eventName}    Generated: ${new Date().toLocaleString("en-US")}`, { align: "center" }).moveDown();

    const row = (left: string, right: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).text(left, 50, y, { width: 400 });
      doc.text(right, 450, y, { width: 112, align: "right" });
      doc.moveDown(0.2);
    };

    for (const a of bill.animals) {
      row(`${a.voucher}  ${a.name}`, dollars(a.subtotalCents), true);
      for (const l of a.lines) row(`      ${l.description}`, dollars(l.amountCents));
      doc.moveDown(0.3);
    }
    if (bill.groupLines.length) {
      row("Group adjustments", dollars(bill.groupAdjustmentsCents), true);
      for (const l of bill.groupLines) row(`      ${l.description}`, dollars(l.amountCents));
    }
    doc.moveDown(0.5).moveTo(50, doc.y).lineTo(562, doc.y).stroke().moveDown(0.5);
    row(`Total (${bill.animalCount} animals)`, dollars(bill.totalCents), true);
    row("Paid", dollars(bill.paidCents));
    row("Balance due", dollars(bill.balanceCents), true);
  });
}
