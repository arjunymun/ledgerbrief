const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const d = parseUtcDate(value);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function parseUtcDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function toIsoDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function calendarDaysBetween(startIso: string, endIso: string): number {
  const s = parseUtcDate(startIso).getTime();
  const e = parseUtcDate(endIso).getTime();
  return Math.round((e - s) / 86_400_000);
}

/**
 * Counts weekday business days strictly after startIso up to and including endIso.
 * Negative if endIso < startIso.
 */
export function businessDaysBetween(startIso: string, endIso: string): number {
  if (startIso === endIso) return 0;
  const forward = startIso < endIso;
  const s = parseUtcDate(forward ? startIso : endIso);
  const e = parseUtcDate(forward ? endIso : startIso);

  let count = 0;
  const cursor = new Date(s.getTime());
  while (cursor < e) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      count += 1;
    }
  }
  return forward ? count : -count;
}

export function addBusinessDays(startIso: string, businessDays: number): string {
  const cursor = parseUtcDate(startIso);
  let remaining = businessDays;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }
  return toIsoDateString(cursor);
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

export function formatLongDate(iso: string): string {
  const d = parseUtcDate(iso);
  return d.toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
