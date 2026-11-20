import type { DbClient } from "./db/client";
import { recordAuditEvent } from "./db/audit";
import { queryAnalyticsViews } from "./db/repository";
import { parseLedgerCsvBundle } from "./reconcile/csv-parser";
import { reconcileStripeAndBank } from "./reconcile/stripe-matcher";
import {
  runDeterministicAnomalyRules,
  sortAndNumberExceptions,
} from "./reconcile/anomaly-rules";
import { generateVerifiedClientBrief } from "./ai/brief-generator";
import { round2 } from "./reconcile/money";
import { createId, DEFAULT_RUN_CONFIG, type RunConfig, type RunStats } from "./types";

export interface RunPipelineInput {
  companyName: string;
  datasetKey: string;
  periodLabel: string;
  asOfDate: string;
  province?: string;
  currency?: string;
  bankCsv: string;
  stripeCsv: string;
  apCsv: string;
  arCsv: string;
  config?: Partial<RunConfig>;
  actor?: string;
}

export interface RunPipelineResult {
  runId: string;
  briefId: string;
  stats: RunStats;
  exceptionRuleCodes: string[];
  groundingPassed: boolean;
  injectionQuarantinedCount: number;
  malformedCount: number;
  aiMode: string;
}

export async function runPreClosePipeline(
  db: DbClient,
  input: RunPipelineInput
): Promise<RunPipelineResult> {
  const startedAt = Date.now();
  const runId = createId("run");
  const config: RunConfig = { ...DEFAULT_RUN_CONFIG, ...(input.config ?? {}) };
  const province = input.province ?? "NL";
  const currency = input.currency ?? "CAD";

  // STAGE A: Parse, Zod-validate, sanitize untrusted text, assign stable row_refs
  const parsed = parseLedgerCsvBundle({
    bankCsv: input.bankCsv,
    stripeCsv: input.stripeCsv,
    apCsv: input.apCsv,
    arCsv: input.arCsv,
  });

  // Insert close_runs shell first so foreign keys and SQL views work cleanly
  await db.query(
    `INSERT INTO close_runs
       (id, company_name, dataset_key, period_label, as_of_date, currency, province, status, config_json, stats_json, ai_provider)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)`,
    [
      runId,
      input.companyName,
      input.datasetKey,
      input.periodLabel,
      input.asOfDate,
      currency,
      province,
      "pending_review",
      JSON.stringify(config),
      JSON.stringify({}),
      "deterministic",
    ]
  );

  const bankIdByRef = new Map<string, string>();
  for (const b of parsed.bank) {
    const id = createId("bnk");
    bankIdByRef.set(b.rowRef, id);
    await db.query(
      `INSERT INTO bank_transactions
         (id, run_id, row_ref, tx_date, description, amount, balance, memo, category,
          sanitized_description, sanitized_memo, injection_detected)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        runId,
        b.rowRef,
        b.date,
        b.description,
        b.amount,
        b.balance,
        b.memo,
        b.category,
        b.sanitizedDescription,
        b.sanitizedMemo,
        b.injectionDetected,
      ]
    );
  }

  const stripeIdByRef = new Map<string, string>();
  for (const s of parsed.stripe) {
    const id = createId("str");
    stripeIdByRef.set(s.rowRef, id);
    await db.query(
      `INSERT INTO stripe_payouts
         (id, run_id, row_ref, payout_id, created_date, arrival_date, gross_amount, fee_amount, net_amount, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        runId,
        s.rowRef,
        s.payoutId,
        s.createdDate,
        s.arrivalDate,
        s.grossAmount,
        s.feeAmount,
        s.netAmount,
        s.status,
      ]
    );
  }

  for (const a of parsed.ap) {
    await db.query(
      `INSERT INTO invoices_ap
         (id, run_id, row_ref, bill_id, vendor, bill_date, due_date, subtotal, tax_amount, total,
          tax_code, category, receipt_attached, memo, sanitized_vendor, sanitized_memo, injection_detected)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        createId("ap"),
        runId,
        a.rowRef,
        a.billId,
        a.vendor,
        a.billDate,
        a.dueDate,
        a.subtotal,
        a.taxAmount,
        a.total,
        a.taxCode,
        a.category,
        a.receiptAttached,
        a.memo,
        a.sanitizedVendor,
        a.sanitizedMemo,
        a.injectionDetected,
      ]
    );
  }

  for (const ar of parsed.ar) {
    await db.query(
      `INSERT INTO invoices_ar
         (id, run_id, row_ref, invoice_id, customer, issue_date, due_date, amount, status, paid_date,
          sanitized_customer, injection_detected)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        createId("ar"),
        runId,
        ar.rowRef,
        ar.invoiceId,
        ar.customer,
        ar.issueDate,
        ar.dueDate,
        ar.amount,
        ar.status,
        ar.paidDate,
        ar.sanitizedCustomer,
        ar.injectionDetected,
      ]
    );
  }

  // Stage B: Deterministic reconciliation matcher and exception rules
  const recon = reconcileStripeAndBank(parsed.stripe, parsed.bank, parsed.ar, config);
  const ruleExceptions = runDeterministicAnomalyRules({
    asOfDate: input.asOfDate,
    bank: parsed.bank,
    stripe: parsed.stripe,
    ap: parsed.ap,
    ar: parsed.ar,
    malformedRows: parsed.malformedRows,
    config,
  });
  const allExceptions = sortAndNumberExceptions([...recon.exceptions, ...ruleExceptions]);

  for (const m of recon.matches) {
    await db.query(
      `INSERT INTO reconciliation_matches
         (id, run_id, stripe_payout_id, stripe_row_ref, bank_tx_id, bank_row_ref, match_type,
          gross_amount, fee_amount, net_amount, bank_amount, lag_calendar_days, lag_business_days,
          confidence, explanation)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        createId("mtc"),
        runId,
        m.stripeRowRef ? stripeIdByRef.get(m.stripeRowRef) ?? null : null,
        m.stripeRowRef,
        m.bankRowRef ? bankIdByRef.get(m.bankRowRef) ?? null : null,
        m.bankRowRef,
        m.matchType,
        m.grossAmount,
        m.feeAmount,
        m.netAmount,
        m.bankAmount,
        m.lagCalendarDays,
        m.lagBusinessDays,
        m.confidence,
        m.explanation,
      ]
    );
  }

  for (const exc of allExceptions) {
    await db.query(
      `INSERT INTO exceptions
         (id, run_id, exc_ref, rule_code, severity, category, title, description,
          dollar_exposure, cited_row_ids, metadata_json, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, 'pending_review')`,
      [
        createId("exc"),
        runId,
        exc.excRef,
        exc.ruleCode,
        exc.severity,
        exc.category,
        exc.title,
        exc.description,
        exc.dollarExposure,
        JSON.stringify(exc.citedRowIds),
        JSON.stringify(exc.metadata),
      ]
    );
  }

  // Query live PostgreSQL/PGlite SQL Analytics Views
  const views = await queryAnalyticsViews(db, runId);

  const arOver45Rows = views.arAging.filter((r) => r.isHighRisk);
  const arOver45Total = round2(arOver45Rows.reduce((s, r) => s + r.totalAmount, 0));
  const arOver45Count = arOver45Rows.reduce((s, r) => s + r.invoiceCount, 0);

  const totalRevenue = round2(views.monthlyPnl.reduce((s, r) => s + r.revenue, 0));
  const totalOpex = round2(views.monthlyPnl.reduce((s, r) => s + r.opex, 0));
  const totalCogs = round2(views.monthlyPnl.reduce((s, r) => s + r.cogs, 0));
  const netCashFlow = round2(views.cashBuildBurn.reduce((s, r) => s + r.netCashFlow, 0));
  const lastCash = views.cashBuildBurn[views.cashBuildBurn.length - 1];
  const endingCashBalance = lastCash ? round2(lastCash.endingBalance) : 0;

  const activeStripe = parsed.stripe.filter((s) => s.status !== "failed");
  const stripeGrossTotal = round2(activeStripe.reduce((s, r) => s + r.grossAmount, 0));
  const stripeFeeTotal = round2(activeStripe.reduce((s, r) => s + r.feeAmount, 0));
  const stripeNetTotal = round2(activeStripe.reduce((s, r) => s + r.netAmount, 0));

  const injectionQuarantinedCount = allExceptions.filter(
    (e) => e.ruleCode === "PROMPT_INJECTION_QUARANTINED"
  ).length;
  const openExceptionExposure = round2(allExceptions.reduce((s, e) => s + e.dollarExposure, 0));

  const stats: RunStats = {
    bankCount: parsed.bank.length,
    stripeCount: parsed.stripe.length,
    apCount: parsed.ap.length,
    arCount: parsed.ar.length,
    totalRowsScreened:
      parsed.bank.length + parsed.stripe.length + parsed.ap.length + parsed.ar.length,
    matchedStripeCount: recon.matchedStripeCount,
    unmatchedStripeCount: recon.unmatchedStripeCount,
    exceptionCount: allExceptions.length,
    openExceptionCount: allExceptions.length,
    openExceptionExposure,
    arOver45Total,
    arOver45Count,
    injectionQuarantinedCount,
    malformedRowCount: parsed.malformedRows.length,
    pipelineLatencyMs: Date.now() - startedAt,
    totalRevenue,
    totalOpex,
    totalCogs,
    netCashFlow,
    endingCashBalance,
    stripeGrossTotal,
    stripeFeeTotal,
    stripeNetTotal,
  };

  // STAGE C: Grounded client brief + programmatic numeric grounding verifier
  const generated = await generateVerifiedClientBrief(input.companyName, input.periodLabel, {
    asOfDate: input.asOfDate,
    config,
    stats,
    bank: parsed.bank,
    stripe: parsed.stripe,
    ap: parsed.ap,
    ar: parsed.ar,
    matches: recon.matches,
    exceptions: allExceptions,
    views,
  });

  stats.pipelineLatencyMs = Date.now() - startedAt;

  const briefId = createId("brf");
  await db.query(
    `INSERT INTO client_briefs
       (id, run_id, version, ai_provider, signals_json, email_subject, email_body,
        checklist_json, verification_json, status)
     VALUES ($1, $2, 1, $3, $4::jsonb, $5, $6, $7::jsonb, $8::jsonb, 'pending_review')`,
    [
      briefId,
      runId,
      generated.provider.mode,
      JSON.stringify(generated.draft.executive_signals),
      generated.draft.email_subject,
      generated.draft.email_body,
      JSON.stringify(generated.draft.action_checklist),
      JSON.stringify(generated.verification),
    ]
  );

  await db.query(
    `UPDATE close_runs SET stats_json = $1::jsonb, ai_provider = $2, updated_at = NOW() WHERE id = $3`,
    [JSON.stringify(stats), generated.provider.mode, runId]
  );

  // Append-only audit events
  await recordAuditEvent(db, {
    runId,
    action: "PIPELINE_RUN_COMPLETED",
    entityType: "close_run",
    entityId: runId,
    actor: input.actor ?? "pipeline",
    payload: {
      companyName: input.companyName,
      datasetKey: input.datasetKey,
      periodLabel: input.periodLabel,
      totalRowsScreened: stats.totalRowsScreened,
      matchedStripeCount: stats.matchedStripeCount,
      exceptionCount: stats.exceptionCount,
      openExceptionExposure: stats.openExceptionExposure,
      groundingVerifiedClaims: generated.verification.verifiedClaims,
      groundingTotalClaims: generated.verification.totalClaims,
      groundingPassed: generated.verification.passed,
      aiProvider: generated.provider.mode,
      latencyMs: stats.pipelineLatencyMs,
    },
  });

  if (generated.auditFallbackEvent) {
    await recordAuditEvent(db, {
      runId,
      action: "VERIFIER_VIOLATION_FALLBACK",
      entityType: "client_brief",
      entityId: briefId,
      actor: "verifier",
      payload: {
        reason: generated.auditFallbackEvent.reason,
        violationCount: generated.auditFallbackEvent.violations.length,
        violations: generated.auditFallbackEvent.violations.slice(0, 10),
      },
    });
  }

  return {
    runId,
    briefId,
    stats,
    exceptionRuleCodes: allExceptions.map((e) => e.ruleCode),
    groundingPassed: generated.verification.passed,
    injectionQuarantinedCount,
    malformedCount: parsed.malformedRows.length,
    aiMode: generated.provider.mode,
  };
}
