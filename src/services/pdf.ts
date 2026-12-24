import PDFDocument from "pdfkit";
import { config } from "../config.js";
import { dollars } from "../lib/format.js";
import { isBilled, type OrgBill } from "./billing.js";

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

    // A quote covers everything asked for; an invoice only work the clinic has signed off.
    const quote = kind === "Quote";
    const total = quote ? bill.estimatedTotalCents : bill.totalCents;
    for (const a of bill.animals) {
      row(`${a.voucher}  ${a.name}`, dollars(quote ? a.estimatedCents : a.subtotalCents), true);
      for (const l of a.lines.filter((x) => (quote ? x.workStatus !== "NOT_DONE" : isBilled(x)))) row(`      ${l.description}`, dollars(l.amountCents));
      doc.moveDown(0.3);
    }
    if (bill.groupLines.length) {
      row("Group adjustments", dollars(bill.groupAdjustmentsCents), true);
      for (const l of bill.groupLines) row(`      ${l.description}`, dollars(l.amountCents));
    }
    doc.moveDown(0.5).moveTo(50, doc.y).lineTo(562, doc.y).stroke().moveDown(0.5);
    row(`${quote ? "Estimated total" : "Total"} (${bill.animalCount} animals)`, dollars(total), true);
    row("Paid", dollars(bill.paidCents));
    row(quote ? "Estimated balance" : "Balance due", dollars(total - bill.paidCents), true);
    if (!quote && bill.pendingCount) {
      doc.moveDown(0.5).font("Helvetica").fontSize(9)
        .text("Not final: some requested work hasn't been signed off by the clinic yet and isn't included.", 50, doc.y, { width: 512 });
    }
  });
}
