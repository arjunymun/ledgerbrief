import type { ClientBriefDraft } from "./schemas";
import type { FactRegistryContext } from "@/lib/verifier";
import { formatCAD } from "@/lib/reconcile/money";
import type { ActionChecklistItem, ExecutiveSignal } from "@/lib/types";

function plural(n: number, singular: string, pluralWord = `${singular}s`): string {
  return n === 1 ? singular : pluralWord;
}

/**
 * Zero-hallucination deterministic brief composer.
 * Uses ONLY verified numeric facts, dates, counts, and row references from the deterministic engine & SQL views.
 */
export function composeDeterministicBrief(
  companyName: string,
  periodLabel: string,
  ctx: FactRegistryContext
): ClientBriefDraft {
  const { stats, exceptions, views, asOfDate } = ctx;
  const signals: ExecutiveSignal[] = [];
  const checklist: ActionChecklistItem[] = [];

  const overdueHigh = exceptions.filter((e) => e.ruleCode === "AR_OVERDUE_HIGH");
  const taxIssues = exceptions.filter((e) => e.ruleCode === "TAX_RATE_MISMATCH");
  const dupIssues = exceptions.filter(
    (e) => e.ruleCode === "DUPLICATE_AP_EXACT" || e.ruleCode === "DUPLICATE_AP_NEAR"
  );
  const missingReceipts = exceptions.filter((e) => e.ruleCode === "MISSING_RECEIPT");
  const unmatchedStripe = exceptions.filter((e) => e.ruleCode === "UNMATCHED_STRIPE_PAYOUT");
  const feeIssues = exceptions.filter((e) => e.ruleCode === "STRIPE_FEE_MISMATCH");
  const spikes = exceptions.filter((e) => e.ruleCode === "MOM_OPEX_SPIKE");
  const contractors = exceptions.filter((e) => e.ruleCode === "SUSPICIOUS_CONTRACTOR_ROUND");
  const injections = exceptions.filter((e) => e.ruleCode === "PROMPT_INJECTION_QUARANTINED");
  const unexplained = exceptions.filter((e) => e.ruleCode === "UNEXPLAINED_BANK_FLOW");

  // Signal 1: Risk — AR Aging >45d or Open Exception Exposure
  if (overdueHigh.length > 0) {
    signals.push({
      id: "SIG-01",
      kind: "risk",
      title: `Overdue receivables above 45 days total ${formatCAD(stats.arOver45Total)}`,
      summary: `${stats.arOver45Count} ${plural(stats.arOver45Count, "customer invoice remains", "customer invoices remain")} unpaid past 45 days as of ${asOfDate}, representing ${formatCAD(stats.arOver45Total)} of immediate cash collection risk.`,
      cited_row_ids: Array.from(
        new Set([...overdueHigh.flatMap((e) => e.citedRowIds).slice(0, 4), "SQL:v_ar_aging_summary"])
      ),
    });
    checklist.push({
      id: "CHK-01",
      priority: "high",
      owner: "Client",
      item: `Confirm collection status on ${stats.arOver45Count} ${plural(stats.arOver45Count, "overdue invoice", "overdue invoices")} totaling ${formatCAD(stats.arOver45Total)} (${overdueHigh.flatMap((e) => e.citedRowIds).slice(0, 4).join(", ")}).`,
      due_window: "Before close sign-off",
      cited_row_ids: overdueHigh.flatMap((e) => e.citedRowIds).slice(0, 4),
    });
  }

  // Signal 2: Watch — Stripe Reconciliation
  if (unmatchedStripe.length > 0 || feeIssues.length > 0) {
    const cited = [
      ...unmatchedStripe.flatMap((e) => e.citedRowIds),
      ...feeIssues.flatMap((e) => e.citedRowIds),
      "SQL:v_cash_build_burn",
    ].slice(0, 5);
    const parts: string[] = [];
    parts.push(`${stats.matchedStripeCount} ${plural(stats.matchedStripeCount, "Stripe payout", "Stripe payouts")} reconciled within the configured settlement window.`);
    if (unmatchedStripe.length > 0) {
      parts.push(
        `${unmatchedStripe.length} ${plural(unmatchedStripe.length, "payout")} (${formatCAD(unmatchedStripe.reduce((s, e) => s + e.dollarExposure, 0))}) ${plural(unmatchedStripe.length, "remains", "remain")} unmatched in bank deposits.`
      );
    }
    if (feeIssues.length > 0) {
      parts.push(
        `${feeIssues.length} ${plural(feeIssues.length, "payout shows", "payouts show")} a fee split discrepancy totaling ${formatCAD(feeIssues.reduce((s, e) => s + e.dollarExposure, 0))}.`
      );
    }
    signals.push({
      id: "SIG-02",
      kind: "watch",
      title: `Stripe settlement reconciliation review`,
      summary: parts.join(" "),
      cited_row_ids: cited,
    });
    if (unmatchedStripe.length > 0) {
      checklist.push({
        id: "CHK-02",
        priority: "high",
        owner: "Bookkeeper",
        item: `Verify deposit-in-transit timing for unmatched Stripe ${plural(unmatchedStripe.length, "payout", "payouts")} ${unmatchedStripe.map((e) => e.citedRowIds.join(", ")).join(", ")} (${formatCAD(unmatchedStripe.reduce((s, e) => s + e.dollarExposure, 0))}).`,
        due_window: "Next bank feed",
        cited_row_ids: unmatchedStripe.flatMap((e) => e.citedRowIds),
      });
    }
  } else {
    signals.push({
      id: "SIG-02",
      kind: "opportunity",
      title: `Clean Stripe settlement matching`,
      summary: `All ${stats.matchedStripeCount} ${plural(stats.matchedStripeCount, "Stripe payout", "Stripe payouts")} totaling ${formatCAD(stats.stripeNetTotal)} net reconciled cleanly against bank deposits.`,
      cited_row_ids: ["SQL:v_monthly_pnl", "SQL:v_cash_build_burn"],
    });
  }

  // Signal 3: Client Action — Tax, Duplicates, Missing Receipts, Contractors
  const apActionItems = [...taxIssues, ...dupIssues, ...missingReceipts, ...contractors, ...unexplained];
  if (apActionItems.length > 0) {
    const citedAp = Array.from(new Set(apActionItems.flatMap((e) => e.citedRowIds))).slice(0, 6);
    const bits: string[] = [];
    if (missingReceipts.length > 0) {
      bits.push(
        `${missingReceipts.length} ${plural(missingReceipts.length, "bill", "bills")} above ${formatCAD(ctx.config.missingReceiptThreshold)} ${plural(missingReceipts.length, "is missing a receipt", "are missing receipts")}`
      );
    }
    if (taxIssues.length > 0) {
      bits.push(
        `${taxIssues.length} ${plural(taxIssues.length, "bill carries a Canadian HST/GST variance", "bills carry Canadian HST/GST variances")}`
      );
    }
    if (dupIssues.length > 0) {
      bits.push(
        `${dupIssues.length} ${plural(dupIssues.length, "duplicate or near-duplicate AP item needs", "duplicate or near-duplicate AP items need")} confirmation`
      );
    }
    if (contractors.length > 0) {
      bits.push(
        `${contractors.length} ${plural(contractors.length, "round-dollar uncategorized contractor bill needs", "round-dollar uncategorized contractor bills need")} scope support`
      );
    }
    if (unexplained.length > 0) {
      bits.push(
        `${unexplained.length} ${plural(unexplained.length, "unexplained bank flow needs", "unexplained bank flows need")} remittance details`
      );
    }
    signals.push({
      id: "SIG-03",
      kind: "client_action",
      title: `AP documentation & Canadian tax review`,
      summary: `${bits.join("; ")}. Total open exception exposure stands at ${formatCAD(stats.openExceptionExposure)}.`,
      cited_row_ids: [...citedAp, "SQL:v_exception_summary"].slice(0, 6),
    });
  }

  if (taxIssues.length > 0) {
    const taxExposure = taxIssues.reduce((s, e) => s + e.dollarExposure, 0);
    checklist.push({
      id: "CHK-03",
      priority: "high",
      owner: "Bookkeeper",
      item: `Adjust HST/GST tax coding on ${taxIssues.flatMap((e) => e.citedRowIds).join(", ")} (variance exposure ${formatCAD(taxExposure)}).`,
      due_window: "Prior to HST filing",
      cited_row_ids: Array.from(new Set(taxIssues.flatMap((e) => e.citedRowIds))),
    });
  }

  if (missingReceipts.length > 0) {
    checklist.push({
      id: "CHK-04",
      priority: "medium",
      owner: "Client",
      item: `Upload missing supplier ${plural(missingReceipts.length, "receipt", "receipts")} above ${formatCAD(ctx.config.missingReceiptThreshold)} for ${missingReceipts.flatMap((e) => e.citedRowIds).join(", ")}.`,
      due_window: "Before close sign-off",
      cited_row_ids: Array.from(new Set(missingReceipts.flatMap((e) => e.citedRowIds))),
    });
  }

  if (dupIssues.length > 0) {
    checklist.push({
      id: "CHK-05",
      priority: "medium",
      owner: "Client",
      item: `Confirm whether duplicate/near-duplicate ${plural(dupIssues.length, "bill", "bills")} (${dupIssues.flatMap((e) => e.citedRowIds).slice(0, 4).join(", ")}) represent distinct services or double entry.`,
      due_window: "Before close sign-off",
      cited_row_ids: Array.from(new Set(dupIssues.flatMap((e) => e.citedRowIds))).slice(0, 4),
    });
  }

  if (unexplained.length > 0) {
    checklist.push({
      id: "CHK-06",
      priority: "medium",
      owner: "Client",
      item: `Identify remittance source for unexplained bank ${plural(unexplained.length, "flow", "flows")} ${unexplained.flatMap((e) => e.citedRowIds).join(", ")} (${formatCAD(unexplained.reduce((s, e) => s + e.dollarExposure, 0))}).`,
      due_window: "Before close sign-off",
      cited_row_ids: Array.from(new Set(unexplained.flatMap((e) => e.citedRowIds))),
    });
  }

  // Signal 4: Opportunity / Financial Performance from SQL view
  const lastPnl = views.monthlyPnl[views.monthlyPnl.length - 1];
  if (lastPnl) {
    signals.push({
      id: "SIG-04",
      kind: spikes.length > 0 ? "watch" : "opportunity",
      title: `Period close P&L & cash position`,
      summary: `Total revenue reached ${formatCAD(stats.totalRevenue)} with ending cash balance at ${formatCAD(stats.endingCashBalance)}. Latest month (${lastPnl.month}) recorded revenue of ${formatCAD(lastPnl.revenue)} and OpEx of ${formatCAD(lastPnl.opex)} (${lastPnl.netMarginPct.toFixed(2)}% net margin).`,
      cited_row_ids: ["SQL:v_monthly_pnl", "SQL:v_cash_build_burn"],
    });
  }

  // Security note if prompt injections were quarantined
  if (injections.length > 0) {
    signals.push({
      id: "SIG-05",
      kind: "watch",
      title: `Untrusted text instructions quarantined`,
      summary: `${injections.length} embedded prompt-injection ${plural(injections.length, "attempt", "attempts")} inside ledger memos or vendor labels (${injections.flatMap((e) => e.citedRowIds).join(", ")}) ${plural(injections.length, "was", "were")} quarantined before analysis. All figures remain unchanged.`,
      cited_row_ids: Array.from(new Set(injections.flatMap((e) => e.citedRowIds))),
    });
  }

  // Ensure at least one checklist item always exists
  if (checklist.length === 0) {
    checklist.push({
      id: "CHK-01",
      priority: "low",
      owner: "Controller",
      item: `Complete final controller review on ${stats.totalRowsScreened} screened ledger ${plural(stats.totalRowsScreened, "row", "rows")} and sign off on ${periodLabel}.`,
      due_window: "Before close sign-off",
      cited_row_ids: ["SQL:v_monthly_pnl", "SQL:v_cash_build_burn"],
    });
  }

  // Plain-English Client Review Email (strictly grounded numbers only)
  const bulletLines: string[] = [];
  if (overdueHigh.length > 0) {
    bulletLines.push(
      `• Overdue customer invoices (>45 days): ${stats.arOver45Count} ${plural(stats.arOver45Count, "invoice", "invoices")} totaling ${formatCAD(stats.arOver45Total)} ${plural(stats.arOver45Count, "requires", "require")} collection confirmation (${overdueHigh.flatMap((e) => e.citedRowIds).slice(0, 4).join(", ")}).`
    );
  }
  if (missingReceipts.length > 0) {
    bulletLines.push(
      `• Missing receipts above ${formatCAD(ctx.config.missingReceiptThreshold)}: Please upload PDF/photo copies for ${missingReceipts.length} ${plural(missingReceipts.length, "bill", "bills")} (${missingReceipts.flatMap((e) => e.citedRowIds).join(", ")}).`
    );
  }
  if (taxIssues.length > 0) {
    bulletLines.push(
      `• Canadian HST/GST review: ${taxIssues.length} ${plural(taxIssues.length, "bill shows", "bills show")} tax calculation differences (${taxIssues.flatMap((e) => e.citedRowIds).join(", ")}).`
    );
  }
  if (dupIssues.length > 0) {
    bulletLines.push(
      `• Potential duplicate bills: Please confirm ${dupIssues.length} flagged vendor ${plural(dupIssues.length, "entry", "entries")} (${dupIssues.flatMap((e) => e.citedRowIds).slice(0, 4).join(", ")}).`
    );
  }
  if (unmatchedStripe.length > 0) {
    bulletLines.push(
      `• Stripe payout in transit: ${plural(unmatchedStripe.length, "Payout", "Payouts")} ${unmatchedStripe.flatMap((e) => e.citedRowIds).join(", ")} (${formatCAD(unmatchedStripe.reduce((s, e) => s + e.dollarExposure, 0))}) ${plural(unmatchedStripe.length, "has", "have")} not yet cleared the bank statement as of ${asOfDate}.`
    );
  }
  if (contractors.length > 0) {
    bulletLines.push(
      `• Uncategorized contractor charge: Please share scope details and invoice support for ${contractors.flatMap((e) => e.citedRowIds).join(", ")} (${formatCAD(contractors.reduce((s, e) => s + e.dollarExposure, 0))}).`
    );
  }
  if (unexplained.length > 0) {
    bulletLines.push(
      `• Unexplained bank entry: Please identify the source of ${unexplained.flatMap((e) => e.citedRowIds).join(", ")} (${formatCAD(unexplained.reduce((s, e) => s + e.dollarExposure, 0))}).`
    );
  }
  if (bulletLines.length === 0) {
    bulletLines.push(
      `• All ${stats.matchedStripeCount} ${plural(stats.matchedStripeCount, "Stripe payout", "Stripe payouts")} reconciled cleanly and no blocking documentation issues remain open.`
    );
  }

  const emailSubject = `${companyName} — ${periodLabel} Pre-Close Review (${stats.openExceptionCount} ${plural(stats.openExceptionCount, "item", "items")})`;
  const emailBody = [
    `Hi ${companyName} team,`,
    ``,
    `We completed the pre-close review for ${periodLabel} anchored as of ${asOfDate}, screening ${stats.totalRowsScreened} ${plural(stats.totalRowsScreened, "row", "rows")} across bank activity, Stripe payouts, vendor bills, and customer invoices.`,
    ``,
    `Period snapshot (CAD):`,
    `• Revenue: ${formatCAD(stats.totalRevenue)} | OpEx: ${formatCAD(stats.totalOpex)} | Ending bank balance: ${formatCAD(stats.endingCashBalance)}`,
    `• Stripe settlements matched: ${stats.matchedStripeCount} ${plural(stats.matchedStripeCount, "payout", "payouts")} (${formatCAD(stats.stripeNetTotal)} net)`,
    `• Open items flagged for review: ${stats.openExceptionCount} ${plural(stats.openExceptionCount, "exception", "exceptions")} (${formatCAD(stats.openExceptionExposure)} total exposure)`,
    ``,
    `Items requiring your input before we finalize the close:`,
    ...bulletLines,
    ``,
    `Please reply directly with the missing receipts or confirmations so we can finalize books cleanly before close sign-off.`,
    ``,
    `Best regards,`,
    `Pre-Close Accounting Team (via LedgerBrief)`,
  ].join("\n");

  return {
    executive_signals: signals,
    email_subject: emailSubject,
    email_body: emailBody,
    action_checklist: checklist,
  };
}
