export function toCents(amount: number | string): number {
  if (typeof amount === "string") {
    const cleaned = amount.replace(/[$,\sCAD]/gi, "").trim();
    if (!cleaned) return 0;
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100);
  }
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function fromCents(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

export function round2(amount: number): number {
  return Number(Math.round(amount * 100) / 100);
}

export function centsDiff(a: number, b: number): number {
  return Math.abs(toCents(a) - toCents(b));
}

export function formatCAD(amount: number, opts?: { signed?: boolean; compact?: boolean }): string {
  const abs = Math.abs(amount);
  const formatted = new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: opts?.compact && abs >= 1000 && Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: opts?.compact && abs >= 1000 && Number.isInteger(amount) ? 0 : 2,
  }).format(abs);
  if (amount < 0) return `-${formatted}`;
  if (opts?.signed && amount > 0) return `+${formatted}`;
  return formatted;
}
