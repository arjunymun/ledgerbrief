import Papa from "papaparse";
import { ApRowSchema, ArRowSchema, BankRowSchema, StripeRowSchema } from "./schemas";
import { sanitizeUntrustedText } from "@/lib/ai/prompt-guard";

export interface ParsedBankRow {
  rowRef: string;
  date: string;
  description: string;
  amount: number;
  balance: number;
  memo: string;
  category: string;
  sanitizedDescription: string;
  sanitizedMemo: string;
  injectionDetected: boolean;
  injectionPatterns: string[];
}

export interface ParsedStripeRow {
  rowRef: string;
  payoutId: string;
  createdDate: string;
  arrivalDate: string;
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  status: string;
}

export interface ParsedApRow {
  rowRef: string;
  billId: string;
  vendor: string;
  billDate: string;
  dueDate: string;
  subtotal: number;
  taxAmount: number;
  total: number;
  taxCode: string;
  category: string;
  receiptAttached: boolean;
  memo: string;
  sanitizedVendor: string;
  sanitizedMemo: string;
  injectionDetected: boolean;
  injectionPatterns: string[];
}

export interface ParsedArRow {
  rowRef: string;
  invoiceId: string;
  customer: string;
  issueDate: string;
  dueDate: string;
  amount: number;
  status: string;
  paidDate: string | null;
  sanitizedCustomer: string;
  injectionDetected: boolean;
  injectionPatterns: string[];
}

export interface MalformedRowRecord {
  sourceTable: "bank_transactions" | "stripe_payouts" | "invoices_ap" | "invoices_ar";
  rowNumber: number;
  rowRef: string;
  reason: string;
  rawSnippet: string;
}

export interface ParsedLedgerBundle {
  bank: ParsedBankRow[];
  stripe: ParsedStripeRow[];
  ap: ParsedApRow[];
  ar: ParsedArRow[];
  malformedRows: MalformedRowRecord[];
}

function padRef(prefix: string, idx: number): string {
  return `${prefix}-${String(idx).padStart(3, "0")}`;
}

function parseRawCsv(csv: string): Record<string, string>[] {
  if (!csv || !csv.trim()) return [];
  const result = Papa.parse<Record<string, string>>(csv.trim(), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (header) => header.trim().toLowerCase().replace(/\s+/g, "_"),
    transform: (val) => (typeof val === "string" ? val.trim() : val),
  });
  return result.data.filter((row) =>
    Object.values(row).some((v) => String(v ?? "").trim() !== "")
  );
}

export function parseLedgerCsvBundle(input: {
  bankCsv: string;
  stripeCsv: string;
  apCsv: string;
  arCsv: string;
}): ParsedLedgerBundle {
  const malformedRows: MalformedRowRecord[] = [];

  const bank: ParsedBankRow[] = [];
  const rawBank = parseRawCsv(input.bankCsv);
  rawBank.forEach((raw, i) => {
    const ref = padRef("BNK", i + 1);
    const parsed = BankRowSchema.safeParse(raw);
    if (!parsed.success) {
      malformedRows.push({
        sourceTable: "bank_transactions",
        rowNumber: i + 2,
        rowRef: ref,
        reason: parsed.error.issues.map((iss) => `${iss.path.join(".")}: ${iss.message}`).join("; "),
        rawSnippet: sanitizeUntrustedText(JSON.stringify(raw).slice(0, 160)).sanitized,
      });
      return;
    }
    const descGuard = sanitizeUntrustedText(parsed.data.description);
    const memoGuard = sanitizeUntrustedText(parsed.data.memo);
    const patterns = Array.from(new Set([...descGuard.matchedPatterns, ...memoGuard.matchedPatterns]));
    bank.push({
      rowRef: ref,
      date: parsed.data.date,
      description: parsed.data.description,
      amount: Number(parsed.data.amount.toFixed(2)),
      balance: Number(parsed.data.balance.toFixed(2)),
      memo: parsed.data.memo,
      category: parsed.data.category || "Uncategorized",
      sanitizedDescription: descGuard.sanitized,
      sanitizedMemo: memoGuard.sanitized,
      injectionDetected: descGuard.detected || memoGuard.detected,
      injectionPatterns: patterns,
    });
  });

  const stripe: ParsedStripeRow[] = [];
  const rawStripe = parseRawCsv(input.stripeCsv);
  rawStripe.forEach((raw, i) => {
    const ref = padRef("STR", i + 1);
    const parsed = StripeRowSchema.safeParse(raw);
    if (!parsed.success) {
      malformedRows.push({
        sourceTable: "stripe_payouts",
        rowNumber: i + 2,
        rowRef: ref,
        reason: parsed.error.issues.map((iss) => `${iss.path.join(".")}: ${iss.message}`).join("; "),
        rawSnippet: sanitizeUntrustedText(JSON.stringify(raw).slice(0, 160)).sanitized,
      });
      return;
    }
    stripe.push({
      rowRef: ref,
      payoutId: parsed.data.payout_id,
      createdDate: parsed.data.created_date,
      arrivalDate: parsed.data.arrival_date,
      grossAmount: Number(parsed.data.gross_amount.toFixed(2)),
      feeAmount: Number(parsed.data.fee_amount.toFixed(2)),
      netAmount: Number(parsed.data.net_amount.toFixed(2)),
      status: parsed.data.status.toLowerCase(),
    });
  });

  const ap: ParsedApRow[] = [];
  const rawAp = parseRawCsv(input.apCsv);
  rawAp.forEach((raw, i) => {
    const ref = padRef("AP", i + 1);
    const parsed = ApRowSchema.safeParse(raw);
    if (!parsed.success) {
      malformedRows.push({
        sourceTable: "invoices_ap",
        rowNumber: i + 2,
        rowRef: ref,
        reason: parsed.error.issues.map((iss) => `${iss.path.join(".")}: ${iss.message}`).join("; "),
        rawSnippet: sanitizeUntrustedText(JSON.stringify(raw).slice(0, 160)).sanitized,
      });
      return;
    }
    const vendorGuard = sanitizeUntrustedText(parsed.data.vendor);
    const memoGuard = sanitizeUntrustedText(parsed.data.memo);
    const patterns = Array.from(new Set([...vendorGuard.matchedPatterns, ...memoGuard.matchedPatterns]));
    ap.push({
      rowRef: ref,
      billId: parsed.data.bill_id,
      vendor: parsed.data.vendor,
      billDate: parsed.data.bill_date,
      dueDate: parsed.data.due_date,
      subtotal: Number(parsed.data.subtotal.toFixed(2)),
      taxAmount: Number(parsed.data.tax_amount.toFixed(2)),
      total: Number(parsed.data.total.toFixed(2)),
      taxCode: parsed.data.tax_code.toUpperCase(),
      category: parsed.data.category,
      receiptAttached: parsed.data.receipt_attached,
      memo: parsed.data.memo,
      sanitizedVendor: vendorGuard.sanitized,
      sanitizedMemo: memoGuard.sanitized,
      injectionDetected: vendorGuard.detected || memoGuard.detected,
      injectionPatterns: patterns,
    });
  });

  const ar: ParsedArRow[] = [];
  const rawAr = parseRawCsv(input.arCsv);
  rawAr.forEach((raw, i) => {
    const ref = padRef("AR", i + 1);
    const parsed = ArRowSchema.safeParse(raw);
    if (!parsed.success) {
      malformedRows.push({
        sourceTable: "invoices_ar",
        rowNumber: i + 2,
        rowRef: ref,
        reason: parsed.error.issues.map((iss) => `${iss.path.join(".")}: ${iss.message}`).join("; "),
        rawSnippet: sanitizeUntrustedText(JSON.stringify(raw).slice(0, 160)).sanitized,
      });
      return;
    }
    const customerGuard = sanitizeUntrustedText(parsed.data.customer);
    ar.push({
      rowRef: ref,
      invoiceId: parsed.data.invoice_id,
      customer: parsed.data.customer,
      issueDate: parsed.data.issue_date,
      dueDate: parsed.data.due_date,
      amount: Number(parsed.data.amount.toFixed(2)),
      status: parsed.data.status.toLowerCase(),
      paidDate: parsed.data.paid_date ? parsed.data.paid_date : null,
      sanitizedCustomer: customerGuard.sanitized,
      injectionDetected: customerGuard.detected,
      injectionPatterns: customerGuard.matchedPatterns,
    });
  });

  return { bank, stripe, ap, ar, malformedRows };
}
