import type { ParsedArRow, ParsedBankRow, ParsedStripeRow } from "./csv-parser";
import { businessDaysBetween, calendarDaysBetween } from "./dates";
import { centsDiff, formatCAD, fromCents, toCents } from "./money";
import type { RunConfig, Severity } from "@/lib/types";

export interface MatchCandidate {
  stripeRowRef: string | null;
  bankRowRef: string | null;
  matchType: "exact_lag" | "fee_mismatch" | "unmatched_stripe" | "unexplained_bank";
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  bankAmount: number;
  lagCalendarDays: number | null;
  lagBusinessDays: number | null;
  confidence: number;
  explanation: string;
}

export interface DraftException {
  ruleCode: string;
  severity: Severity;
  category: string;
  title: string;
  description: string;
  dollarExposure: number;
  citedRowIds: string[];
  metadata: Record<string, unknown>;
}

export interface StripeReconciliationResult {
  matches: MatchCandidate[];
  exceptions: DraftException[];
  matchedStripeCount: number;
  unmatchedStripeCount: number;
}

const KNOWN_RECURRING_BANK_RE = /\b(payroll|rent|lease|realty|utility|utilities|power|cra\b|hst\b|tax\b|bank\s*fee|account\s*fee|wire\s*fee|green\s*coffee|refund|marketing)\b/i;

export function reconcileStripeAndBank(
  stripeRows: ParsedStripeRow[],
  bankRows: ParsedBankRow[],
  arRows: ParsedArRow[],
  config: RunConfig
): StripeReconciliationResult {
  const matches: MatchCandidate[] = [];
  const exceptions: DraftException[] = [];
  const usedBankRefs = new Set<string>();

  // Pre-track bank deposits matching paid AR invoices so they are not flagged unexplained
  const paidArAmounts = arRows
    .filter((ar) => ar.status === "paid" || Boolean(ar.paidDate))
    .map((ar) => ({
      rowRef: ar.rowRef,
      invoiceId: ar.invoiceId.toLowerCase(),
      customer: ar.sanitizedCustomer.toLowerCase(),
      cents: toCents(ar.amount),
      paidDate: ar.paidDate,
    }));

  let matchedStripeCount = 0;
  let unmatchedStripeCount = 0;

  for (const s of stripeRows) {
    if (s.status === "failed" || s.status === "canceled") continue;

    const grossCents = toCents(s.grossAmount);
    const feeCents = toCents(s.feeAmount);
    const netCents = toCents(s.netAmount);
    const expectedNetCents = grossCents - feeCents;
    const feeSplitDiffCents = Math.abs(expectedNetCents - netCents);
    const hasFeeMismatch = feeSplitDiffCents > 1;

    if (hasFeeMismatch) {
      const diffDollars = fromCents(feeSplitDiffCents);
      exceptions.push({
        ruleCode: "STRIPE_FEE_MISMATCH",
        severity: "high",
        category: "reconciliation",
        title: `Stripe fee split discrepancy on ${s.payoutId}`,
        description: `Payout ${s.payoutId} reports gross ${formatCAD(s.grossAmount)} minus fee ${formatCAD(s.feeAmount)} = ${formatCAD(fromCents(expectedNetCents))}, but net payout is ${formatCAD(s.netAmount)} (${formatCAD(diffDollars)} variance).`,
        dollarExposure: diffDollars,
        citedRowIds: [s.rowRef],
        metadata: {
          payoutId: s.payoutId,
          grossAmount: s.grossAmount,
          feeAmount: s.feeAmount,
          netAmount: s.netAmount,
          expectedNet: fromCents(expectedNetCents),
          variance: diffDollars,
        },
      });
    }

    // Score candidate unmatched positive bank deposits within lag window
    const candidates = bankRows
      .filter((b) => !usedBankRefs.has(b.rowRef) && b.amount > 0)
      .map((b) => {
        const diff = centsDiff(b.amount, s.netAmount);
        if (diff > 1) return null;
        if (b.date < s.createdDate) return null;
        const lagBd = businessDaysBetween(s.createdDate, b.date);
        if (lagBd < config.minLagBusinessDays || lagBd > config.maxLagBusinessDays) return null;

        const descUpper = `${b.description} ${b.memo}`.toUpperCase();
        const mentionsPayoutId = descUpper.includes(s.payoutId.toUpperCase());
        const mentionsStripe = descUpper.includes("STRIPE");
        const arrivalDelta = Math.abs(calendarDaysBetween(s.arrivalDate, b.date));
        const score = (mentionsPayoutId ? 100 : 0) + (mentionsStripe ? 40 : 0) - arrivalDelta;
        return { bank: b, lagBd, lagCal: calendarDaysBetween(s.createdDate, b.date), score };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.score - a.score || a.lagBd - b.lagBd);

    if (candidates.length > 0) {
      const best = candidates[0];
      usedBankRefs.add(best.bank.rowRef);
      matchedStripeCount += 1;

      const explanation = hasFeeMismatch
        ? `Matched bank deposit ${formatCAD(best.bank.amount)} after ${best.lagBd} business day${best.lagBd === 1 ? "" : "s"} lag; fee split discrepancy of ${formatCAD(fromCents(feeSplitDiffCents))} flagged for review.`
        : `Gross ${formatCAD(s.grossAmount)} − fee ${formatCAD(s.feeAmount)} = net ${formatCAD(s.netAmount)} matched to bank deposit after ${best.lagBd} business day${best.lagBd === 1 ? "" : "s"} settlement lag.`;

      matches.push({
        stripeRowRef: s.rowRef,
        bankRowRef: best.bank.rowRef,
        matchType: hasFeeMismatch ? "fee_mismatch" : "exact_lag",
        grossAmount: s.grossAmount,
        feeAmount: s.feeAmount,
        netAmount: s.netAmount,
        bankAmount: best.bank.amount,
        lagCalendarDays: best.lagCal,
        lagBusinessDays: best.lagBd,
        confidence: hasFeeMismatch ? 0.85 : 1.0,
        explanation,
      });
    } else {
      unmatchedStripeCount += 1;
      matches.push({
        stripeRowRef: s.rowRef,
        bankRowRef: null,
        matchType: "unmatched_stripe",
        grossAmount: s.grossAmount,
        feeAmount: s.feeAmount,
        netAmount: s.netAmount,
        bankAmount: 0,
        lagCalendarDays: null,
        lagBusinessDays: null,
        confidence: 0,
        explanation: `No bank deposit of ${formatCAD(s.netAmount)} found within ${config.maxLagBusinessDays} business days of payout created ${s.createdDate}.`,
      });
      exceptions.push({
        ruleCode: "UNMATCHED_STRIPE_PAYOUT",
        severity: "high",
        category: "reconciliation",
        title: `Unmatched Stripe payout ${s.payoutId}`,
        description: `Stripe payout ${s.payoutId} (net ${formatCAD(s.netAmount)}, expected arrival ${s.arrivalDate}) has no matching bank deposit within the ${config.maxLagBusinessDays} business-day settlement window.`,
        dollarExposure: s.netAmount,
        citedRowIds: [s.rowRef],
        metadata: {
          payoutId: s.payoutId,
          createdDate: s.createdDate,
          arrivalDate: s.arrivalDate,
          netAmount: s.netAmount,
          maxLagBusinessDays: config.maxLagBusinessDays,
        },
      });
    }
  }

  // Detect genuinely unexplained bank inflows/outflows
  for (const b of bankRows) {
    if (usedBankRefs.has(b.rowRef)) continue;
    const absAmount = Math.abs(b.amount);
    if (absAmount < config.unexplainedBankThreshold) continue;

    const text = `${b.sanitizedDescription} ${b.sanitizedMemo} ${b.category}`;
    const explicitUnexplained = /\b(unknown|unexplained|unidentified|suspicious|unmatched\s+wire|no\s+remittance)\b/i.test(text);

    // Check if positive inflow matches a paid AR invoice
    if (b.amount > 0) {
      const bCents = toCents(b.amount);
      const matchesAr = paidArAmounts.some(
        (ar) =>
          Math.abs(ar.cents - bCents) <= 1 &&
          (text.toLowerCase().includes(ar.invoiceId) ||
            (ar.paidDate !== null && Math.abs(calendarDaysBetween(ar.paidDate, b.date)) <= 5))
      );
      if (matchesAr && !explicitUnexplained) continue;
      if (!explicitUnexplained && KNOWN_RECURRING_BANK_RE.test(text)) continue;

      if (explicitUnexplained || text.toUpperCase().includes("STRIPE")) {
        exceptions.push({
          ruleCode: "UNEXPLAINED_BANK_FLOW",
          severity: "high",
          category: "reconciliation",
          title: `Unexplained bank inflow: ${b.sanitizedDescription}`,
          description: `Bank inflow of ${formatCAD(b.amount)} on ${b.date} could not be matched to a Stripe payout or paid AR invoice.`,
          dollarExposure: absAmount,
          citedRowIds: [b.rowRef],
          metadata: { txDate: b.date, amount: b.amount, category: b.category },
        });
        matches.push({
          stripeRowRef: null,
          bankRowRef: b.rowRef,
          matchType: "unexplained_bank",
          grossAmount: 0,
          feeAmount: 0,
          netAmount: 0,
          bankAmount: b.amount,
          lagCalendarDays: null,
          lagBusinessDays: null,
          confidence: 0,
          explanation: `Unexplained bank inflow of ${formatCAD(b.amount)} on ${b.date} requires source documentation.`,
        });
      }
    } else if (explicitUnexplained) {
      exceptions.push({
        ruleCode: "UNEXPLAINED_BANK_FLOW",
        severity: "high",
        category: "reconciliation",
        title: `Unexplained bank outflow: ${b.sanitizedDescription}`,
        description: `Bank outflow of ${formatCAD(absAmount)} on ${b.date} is flagged as unexplained and lacks remittance support.`,
        dollarExposure: absAmount,
        citedRowIds: [b.rowRef],
        metadata: { txDate: b.date, amount: b.amount, category: b.category },
      });
    }
  }

  return {
    matches,
    exceptions,
    matchedStripeCount,
    unmatchedStripeCount,
  };
}
