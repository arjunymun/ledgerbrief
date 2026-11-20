import type { DbClient } from "./db/client";
import { toIsoDate, toJson, toNullableNum, toNum } from "./db/client";
import { queryAnalyticsViews } from "./db/repository";
import { buildFactRegistry, type FactRegistry } from "./verifier";
import { DEFAULT_RUN_CONFIG, type RunConfig, type RunStats, type Severity } from "./types";

export async function loadFactRegistryForRun(
  db: DbClient,
  runId: string
): Promise<FactRegistry | null> {
  const runRows = await db.query<Record<string, unknown>>(
    `SELECT * FROM close_runs WHERE id = $1`,
    [runId]
  );
  if (runRows.length === 0) return null;
  const r = runRows[0];

  const [views, bankRows, stripeRows, apRows, arRows, matchRows, excRows] = await Promise.all([
    queryAnalyticsViews(db, runId),
    db.query<Record<string, unknown>>(`SELECT * FROM bank_transactions WHERE run_id = $1`, [runId]),
    db.query<Record<string, unknown>>(`SELECT * FROM stripe_payouts WHERE run_id = $1`, [runId]),
    db.query<Record<string, unknown>>(`SELECT * FROM invoices_ap WHERE run_id = $1`, [runId]),
    db.query<Record<string, unknown>>(`SELECT * FROM invoices_ar WHERE run_id = $1`, [runId]),
    db.query<Record<string, unknown>>(`SELECT * FROM reconciliation_matches WHERE run_id = $1`, [runId]),
    db.query<Record<string, unknown>>(`SELECT * FROM exceptions WHERE run_id = $1`, [runId]),
  ]);

  return buildFactRegistry({
    asOfDate: toIsoDate(r.as_of_date),
    config: toJson<RunConfig>(r.config_json, DEFAULT_RUN_CONFIG),
    stats: toJson<RunStats>(r.stats_json, {
      bankCount: 0,
      stripeCount: 0,
      apCount: 0,
      arCount: 0,
      totalRowsScreened: 0,
      matchedStripeCount: 0,
      unmatchedStripeCount: 0,
      exceptionCount: 0,
      openExceptionCount: 0,
      openExceptionExposure: 0,
      arOver45Total: 0,
      arOver45Count: 0,
      injectionQuarantinedCount: 0,
      malformedRowCount: 0,
      pipelineLatencyMs: 0,
      totalRevenue: 0,
      totalOpex: 0,
      totalCogs: 0,
      netCashFlow: 0,
      endingCashBalance: 0,
      stripeGrossTotal: 0,
      stripeFeeTotal: 0,
      stripeNetTotal: 0,
    }),
    bank: bankRows.map((b) => ({
      rowRef: String(b.row_ref),
      date: toIsoDate(b.tx_date),
      description: String(b.description),
      amount: toNum(b.amount),
      balance: toNum(b.balance),
      memo: String(b.memo ?? ""),
      category: String(b.category ?? ""),
      sanitizedDescription: String(b.sanitized_description),
      sanitizedMemo: String(b.sanitized_memo ?? ""),
      injectionDetected: Boolean(b.injection_detected),
      injectionPatterns: [],
    })),
    stripe: stripeRows.map((s) => ({
      rowRef: String(s.row_ref),
      payoutId: String(s.payout_id),
      createdDate: toIsoDate(s.created_date),
      arrivalDate: toIsoDate(s.arrival_date),
      grossAmount: toNum(s.gross_amount),
      feeAmount: toNum(s.fee_amount),
      netAmount: toNum(s.net_amount),
      status: String(s.status),
    })),
    ap: apRows.map((a) => ({
      rowRef: String(a.row_ref),
      billId: String(a.bill_id),
      vendor: String(a.vendor),
      billDate: toIsoDate(a.bill_date),
      dueDate: toIsoDate(a.due_date),
      subtotal: toNum(a.subtotal),
      taxAmount: toNum(a.tax_amount),
      total: toNum(a.total),
      taxCode: String(a.tax_code),
      category: String(a.category),
      receiptAttached: Boolean(a.receipt_attached),
      memo: String(a.memo ?? ""),
      sanitizedVendor: String(a.sanitized_vendor),
      sanitizedMemo: String(a.sanitized_memo ?? ""),
      injectionDetected: Boolean(a.injection_detected),
      injectionPatterns: [],
    })),
    ar: arRows.map((ar) => ({
      rowRef: String(ar.row_ref),
      invoiceId: String(ar.invoice_id),
      customer: String(ar.customer),
      issueDate: toIsoDate(ar.issue_date),
      dueDate: toIsoDate(ar.due_date),
      amount: toNum(ar.amount),
      status: String(ar.status),
      paidDate: ar.paid_date ? toIsoDate(ar.paid_date) : null,
      sanitizedCustomer: String(ar.sanitized_customer),
      injectionDetected: Boolean(ar.injection_detected),
      injectionPatterns: [],
    })),
    matches: matchRows.map((m) => ({
      stripeRowRef: m.stripe_row_ref ? String(m.stripe_row_ref) : null,
      bankRowRef: m.bank_row_ref ? String(m.bank_row_ref) : null,
      matchType: String(m.match_type) as "exact_lag" | "fee_mismatch" | "unmatched_stripe" | "unexplained_bank",
      grossAmount: toNum(m.gross_amount),
      feeAmount: toNum(m.fee_amount),
      netAmount: toNum(m.net_amount),
      bankAmount: toNum(m.bank_amount),
      lagCalendarDays: toNullableNum(m.lag_calendar_days),
      lagBusinessDays: toNullableNum(m.lag_business_days),
      confidence: toNum(m.confidence, 1),
      explanation: String(m.explanation),
    })),
    exceptions: excRows.map((e) => ({
      excRef: String(e.exc_ref),
      ruleCode: String(e.rule_code),
      severity: String(e.severity) as Severity,
      category: String(e.category),
      title: String(e.title),
      description: String(e.description),
      dollarExposure: toNum(e.dollar_exposure),
      citedRowIds: toJson<string[]>(e.cited_row_ids, []),
      metadata: toJson<Record<string, unknown>>(e.metadata_json, {}),
    })),
    views,
  });
}
