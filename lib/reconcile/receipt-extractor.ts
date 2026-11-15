import { extractText } from "unpdf";
import { ReceiptSchema, type ValidatedReceipt } from "./schemas";
import { calendarDaysBetween, isValidIsoDate } from "./dates";
import { centsDiff, round2 } from "./money";
import { sanitizeUntrustedText } from "@/lib/ai/prompt-guard";

export interface ReceiptMatchCandidate {
  id: string;
  rowRef: string;
  label: string;
  amount: number;
  date: string;
  score: number;
}

export async function extractTextFromReceiptFile(
  filename: string,
  buffer: Uint8Array
): Promise<string> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const result = await extractText(buffer, { mergePages: true });
    return Array.isArray(result.text) ? result.text.join("\n") : String(result.text ?? "");
  }
  return new TextDecoder("utf-8").decode(buffer);
}

function parseAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const num = Number(raw.replace(/[$,\sCAD]/gi, ""));
  return Number.isFinite(num) ? round2(num) : 0;
}

function detectTaxCode(text: string, subtotal: number, taxAmount: number): string {
  const upper = text.toUpperCase();
  if (upper.includes("NL_HST_15") || (upper.includes("NL") && upper.includes("15%"))) return "NL_HST_15";
  if (upper.includes("ON_HST_13") || (upper.includes("ON") && upper.includes("13%"))) return "ON_HST_13";
  if (upper.includes("GST_5") || (upper.includes("GST") && upper.includes("5%"))) return "GST_5";
  if (upper.includes("EXEMPT")) return "EXEMPT_0";
  if (subtotal > 0) {
    const ratio = taxAmount / subtotal;
    if (Math.abs(ratio - 0.15) < 0.01) return "NL_HST_15";
    if (Math.abs(ratio - 0.13) < 0.01) return "ON_HST_13";
    if (Math.abs(ratio - 0.05) < 0.01) return "GST_5";
    if (ratio < 0.005) return "EXEMPT_0";
  }
  return "UNKNOWN";
}

export function parseReceiptContent(rawInput: string, fallbackDate = "2025-12-31"): ValidatedReceipt {
  const trimmed = rawInput.trim();
  const guard = sanitizeUntrustedText(trimmed);

  // Try structured JSON first
  if (trimmed.startsWith("{")) {
    const parsedJson = JSON.parse(trimmed) as Record<string, unknown>;
    const subtotal = Number(parsedJson.subtotal ?? 0);
    const taxAmount = Number(parsedJson.tax_amount ?? parsedJson.tax ?? 0);
    const total = Number(parsedJson.total ?? round2(subtotal + taxAmount));
    const vendorGuard = sanitizeUntrustedText(String(parsedJson.vendor ?? "Unknown Vendor"));
    return ReceiptSchema.parse({
      vendor: vendorGuard.sanitized || "Unknown Vendor",
      date: isValidIsoDate(String(parsedJson.date ?? "")) ? String(parsedJson.date) : fallbackDate,
      subtotal: round2(subtotal),
      tax_amount: round2(taxAmount),
      total: round2(total),
      tax_code: String(parsedJson.tax_code ?? detectTaxCode(trimmed, subtotal, taxAmount)),
      receipt_number: String(parsedJson.receipt_number ?? ""),
      currency: String(parsedJson.currency ?? "CAD"),
      raw_excerpt: guard.sanitized.slice(0, 320),
      injection_detected: guard.detected || vendorGuard.detected,
    });
  }

  // Deterministic plain-text / PDF text extraction
  const lines = guard.sanitized
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const vendorMatch = guard.sanitized.match(/(?:vendor|merchant|from)\s*:\s*(.+)/i);
  const vendorRaw = vendorMatch ? vendorMatch[1].trim() : (lines[0] ?? "Unknown Vendor");
  const vendor = vendorRaw.replace(/\b(LTD|INC|CORP)\.?$/i, "").trim() || vendorRaw;

  const dateMatch =
    guard.sanitized.match(/(?:date)\s*:\s*(\d{4}-\d{2}-\d{2})/i) ??
    guard.sanitized.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  const date = dateMatch && isValidIsoDate(dateMatch[1]) ? dateMatch[1] : fallbackDate;

  const receiptNumMatch = guard.sanitized.match(/(?:receipt|invoice|ref)\s*#?\s*:\s*([A-Z0-9-]+)/i);

  const subtotalMatch = guard.sanitized.match(/sub\s*-?\s*total\s*:?\s*\$?\s*([\d,]+\.\d{2})/i);
  const taxMatch = guard.sanitized.match(/(?:tax|hst|gst)[^\n:$]*:?\s*\$?\s*([\d,]+\.\d{2})/i);
  const totalMatch = guard.sanitized.match(/(?:^|\n|\s)total\s*:?\s*\$?\s*([\d,]+\.\d{2})/i);

  const subtotal = parseAmount(subtotalMatch?.[1]);
  const taxAmount = parseAmount(taxMatch?.[1]);
  const total = totalMatch ? parseAmount(totalMatch[1]) : round2(subtotal + taxAmount);

  const finalSubtotal = subtotal > 0 ? subtotal : Math.max(0, round2(total - taxAmount));

  return ReceiptSchema.parse({
    vendor,
    date,
    subtotal: finalSubtotal,
    tax_amount: taxAmount,
    total,
    tax_code: detectTaxCode(guard.sanitized, finalSubtotal, taxAmount),
    receipt_number: receiptNumMatch?.[1] ?? "",
    currency: "CAD",
    raw_excerpt: guard.sanitized.slice(0, 320),
    injection_detected: guard.detected,
  });
}

function tokenOverlap(a: string, b: string): number {
  const stop = new Set(["inc", "ltd", "corp", "co", "service", "services", "the", "and", "of"]);
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !stop.has(t))
    );
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let overlap = 0;
  for (const tok of ta) if (tb.has(tok)) overlap += 1;
  return overlap / Math.max(ta.size, tb.size);
}

export function matchReceiptToApRows(
  receipt: ValidatedReceipt,
  apRows: Array<{
    id: string;
    rowRef: string;
    billId: string;
    vendor: string;
    billDate: string;
    total: number;
    receiptAttached: boolean;
  }>
): ReceiptMatchCandidate | null {
  const candidates = apRows
    .map((row) => {
      const amountDiff = centsDiff(row.total, receipt.total);
      const dayDiff = Math.abs(calendarDaysBetween(row.billDate, receipt.date));
      const vScore = tokenOverlap(receipt.vendor, row.vendor);
      if (amountDiff > 5 && vScore < 0.5) return null;

      let score = 0;
      if (amountDiff <= 5) score += 60;
      if (dayDiff <= 3) score += 20;
      else if (dayDiff <= 7) score += 10;
      score += Math.round(vScore * 40);
      if (!row.receiptAttached) score += 15;

      return {
        id: row.id,
        rowRef: row.rowRef,
        label: `${row.billId} · ${row.vendor}`,
        amount: row.total,
        date: row.billDate,
        score,
      };
    })
    .filter((c): c is ReceiptMatchCandidate => c !== null && c.score >= 55)
    .sort((a, b) => b.score - a.score);

  return candidates[0] ?? null;
}

export function matchReceiptToBankRows(
  receipt: ValidatedReceipt,
  bankRows: Array<{
    id: string;
    rowRef: string;
    description: string;
    txDate: string;
    amount: number;
  }>
): ReceiptMatchCandidate | null {
  const candidates = bankRows
    .filter((b) => b.amount < 0)
    .map((b) => {
      const absAmt = Math.abs(b.amount);
      const amountDiff = centsDiff(absAmt, receipt.total);
      const dayDiff = Math.abs(calendarDaysBetween(b.txDate, receipt.date));
      const vScore = tokenOverlap(receipt.vendor, b.description);
      if (amountDiff > 5) return null;
      if (dayDiff > 10) return null;
      const score = 60 + Math.max(0, 20 - dayDiff * 2) + Math.round(vScore * 30);
      return {
        id: b.id,
        rowRef: b.rowRef,
        label: `${b.rowRef} · ${b.description}`,
        amount: absAmt,
        date: b.txDate,
        score,
      };
    })
    .filter((c): c is ReceiptMatchCandidate => c !== null)
    .sort((a, b) => b.score - a.score);

  return candidates[0] ?? null;
}
