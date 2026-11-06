import type { DbClient } from "./client";
import { toIsoDate, toIsoTimestamp, toJson, toNullableNum, toNum } from "./client";
import { getAnalyticsViewsSql, getParsedAnalyticsViews } from "./migrate";
import { recordAuditEvent, sha256Payload } from "./audit";
import type {
  ActionChecklistItem,
  AiMode,
  AiProviderInfo,
  ArAgingSummaryRow,
  AuditEventRecord,
  BriefStatus,
  CashBuildBurnRow,
  ClientBriefRecord,
  CloseRunDetail,
  CloseRunRecord,
  EvalCaseResult,
  EvalRunRecord,
  ExceptionRecord,
  ExceptionStatus,
  ExceptionSummaryRow,
  ExecutiveSignal,
  GroundingReport,
  LedgerRowPreview,
  MonthlyPnlRow,
  ReconciliationMatchRecord,
  RunConfig,
  RunStats,
  Severity,
  SqlViewDefinition,
  WebhookDeliveryRecord,
} from "@/lib/types";
import { createId, DEFAULT_RUN_CONFIG } from "@/lib/types";

export interface AnalyticsViewsResult {
  monthlyPnl: MonthlyPnlRow[];
  cashBuildBurn: CashBuildBurnRow[];
  arAging: ArAgingSummaryRow[];
  exceptionSummary: ExceptionSummaryRow[];
}

function mapCloseRun(row: Record<string, unknown>): CloseRunRecord {
  return {
    id: String(row.id),
    companyName: String(row.company_name),
    datasetKey: String(row.dataset_key),
    periodLabel: String(row.period_label),
    asOfDate: toIsoDate(row.as_of_date),
    currency: String(row.currency ?? "CAD"),
    province: String(row.province ?? "NL"),
    status: String(row.status),
    config: toJson<RunConfig>(row.config_json, DEFAULT_RUN_CONFIG),
    stats: toJson<RunStats>(row.stats_json, {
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
    aiProvider: (String(row.ai_provider ?? "deterministic") as AiMode),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

export async function listCloseRuns(db: DbClient): Promise<CloseRunRecord[]> {
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM close_runs ORDER BY created_at DESC`
  );
  return rows.map(mapCloseRun);
}

export async function queryAnalyticsViews(
  db: DbClient,
  runId: string
): Promise<AnalyticsViewsResult> {
  const [pnlRows, cashRows, arRows, excRows] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT * FROM v_monthly_pnl WHERE run_id = $1 ORDER BY month ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM v_cash_build_burn WHERE run_id = $1 ORDER BY month ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM v_ar_aging_summary WHERE run_id = $1 ORDER BY bucket_order ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM v_exception_summary WHERE run_id = $1
       ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, category ASC`,
      [runId]
    ),
  ]);

  return {
    monthlyPnl: pnlRows.map((r) => ({
      runId: String(r.run_id),
      month: String(r.month),
      revenue: toNum(r.revenue),
      cogs: toNum(r.cogs),
      opex: toNum(r.opex),
      grossProfit: toNum(r.gross_profit),
      netIncome: toNum(r.net_income),
      netMarginPct: toNum(r.net_margin_pct),
      revenueMomPct: toNullableNum(r.revenue_mom_pct),
      opexMomPct: toNullableNum(r.opex_mom_pct),
    })),
    cashBuildBurn: cashRows.map((r) => ({
      runId: String(r.run_id),
      month: String(r.month),
      inflows: toNum(r.inflows),
      outflows: toNum(r.outflows),
      netCashFlow: toNum(r.net_cash_flow),
      endingBalance: toNum(r.ending_balance),
      rollingNetCash: toNum(r.rolling_net_cash),
    })),
    arAging: arRows.map((r) => ({
      runId: String(r.run_id),
      agingBucket: String(r.aging_bucket),
      bucketOrder: toNum(r.bucket_order),
      invoiceCount: toNum(r.invoice_count),
      totalAmount: toNum(r.total_amount),
      isHighRisk: Boolean(r.is_high_risk),
    })),
    exceptionSummary: excRows.map((r) => ({
      runId: String(r.run_id),
      severity: String(r.severity) as Severity,
      category: String(r.category),
      status: String(r.status) as ExceptionStatus,
      exceptionCount: toNum(r.exception_count),
      totalDollarExposure: toNum(r.total_dollar_exposure),
      openExposure: toNum(r.open_exposure),
    })),
  };
}

function mapException(r: Record<string, unknown>): ExceptionRecord {
  return {
    id: String(r.id),
    runId: String(r.run_id),
    excRef: String(r.exc_ref),
    ruleCode: String(r.rule_code),
    severity: String(r.severity) as Severity,
    category: String(r.category),
    title: String(r.title),
    description: String(r.description),
    dollarExposure: toNum(r.dollar_exposure),
    citedRowIds: toJson<string[]>(r.cited_row_ids, []),
    metadata: toJson<Record<string, unknown>>(r.metadata_json, {}),
    status: String(r.status) as ExceptionStatus,
    reviewerNote: r.reviewer_note ? String(r.reviewer_note) : null,
    reviewedAt: r.reviewed_at ? toIsoTimestamp(r.reviewed_at) : null,
    createdAt: toIsoTimestamp(r.created_at),
  };
}

function mapBrief(r: Record<string, unknown>): ClientBriefRecord {
  return {
    id: String(r.id),
    runId: String(r.run_id),
    version: toNum(r.version, 1),
    aiProvider: String(r.ai_provider) as AiMode,
    signals: toJson<ExecutiveSignal[]>(r.signals_json, []),
    emailSubject: String(r.email_subject),
    emailBody: String(r.email_body),
    checklist: toJson<ActionChecklistItem[]>(r.checklist_json, []),
    verification: toJson<GroundingReport>(r.verification_json, {
      passed: false,
      totalClaims: 0,
      verifiedClaims: 0,
      failedClaims: 0,
      claims: [],
      violations: [],
      fallbackTriggered: false,
    }),
    status: String(r.status) as BriefStatus,
    editedByHuman: Boolean(r.edited_by_human),
    reviewerNote: r.reviewer_note ? String(r.reviewer_note) : null,
    approvedAt: r.approved_at ? toIsoTimestamp(r.approved_at) : null,
    dispatchedAt: r.dispatched_at ? toIsoTimestamp(r.dispatched_at) : null,
    createdAt: toIsoTimestamp(r.created_at),
  };
}

function mapAuditEvent(r: Record<string, unknown>): AuditEventRecord {
  return {
    id: String(r.id),
    runId: r.run_id ? String(r.run_id) : null,
    action: String(r.action),
    entityType: String(r.entity_type),
    entityId: String(r.entity_id),
    actor: String(r.actor ?? "system"),
    payload: toJson<Record<string, unknown>>(r.payload_json, {}),
    payloadSha256: String(r.payload_sha256),
    createdAt: toIsoTimestamp(r.created_at),
  };
}

function mapWebhookDelivery(r: Record<string, unknown>): WebhookDeliveryRecord {
  return {
    id: String(r.id),
    runId: r.run_id ? String(r.run_id) : null,
    briefId: r.brief_id ? String(r.brief_id) : null,
    targetUrl: String(r.target_url),
    direction: String(r.direction),
    httpStatus: toNullableNum(r.http_status),
    payload: toJson<Record<string, unknown>>(r.payload_json, {}),
    payloadSha256: String(r.payload_sha256),
    responsePreview: r.response_preview ? String(r.response_preview) : null,
    createdAt: toIsoTimestamp(r.created_at),
  };
}

export async function getCloseRunDetail(
  db: DbClient,
  runId: string,
  aiProvider: AiProviderInfo
): Promise<CloseRunDetail | null> {
  const runRows = await db.query<Record<string, unknown>>(
    `SELECT * FROM close_runs WHERE id = $1`,
    [runId]
  );
  if (runRows.length === 0) return null;
  const run = mapCloseRun(runRows[0]);

  const [
    views,
    bankRows,
    stripeRows,
    apRows,
    arRows,
    matchRows,
    excRows,
    briefRows,
    auditRows,
    webhookRows,
  ] = await Promise.all([
    queryAnalyticsViews(db, runId),
    db.query<Record<string, unknown>>(
      `SELECT * FROM bank_transactions WHERE run_id = $1 ORDER BY tx_date ASC, row_ref ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM stripe_payouts WHERE run_id = $1 ORDER BY created_date ASC, row_ref ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM invoices_ap WHERE run_id = $1 ORDER BY bill_date ASC, row_ref ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM invoices_ar WHERE run_id = $1 ORDER BY issue_date ASC, row_ref ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT rm.*, sp.payout_id AS stripe_payout_code, sp.created_date AS stripe_created_date,
              sp.arrival_date AS stripe_arrival_date, bt.tx_date AS bank_tx_date,
              bt.sanitized_description AS bank_description
       FROM reconciliation_matches rm
       LEFT JOIN stripe_payouts sp ON sp.id = rm.stripe_payout_id
       LEFT JOIN bank_transactions bt ON bt.id = rm.bank_tx_id
       WHERE rm.run_id = $1
       ORDER BY COALESCE(sp.created_date, bt.tx_date) ASC, rm.id ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM exceptions WHERE run_id = $1 ORDER BY exc_ref ASC`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM client_briefs WHERE run_id = $1 ORDER BY version DESC, created_at DESC LIMIT 1`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM audit_events WHERE run_id = $1 OR run_id IS NULL ORDER BY created_at DESC LIMIT 120`,
      [runId]
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM webhook_deliveries WHERE run_id = $1 OR run_id IS NULL ORDER BY created_at DESC LIMIT 40`,
      [runId]
    ),
  ]);

  const exceptions = excRows.map(mapException);
  const brief = briefRows.length > 0 ? mapBrief(briefRows[0]) : null;

  // Build lookup map so clicking any row citation anywhere in UI shows exact persisted row
  const rowLookup: Record<string, LedgerRowPreview> = {};

  for (const b of bankRows) {
    const ref = String(b.row_ref);
    rowLookup[ref] = {
      rowRef: ref,
      table: "bank_transactions",
      title: String(b.sanitized_description),
      subtitle: String(b.sanitized_memo || b.category || "Bank Transaction"),
      amount: toNum(b.amount),
      date: toIsoDate(b.tx_date),
      status: Boolean(b.injection_detected) ? "quarantined" : String(b.category),
      injectionDetected: Boolean(b.injection_detected),
      fields: {
        row_ref: ref,
        tx_date: toIsoDate(b.tx_date),
        description: String(b.sanitized_description),
        amount: toNum(b.amount),
        balance: toNum(b.balance),
        memo: String(b.sanitized_memo ?? ""),
        category: String(b.category ?? ""),
        injection_detected: Boolean(b.injection_detected),
        receipt_matched_id: b.receipt_matched_id ? String(b.receipt_matched_id) : null,
      },
    };
  }

  for (const s of stripeRows) {
    const ref = String(s.row_ref);
    rowLookup[ref] = {
      rowRef: ref,
      table: "stripe_payouts",
      title: String(s.payout_id),
      subtitle: `Stripe Payout (${String(s.status)})`,
      amount: toNum(s.net_amount),
      date: toIsoDate(s.created_date),
      status: String(s.status),
      fields: {
        row_ref: ref,
        payout_id: String(s.payout_id),
        created_date: toIsoDate(s.created_date),
        arrival_date: toIsoDate(s.arrival_date),
        gross_amount: toNum(s.gross_amount),
        fee_amount: toNum(s.fee_amount),
        net_amount: toNum(s.net_amount),
        status: String(s.status),
      },
    };
  }

  for (const a of apRows) {
    const ref = String(a.row_ref);
    rowLookup[ref] = {
      rowRef: ref,
      table: "invoices_ap",
      title: String(a.sanitized_vendor),
      subtitle: `${String(a.bill_id)} · ${String(a.category)}`,
      amount: toNum(a.total),
      date: toIsoDate(a.bill_date),
      status: Boolean(a.receipt_attached) ? "receipt_attached" : "missing_receipt",
      injectionDetected: Boolean(a.injection_detected),
      fields: {
        row_ref: ref,
        bill_id: String(a.bill_id),
        vendor: String(a.sanitized_vendor),
        bill_date: toIsoDate(a.bill_date),
        due_date: toIsoDate(a.due_date),
        subtotal: toNum(a.subtotal),
        tax_amount: toNum(a.tax_amount),
        total: toNum(a.total),
        tax_code: String(a.tax_code),
        category: String(a.category),
        receipt_attached: Boolean(a.receipt_attached),
        memo: String(a.sanitized_memo ?? ""),
        injection_detected: Boolean(a.injection_detected),
      },
    };
  }

  for (const ar of arRows) {
    const ref = String(ar.row_ref);
    rowLookup[ref] = {
      rowRef: ref,
      table: "invoices_ar",
      title: String(ar.sanitized_customer),
      subtitle: `${String(ar.invoice_id)} · Due ${toIsoDate(ar.due_date)}`,
      amount: toNum(ar.amount),
      date: toIsoDate(ar.issue_date),
      status: String(ar.status),
      injectionDetected: Boolean(ar.injection_detected),
      fields: {
        row_ref: ref,
        invoice_id: String(ar.invoice_id),
        customer: String(ar.sanitized_customer),
        issue_date: toIsoDate(ar.issue_date),
        due_date: toIsoDate(ar.due_date),
        amount: toNum(ar.amount),
        status: String(ar.status),
        paid_date: ar.paid_date ? toIsoDate(ar.paid_date) : null,
        injection_detected: Boolean(ar.injection_detected),
      },
    };
  }

  for (const ex of exceptions) {
    rowLookup[ex.excRef] = {
      rowRef: ex.excRef,
      table: "exceptions",
      title: ex.title,
      subtitle: `${ex.ruleCode} · ${ex.severity.toUpperCase()}`,
      amount: ex.dollarExposure,
      date: run.asOfDate,
      status: ex.status,
      fields: {
        exc_ref: ex.excRef,
        rule_code: ex.ruleCode,
        severity: ex.severity,
        category: ex.category,
        dollar_exposure: ex.dollarExposure,
        status: ex.status,
        cited_row_ids: ex.citedRowIds.join(", "),
      },
    };
  }

  const parsedViews = getParsedAnalyticsViews();
  const viewRowCounts: Record<string, number> = {
    v_monthly_pnl: views.monthlyPnl.length,
    v_cash_build_burn: views.cashBuildBurn.length,
    v_ar_aging_summary: views.arAging.length,
    v_exception_summary: views.exceptionSummary.length,
  };

  for (const v of parsedViews) {
    rowLookup[`SQL:${v.name}`] = {
      rowRef: `SQL:${v.name}`,
      table: "sql_view",
      title: v.title,
      subtitle: `PostgreSQL View · ${viewRowCounts[v.name] ?? 0} rows`,
      amount: null,
      date: run.asOfDate,
      status: "live_view",
      fields: {
        view_name: v.name,
        row_count: viewRowCounts[v.name] ?? 0,
        db_engine: db.label,
        description: v.description,
      },
    };
  }

  const sqlViews: SqlViewDefinition[] = parsedViews.map((v) => ({
    ...v,
    rowCount: viewRowCounts[v.name] ?? 0,
  }));

  // Dynamically recompute open exception exposure for accuracy after HITL decisions
  const openExceptions = exceptions.filter((e) => e.status !== "dismissed");
  run.stats.openExceptionCount = openExceptions.length;
  run.stats.openExceptionExposure = Number(
    openExceptions.reduce((sum, e) => sum + e.dollarExposure, 0).toFixed(2)
  );

  return {
    run,
    views,
    matches: matchRows.map((r) => ({
      id: String(r.id),
      runId: String(r.run_id),
      stripePayoutId: r.stripe_payout_id ? String(r.stripe_payout_id) : null,
      stripeRowRef: r.stripe_row_ref ? String(r.stripe_row_ref) : null,
      stripePayoutCode: r.stripe_payout_code ? String(r.stripe_payout_code) : null,
      stripeCreatedDate: r.stripe_created_date ? toIsoDate(r.stripe_created_date) : null,
      stripeArrivalDate: r.stripe_arrival_date ? toIsoDate(r.stripe_arrival_date) : null,
      bankTxId: r.bank_tx_id ? String(r.bank_tx_id) : null,
      bankRowRef: r.bank_row_ref ? String(r.bank_row_ref) : null,
      bankTxDate: r.bank_tx_date ? toIsoDate(r.bank_tx_date) : null,
      bankDescription: r.bank_description ? String(r.bank_description) : null,
      matchType: String(r.match_type) as ReconciliationMatchRecord["matchType"],
      grossAmount: toNum(r.gross_amount),
      feeAmount: toNum(r.fee_amount),
      netAmount: toNum(r.net_amount),
      bankAmount: toNum(r.bank_amount),
      lagCalendarDays: toNullableNum(r.lag_calendar_days),
      lagBusinessDays: toNullableNum(r.lag_business_days),
      confidence: toNum(r.confidence, 1),
      explanation: String(r.explanation),
    })),
    exceptions,
    brief,
    rowLookup,
    auditEvents: auditRows.map(mapAuditEvent),
    webhookDeliveries: webhookRows.map(mapWebhookDelivery),
    sqlViews,
    sqlViewsDdl: getAnalyticsViewsSql(),
    dbMode: db.mode,
    dbLabel: db.label,
    aiProvider,
  };
}

export async function updateExceptionStatus(
  db: DbClient,
  exceptionId: string,
  action: "approve" | "dismiss",
  reviewerNote: string
): Promise<{ exception: ExceptionRecord; openExceptionCount: number; openExceptionExposure: number } | null> {
  const existing = await db.query<Record<string, unknown>>(
    `SELECT * FROM exceptions WHERE id = $1`,
    [exceptionId]
  );
  if (existing.length === 0) return null;

  const newStatus: ExceptionStatus = action === "approve" ? "approved" : "dismissed";
  const now = new Date().toISOString();

  await db.query(
    `UPDATE exceptions SET status = $1, reviewer_note = $2, reviewed_at = $3 WHERE id = $4`,
    [newStatus, reviewerNote, now, exceptionId]
  );

  const updatedRows = await db.query<Record<string, unknown>>(
    `SELECT * FROM exceptions WHERE id = $1`,
    [exceptionId]
  );
  const exc = mapException(updatedRows[0]);

  await recordAuditEvent(db, {
    runId: exc.runId,
    action: action === "approve" ? "EXCEPTION_APPROVED" : "EXCEPTION_DISMISSED",
    entityType: "exception",
    entityId: exc.excRef,
    actor: "reviewer",
    payload: {
      exceptionId: exc.id,
      ruleCode: exc.ruleCode,
      previousStatus: String(existing[0].status),
      newStatus,
      reviewerNote,
      dollarExposure: exc.dollarExposure,
    },
  });

  const openRows = await db.query<Record<string, unknown>>(
    `SELECT COUNT(*)::INT AS cnt, COALESCE(SUM(dollar_exposure), 0)::NUMERIC(14,2) AS exp
     FROM exceptions WHERE run_id = $1 AND status <> 'dismissed'`,
    [exc.runId]
  );

  return {
    exception: exc,
    openExceptionCount: toNum(openRows[0]?.cnt),
    openExceptionExposure: toNum(openRows[0]?.exp),
  };
}

export async function recordWebhookDelivery(
  db: DbClient,
  input: {
    runId: string | null;
    briefId: string | null;
    targetUrl: string;
    direction: "outbound" | "sink_received";
    httpStatus: number | null;
    payload: Record<string, unknown>;
    responsePreview?: string | null;
  }
): Promise<WebhookDeliveryRecord> {
  const id = createId("wh");
  const payloadSha256 = sha256Payload(input.payload);

  await db.query(
    `INSERT INTO webhook_deliveries
       (id, run_id, brief_id, target_url, direction, http_status, payload_json, payload_sha256, response_preview)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
    [
      id,
      input.runId,
      input.briefId,
      input.targetUrl,
      input.direction,
      input.httpStatus,
      JSON.stringify(input.payload),
      payloadSha256,
      input.responsePreview ?? null,
    ]
  );

  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM webhook_deliveries WHERE id = $1`,
    [id]
  );
  return mapWebhookDelivery(rows[0]);
}

export async function listWebhookDeliveries(
  db: DbClient,
  runId?: string
): Promise<WebhookDeliveryRecord[]> {
  const rows = runId
    ? await db.query<Record<string, unknown>>(
        `SELECT * FROM webhook_deliveries WHERE run_id = $1 OR run_id IS NULL ORDER BY created_at DESC LIMIT 50`,
        [runId]
      )
    : await db.query<Record<string, unknown>>(
        `SELECT * FROM webhook_deliveries ORDER BY created_at DESC LIMIT 50`
      );
  return rows.map(mapWebhookDelivery);
}

export async function saveEvalRun(
  db: DbClient,
  evalInput: Omit<EvalRunRecord, "id" | "createdAt">
): Promise<EvalRunRecord> {
  const id = createId("eval");
  await db.query(
    `INSERT INTO eval_runs
       (id, suite_version, total_cases, passed_cases, precision_score, recall_score, f1_score,
        grounding_pass_rate, injection_block_rate, median_latency_ms, estimated_cost_usd,
        ai_provider, results_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)`,
    [
      id,
      evalInput.suiteVersion,
      evalInput.totalCases,
      evalInput.passedCases,
      evalInput.precisionScore,
      evalInput.recallScore,
      evalInput.f1Score,
      evalInput.groundingPassRate,
      evalInput.injectionBlockRate,
      evalInput.medianLatencyMs,
      evalInput.estimatedCostUsd,
      evalInput.aiProvider,
      JSON.stringify(evalInput.results),
    ]
  );

  await recordAuditEvent(db, {
    runId: null,
    action: "EVAL_RUN_COMPLETED",
    entityType: "eval_run",
    entityId: id,
    actor: "eval-runner",
    payload: {
      suiteVersion: evalInput.suiteVersion,
      totalCases: evalInput.totalCases,
      passedCases: evalInput.passedCases,
      precisionScore: evalInput.precisionScore,
      recallScore: evalInput.recallScore,
      f1Score: evalInput.f1Score,
      groundingPassRate: evalInput.groundingPassRate,
      injectionBlockRate: evalInput.injectionBlockRate,
    },
  });

  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM eval_runs WHERE id = $1`,
    [id]
  );
  return mapEvalRun(rows[0]);
}

function mapEvalRun(r: Record<string, unknown>): EvalRunRecord {
  return {
    id: String(r.id),
    suiteVersion: String(r.suite_version),
    totalCases: toNum(r.total_cases),
    passedCases: toNum(r.passed_cases),
    precisionScore: toNum(r.precision_score),
    recallScore: toNum(r.recall_score),
    f1Score: toNum(r.f1_score),
    groundingPassRate: toNum(r.grounding_pass_rate),
    injectionBlockRate: toNum(r.injection_block_rate),
    medianLatencyMs: toNum(r.median_latency_ms),
    estimatedCostUsd: toNum(r.estimated_cost_usd),
    aiProvider: String(r.ai_provider) as AiMode,
    results: toJson<EvalCaseResult[]>(r.results_json, []),
    createdAt: toIsoTimestamp(r.created_at),
  };
}

export async function listEvalRuns(db: DbClient): Promise<EvalRunRecord[]> {
  const rows = await db.query<Record<string, unknown>>(
    `SELECT * FROM eval_runs ORDER BY created_at DESC LIMIT 20`
  );
  return rows.map(mapEvalRun);
}
