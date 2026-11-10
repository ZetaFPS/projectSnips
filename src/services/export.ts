import ExcelJS from "exceljs";

type Row = { key: string; label: string; value: string }[];

const csvCell = (v: string) => {
  // Neutralize spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function toCsv(rows: Row[]): string {
  if (rows.length === 0) return "";
  const header = rows[0]!.map((c) => csvCell(c.label)).join(",");
  const body = rows.map((r) => r.map((c) => csvCell(c.value)).join(","));
  return "﻿" + [header, ...body].join("\r\n") + "\r\n"; // BOM so Excel reads UTF-8
}

export async function toXlsx(rows: Row[], sheetName = "Animals"): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  if (rows.length) {
    ws.columns = rows[0]!.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, c.label.length + 2) }));
    for (const r of rows) ws.addRow(Object.fromEntries(r.map((c) => [c.key, c.value])));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
