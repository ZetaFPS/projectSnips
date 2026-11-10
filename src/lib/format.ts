export const voucher = (seq: number) => `V${String(seq).padStart(5, "0")}`;

/** "V00042", "v42", "42" -> 42; otherwise null */
export function parseVoucher(q: string): number | null {
  const m = /^v?-?0*(\d{1,9})$/i.exec(q.trim());
  return m ? Number(m[1]) : null;
}

export const dollars = (cents: number) =>
  (cents < 0 ? "-" : "") + "$" + (Math.abs(cents) / 100).toFixed(2);

/** Loose US phone normalization to E.164. */
export function toE164(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (phone.trim().startsWith("+")) return "+" + digits;
  if (digits.length === 10) return "+1" + digits;
  if (digits.length === 11 && digits.startsWith("1")) return "+" + digits;
  return "+" + digits;
}

export const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");
