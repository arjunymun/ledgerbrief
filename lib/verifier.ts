import type { ClientBriefDraft } from "./ai/schemas";
import type { ParsedApRow, ParsedArRow, ParsedBankRow, ParsedStripeRow } from "./reconcile/csv-parser";
import type { AnalyticsViewsResult } from "./db/repository";
import type { DraftException, MatchCandidate } from "./reconcile/stripe-matcher";
import { calendarDaysBetween, formatLongDate } from "./reconcile/dates";
import { fromCents, round2, toCents } from "./reconcile/money";
import type { GroundingClaim, GroundingReport, GroundingViolation, RunConfig, RunStats } from "./types";

interface CurrencyFact {
  cents: number;
  signedCents: number;
  label: string;
  rowIds: string[];
}

interface PercentFact {
  value: number;
  signedValue: number;
  label: string;
  rowIds: string[];
}

interface DateFact {
  label: string;
  rowIds: string[];
}

interface CountFact {
  label: string;
  rowIds: string[];
}

export interface FactRegistry {
  currencies: CurrencyFact[];
  percents: PercentFact[];
  dates: Map<string, DateFact>;
  counts: Map<number, CountFact>;
  validRowIds: Set<string>;
}

export interface FactRegistryContext {
  asOfDate: string;
  config: RunConfig;
  stats: RunStats;
  bank: ParsedBankRow[];
  stripe: ParsedStripeRow[];
  ap: ParsedApRow[];
  ar: ParsedArRow[];
  matches: MatchCandidate[];
  exceptions: Array<DraftException & { excRef: string }>;
  views: AnalyticsViewsResult;
}

const SQL_VIEW_REFS = [
  "SQL:v_monthly_pnl",
  "SQL:v_cash_build_burn",
  "SQL:v_ar_aging_summary",
  "SQL:v_exception_summary",
];

function normalizeLongDateKey(raw: string): string {
  const cleaned = raw.replace(/,/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const months: Record<string, string> = {
    jan: "01", january: "01",
    feb: "02", february: "02",
    mar: "03", march: "03",
    apr: "04", april: "04",
    may: "05",
    jun: "06", june: "06",
    jul: "07", july: "07",
    aug: "08", august: "08",
    sep: "09", sept: "09", september: "09",
    oct: "10", october: "10",
    nov: "11", november: "11",
    dec: "12", december: "12",
  };
  const m = cleaned.match(/^([a-z]+)\s+(\d{1,2})\s+(\d{4})$/);
  if (!m) return cleaned;
  const mm = months[m[1]];
  if (!mm) return cleaned;
  return `${m[3]}-${mm}-${m[2].padStart(2, "0")}`;
}

export function buildFactRegistry(ctx: FactRegistryContext): FactRegistry {
  const currencies: CurrencyFact[] = [];
  const percents: PercentFact[] = [];
  const dates = new Map<string, DateFact>();
  const counts = new Map<number, CountFact>();
  const validRowIds = new Set<string>(SQL_VIEW_REFS);

  const addCurrency = (amount: number, label: string, rowIds: string[]) => {
    if (!Number.isFinite(amount)) return;
    const signedCents = toCents(amount);
    currencies.push({ cents: Math.abs(signedCents), signedCents, label, rowIds });
  };
  const addPercent = (value: number | null, label: string, rowIds: string[]) => {
    if (value === null || !Number.isFinite(value)) return;
    const signedValue = round2(value);
    percents.push({ value: Math.abs(signedValue), signedValue, label, rowIds });
  };
  const addDate = (iso: string | null | undefined, label: string, rowIds: string[]) => {
    if (!iso || iso.length < 10) return;
    const key = iso.slice(0, 10);
    if (!dates.has(key)) dates.set(key, { label, rowIds });
    else {
      const existing = dates.get(key)!;
      for (const id of rowIds) if (!existing.rowIds.includes(id)) existing.rowIds.push(id);
    }
  };
  const addCount = (n: number | null | undefined, label: string, rowIds: string[]) => {
    if (n === null || n === undefined || !Number.isInteger(n) || n < 0) return;
    if (!counts.has(n)) counts.set(n, { label, rowIds });
  };

  // Run-level config & aggregate facts
  addDate(ctx.asOfDate, "Close anchor date", ["SQL:v_ar_aging_summary"]);
  addCurrency(ctx.config.missingReceiptThreshold, "Missing receipt threshold", ["SQL:v_exception_summary"]);
  addCurrency(ctx.config.unexplainedBankThreshold, "Unexplained bank threshold", ["SQL:v_exception_summary"]);
  addPercent(ctx.config.momVarianceThresholdPct, "MoM variance threshold", ["SQL:v_monthly_pnl"]);
  addPercent(15, "NL/NB/PE HST rate", ["SQL:v_exception_summary"]);
  addPercent(14, "NS HST rate", ["SQL:v_exception_summary"]);
  addPercent(13, "ON HST rate", ["SQL:v_exception_summary"]);
  addPercent(5, "GST rate", ["SQL:v_exception_summary"]);
  addPercent(0, "Exempt tax rate", ["SQL:v_exception_summary"]);

  // Summary counts & totals
  addCount(ctx.stats.bankCount, "Bank transaction count", ["SQL:v_cash_build_burn"]);
  addCount(ctx.stats.stripeCount, "Stripe payout count", ["SQL:v_monthly_pnl"]);
  addCount(ctx.stats.apCount, "AP bill count", ["SQL:v_monthly_pnl"]);
  addCount(ctx.stats.arCount, "AR invoice count", ["SQL:v_ar_aging_summary"]);
  addCount(ctx.stats.totalRowsScreened, "Total screened rows", ["SQL:v_exception_summary"]);
  addCount(ctx.stats.matchedStripeCount, "Matched Stripe payouts", ["SQL:v_monthly_pnl"]);
  addCount(ctx.stats.unmatchedStripeCount, "Unmatched Stripe payouts", ["SQL:v_exception_summary"]);
  addCount(ctx.stats.exceptionCount, "Total exceptions flagged", ["SQL:v_exception_summary"]);
  addCount(ctx.stats.openExceptionCount, "Open exceptions", ["SQL:v_exception_summary"]);
  addCount(ctx.stats.arOver45Count, "AR invoices >45 days overdue", ["SQL:v_ar_aging_summary"]);
  addCount(ctx.stats.injectionQuarantinedCount, "Prompt injections quarantined", ["SQL:v_exception_summary"]);
  addCount(ctx.stats.malformedRowCount, "Malformed CSV rows skipped", ["SQL:v_exception_summary"]);
  addCount(ctx.views.monthlyPnl.length, "Close period months", ["SQL:v_monthly_pnl"]);
  addCount(ctx.config.maxLagBusinessDays, "Configured max Stripe settlement lag", ["SQL:v_monthly_pnl"]);
  addCount(ctx.config.nearDuplicateWindowDays, "Near-duplicate day window", ["SQL:v_exception_summary"]);
  // Aging bucket boundary integers
  for (const d of [30, 31, 45, 46, 60]) {
    addCount(d, "AR aging bucket boundary", ["SQL:v_ar_aging_summary"]);
  }

  addCurrency(ctx.stats.totalRevenue, "Total period revenue", ["SQL:v_monthly_pnl"]);
  addCurrency(ctx.stats.totalOpex, "Total period OpEx", ["SQL:v_monthly_pnl"]);
  addCurrency(ctx.stats.totalCogs, "Total period COGS", ["SQL:v_monthly_pnl"]);
  addCurrency(ctx.stats.netCashFlow, "Net cash build/burn", ["SQL:v_cash_build_burn"]);
  addCurrency(ctx.stats.endingCashBalance, "Ending bank cash balance", ["SQL:v_cash_build_burn"]);
  addCurrency(ctx.stats.openExceptionExposure, "Open exception dollar exposure", ["SQL:v_exception_summary"]);
  addCurrency(ctx.stats.arOver45Total, "High-risk AR >45d total", ["SQL:v_ar_aging_summary"]);
  addCurrency(ctx.stats.stripeGrossTotal, "Stripe gross volume", ["SQL:v_monthly_pnl"]);
  addCurrency(ctx.stats.stripeFeeTotal, "Stripe processing fees", ["SQL:v_monthly_pnl"]);
  addCurrency(ctx.stats.stripeNetTotal, "Stripe net payouts", ["SQL:v_monthly_pnl"]);
  if (ctx.stats.stripeGrossTotal > 0) {
    addPercent(
      round2((ctx.stats.stripeFeeTotal / ctx.stats.stripeGrossTotal) * 100),
      "Effective Stripe fee rate",
      ["SQL:v_monthly_pnl"]
    );
  }
  const periodNetIncome = round2(ctx.stats.totalRevenue - ctx.stats.totalCogs - ctx.stats.totalOpex);
  addCurrency(periodNetIncome, "Total period net income", ["SQL:v_monthly_pnl"]);
  if (ctx.stats.totalRevenue > 0) {
    addPercent(round2((periodNetIncome / ctx.stats.totalRevenue) * 100), "Period net margin %", ["SQL:v_monthly_pnl"]);
  }

  // Ledger row facts
  for (const b of ctx.bank) {
    validRowIds.add(b.rowRef);
    addCurrency(b.amount, `Bank amount (${b.rowRef})`, [b.rowRef]);
    addCurrency(b.balance, `Bank balance (${b.rowRef})`, [b.rowRef]);
    addDate(b.date, `Bank tx date (${b.rowRef})`, [b.rowRef]);
  }
  for (const s of ctx.stripe) {
    validRowIds.add(s.rowRef);
    addCurrency(s.grossAmount, `Stripe gross (${s.payoutId})`, [s.rowRef]);
    addCurrency(s.feeAmount, `Stripe fee (${s.payoutId})`, [s.rowRef]);
    addCurrency(s.netAmount, `Stripe net (${s.payoutId})`, [s.rowRef]);
    addDate(s.createdDate, `Stripe created date (${s.payoutId})`, [s.rowRef]);
    addDate(s.arrivalDate, `Stripe arrival date (${s.payoutId})`, [s.rowRef]);
  }
  for (const a of ctx.ap) {
    validRowIds.add(a.rowRef);
    addCurrency(a.subtotal, `AP subtotal (${a.billId})`, [a.rowRef]);
    addCurrency(a.taxAmount, `AP tax (${a.billId})`, [a.rowRef]);
    addCurrency(a.total, `AP total (${a.billId})`, [a.rowRef]);
    addDate(a.billDate, `AP bill date (${a.billId})`, [a.rowRef]);
    addDate(a.dueDate, `AP due date (${a.billId})`, [a.rowRef]);
    if (a.subtotal > 0) {
      addPercent(round2((a.taxAmount / a.subtotal) * 100), `Recorded tax rate (${a.billId})`, [a.rowRef]);
    }
  }
  for (const ar of ctx.ar) {
    validRowIds.add(ar.rowRef);
    addCurrency(ar.amount, `AR amount (${ar.invoiceId})`, [ar.rowRef]);
    addDate(ar.issueDate, `AR issue date (${ar.invoiceId})`, [ar.rowRef]);
    addDate(ar.dueDate, `AR due date (${ar.invoiceId})`, [ar.rowRef]);
    if (ar.paidDate) addDate(ar.paidDate, `AR paid date (${ar.invoiceId})`, [ar.rowRef]);
    if (ar.status !== "paid" && ar.status !== "void" && !ar.paidDate) {
      const daysOverdue = Math.max(0, calendarDaysBetween(ar.dueDate, ctx.asOfDate));
      addCount(daysOverdue, `AR days past due (${ar.invoiceId})`, [ar.rowRef]);
    }
  }

  for (const m of ctx.matches) {
    const refs = [m.stripeRowRef, m.bankRowRef].filter((x): x is string => Boolean(x));
    if (m.lagBusinessDays !== null) addCount(m.lagBusinessDays, "Stripe settlement lag business days", refs);
    if (m.lagCalendarDays !== null) addCount(m.lagCalendarDays, "Stripe settlement lag calendar days", refs);
  }

  // Exception facts & metadata numbers
  const ruleCounts = new Map<string, number>();
  for (const exc of ctx.exceptions) {
    validRowIds.add(exc.excRef);
    ruleCounts.set(exc.ruleCode, (ruleCounts.get(exc.ruleCode) ?? 0) + 1);
    const refs = exc.citedRowIds.length > 0 ? exc.citedRowIds : [exc.excRef];
    addCurrency(exc.dollarExposure, `Exception exposure (${exc.excRef}: ${exc.ruleCode})`, refs);

    for (const [k, v] of Object.entries(exc.metadata)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        if (/amount|total|tax|variance|delta|net|gross|fee/i.test(k)) {
          addCurrency(v, `${exc.ruleCode} ${k}`, refs);
        } else if (/pct|rate/i.test(k)) {
          addPercent(v, `${exc.ruleCode} ${k}`, refs);
        } else if (/days?|diff|count/i.test(k) && Number.isInteger(v)) {
          addCount(v, `${exc.ruleCode} ${k}`, refs);
        }
      } else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        addDate(v, `${exc.ruleCode} ${k}`, refs);
      }
    }
  }
  for (const [rule, cnt] of ruleCounts.entries()) {
    addCount(cnt, `${rule} count`, ["SQL:v_exception_summary"]);
  }

  // SQL view facts
  for (const row of ctx.views.monthlyPnl) {
    addCurrency(row.revenue, `Monthly revenue ${row.month}`, ["SQL:v_monthly_pnl"]);
    addCurrency(row.cogs, `Monthly COGS ${row.month}`, ["SQL:v_monthly_pnl"]);
    addCurrency(row.opex, `Monthly OpEx ${row.month}`, ["SQL:v_monthly_pnl"]);
    addCurrency(row.grossProfit, `Gross profit ${row.month}`, ["SQL:v_monthly_pnl"]);
    addCurrency(row.netIncome, `Net income ${row.month}`, ["SQL:v_monthly_pnl"]);
    addPercent(row.netMarginPct, `Net margin ${row.month}`, ["SQL:v_monthly_pnl"]);
    addPercent(row.revenueMomPct, `Revenue MoM delta ${row.month}`, ["SQL:v_monthly_pnl"]);
    addPercent(row.opexMomPct, `OpEx MoM delta ${row.month}`, ["SQL:v_monthly_pnl"]);
  }
  for (const row of ctx.views.cashBuildBurn) {
    addCurrency(row.inflows, `Cash inflows ${row.month}`, ["SQL:v_cash_build_burn"]);
    addCurrency(row.outflows, `Cash outflows ${row.month}`, ["SQL:v_cash_build_burn"]);
    addCurrency(row.netCashFlow, `Net cash flow ${row.month}`, ["SQL:v_cash_build_burn"]);
    addCurrency(row.endingBalance, `Ending bank balance ${row.month}`, ["SQL:v_cash_build_burn"]);
    addCurrency(row.rollingNetCash, `Rolling net cash ${row.month}`, ["SQL:v_cash_build_burn"]);
  }
  for (const row of ctx.views.arAging) {
    addCurrency(row.totalAmount, `AR bucket ${row.agingBucket}`, ["SQL:v_ar_aging_summary"]);
    addCount(row.invoiceCount, `AR bucket invoice count (${row.agingBucket})`, ["SQL:v_ar_aging_summary"]);
  }
  for (const row of ctx.views.exceptionSummary) {
    addCurrency(row.totalDollarExposure, `Exception summary ${row.category}`, ["SQL:v_exception_summary"]);
    addCurrency(row.openExposure, `Open exception exposure ${row.category}`, ["SQL:v_exception_summary"]);
    addCount(row.exceptionCount, `Exception summary count ${row.category}`, ["SQL:v_exception_summary"]);
  }

  return { currencies, percents, dates, counts, validRowIds };
}

const CURRENCY_RE = /([+\-−])?\s*\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g;
const PERCENT_RE = /([+\-−])?(\d+(?:\.\d{1,2})?)\s*%/g;
const ISO_DATE_RE = /\b(\d{4}-\d{2}-\d{2})\b/g;
const LONG_DATE_RE =
  /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4})\b/gi;
const COUNT_RE =
  /\b(\d+)\s+(business\s+days?|days?|bills?|invoices?|exceptions?|payouts?|transactions?|receipts?|items?|months?|rows?|matches?|attempts?)\b/gi;
const INLINE_REF_RE = /\b((?:BNK|STR|AP|AR|EXC)-\d{3}|SQL:v_[a-z_]+)\b/g;

function normalizeSign(raw: string | undefined): "+" | "-" | null {
  if (!raw) return null;
  if (raw === "+") return "+";
  if (raw === "-" || raw === "−") return "-";
  return null;
}

export function verifyBriefGrounding(
  draft: ClientBriefDraft,
  registry: FactRegistry,
  opts?: { fallbackTriggered?: boolean; fallbackReason?: string }
): GroundingReport {
  const claims: GroundingClaim[] = [];
  const violations: GroundingViolation[] = [];
  let claimSeq = 1;

  const checkText = (text: string, location: string) => {
    if (!text) return;

    // 1. Currencies (sign-aware when an explicit + or - sign precedes the amount)
    CURRENCY_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = CURRENCY_RE.exec(text)) !== null) {
      const token = m[0].trim();
      const rawSign = normalizeSign(m[1]);
      // Ignore prose hyphen separators like "range -$150" only when strictly attached;
      // treat unary sign preceded by start/space/paren/colon/pipe/bracket as explicit sign.
      const charBefore = m.index > 0 ? text[m.index - 1] : "";
      const isUnarySign =
        rawSign !== null && (m.index === 0 || /[\s(:|[>—–,]/.test(charBefore));
      const explicitSign = isUnarySign ? rawSign : null;

      const cents = Math.abs(toCents(m[2]));
      const magnitudeMatches = registry.currencies.filter((f) => Math.abs(f.cents - cents) <= 1);
      const match =
        explicitSign === null
          ? magnitudeMatches[0]
          : magnitudeMatches.find((f) =>
              f.signedCents === 0
                ? true
                : explicitSign === "+"
                ? f.signedCents > 0
                : f.signedCents < 0
            );

      if (match) {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "currency",
          location,
          verified: true,
          matchedSourceLabel: match.label,
          sourceRowIds: match.rowIds.slice(0, 4),
        });
      } else {
        const signMismatch = explicitSign !== null && magnitudeMatches.length > 0;
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "currency",
          location,
          verified: false,
          matchedSourceLabel: null,
          sourceRowIds: [],
        });
        violations.push({
          token,
          kind: "currency",
          location,
          reason: signMismatch
            ? `Sign mismatch: ${token} contradicts the sign of ${magnitudeMatches[0].label} (${fromCents(magnitudeMatches[0].signedCents).toFixed(2)}).`
            : `Dollar amount ${token} (${fromCents(cents).toFixed(2)}) does not match any verified ledger row or SQL view value.`,
        });
      }
    }

    // 2. Percentages (sign-aware when an explicit + or - sign precedes the value)
    PERCENT_RE.lastIndex = 0;
    while ((m = PERCENT_RE.exec(text)) !== null) {
      const token = m[0].trim();
      const explicitSign = normalizeSign(m[1]);
      const value = Math.abs(Number(m[2]));
      const magnitudeMatches = registry.percents.filter((p) => Math.abs(p.value - value) <= 0.15);
      const match =
        explicitSign === null
          ? magnitudeMatches[0]
          : magnitudeMatches.find((p) =>
              p.signedValue === 0
                ? true
                : explicitSign === "+"
                ? p.signedValue > 0
                : p.signedValue < 0
            );

      if (match) {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "percent",
          location,
          verified: true,
          matchedSourceLabel: match.label,
          sourceRowIds: match.rowIds.slice(0, 4),
        });
      } else {
        const signMismatch = explicitSign !== null && magnitudeMatches.length > 0;
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "percent",
          location,
          verified: false,
          matchedSourceLabel: null,
          sourceRowIds: [],
        });
        violations.push({
          token,
          kind: "percent",
          location,
          reason: signMismatch
            ? `Sign mismatch: ${token} contradicts the sign of ${magnitudeMatches[0].label} (${magnitudeMatches[0].signedValue.toFixed(2)}%).`
            : `Percentage ${token} does not match any verified tax rate, margin, or MoM delta.`,
        });
      }
    }

    // 3. ISO Dates
    ISO_DATE_RE.lastIndex = 0;
    while ((m = ISO_DATE_RE.exec(text)) !== null) {
      const token = m[1];
      const match = registry.dates.get(token);
      if (match) {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "date",
          location,
          verified: true,
          matchedSourceLabel: match.label,
          sourceRowIds: match.rowIds.slice(0, 4),
        });
      } else {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "date",
          location,
          verified: false,
          matchedSourceLabel: null,
          sourceRowIds: [],
        });
        violations.push({
          token,
          kind: "date",
          location,
          reason: `Date ${token} does not appear in verified run records.`,
        });
      }
    }

    // 4. Long Dates (e.g. "Dec 31, 2025")
    LONG_DATE_RE.lastIndex = 0;
    while ((m = LONG_DATE_RE.exec(text)) !== null) {
      const token = m[1];
      const isoKey = normalizeLongDateKey(token);
      const match = registry.dates.get(isoKey);
      if (match) {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "date",
          location,
          verified: true,
          matchedSourceLabel: `${match.label} (${formatLongDate(isoKey)})`,
          sourceRowIds: match.rowIds.slice(0, 4),
        });
      } else {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "date",
          location,
          verified: false,
          matchedSourceLabel: null,
          sourceRowIds: [],
        });
        violations.push({
          token,
          kind: "date",
          location,
          reason: `Date "${token}" does not match any verified ledger date.`,
        });
      }
    }

    // 5. Contextual Counts
    COUNT_RE.lastIndex = 0;
    while ((m = COUNT_RE.exec(text)) !== null) {
      const token = m[0].trim();
      const num = Number(m[1]);
      const match = registry.counts.get(num);
      if (match) {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "count",
          location,
          verified: true,
          matchedSourceLabel: match.label,
          sourceRowIds: match.rowIds.slice(0, 4),
        });
      } else {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token,
          kind: "count",
          location,
          verified: false,
          matchedSourceLabel: null,
          sourceRowIds: [],
        });
        violations.push({
          token,
          kind: "count",
          location,
          reason: `Count "${token}" does not match any verified count or day window in this close run.`,
        });
      }
    }

    // 6. Inline Row Citations
    INLINE_REF_RE.lastIndex = 0;
    while ((m = INLINE_REF_RE.exec(text)) !== null) {
      const ref = m[1];
      if (registry.validRowIds.has(ref)) {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token: ref,
          kind: "row_id",
          location,
          verified: true,
          matchedSourceLabel: `Verified ledger reference ${ref}`,
          sourceRowIds: [ref],
        });
      } else {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token: ref,
          kind: "row_id",
          location,
          verified: false,
          matchedSourceLabel: null,
          sourceRowIds: [],
        });
        violations.push({
          token: ref,
          kind: "row_id",
          location,
          reason: `Cited row ID "${ref}" does not exist in this close run.`,
        });
      }
    }
  };

  const checkCitedArray = (ids: string[], location: string) => {
    for (const ref of ids) {
      if (registry.validRowIds.has(ref)) {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token: ref,
          kind: "row_id",
          location,
          verified: true,
          matchedSourceLabel: `Verified citation ${ref}`,
          sourceRowIds: [ref],
        });
      } else {
        claims.push({
          id: `CLM-${claimSeq++}`,
          token: ref,
          kind: "row_id",
          location,
          verified: false,
          matchedSourceLabel: null,
          sourceRowIds: [],
        });
        violations.push({
          token: ref,
          kind: "row_id",
          location,
          reason: `Cited row ID "${ref}" does not exist in this close run.`,
        });
      }
    }
  };

  for (const sig of draft.executive_signals) {
    checkText(sig.title, `Signal ${sig.id} title`);
    checkText(sig.summary, `Signal ${sig.id} summary`);
    checkCitedArray(sig.cited_row_ids, `Signal ${sig.id} citations`);
  }

  checkText(draft.email_subject, "Client email subject");
  checkText(draft.email_body, "Client email body");

  for (const item of draft.action_checklist) {
    checkText(item.item, `Checklist ${item.id}`);
    checkCitedArray(item.cited_row_ids, `Checklist ${item.id} citations`);
  }

  const verifiedClaims = claims.filter((c) => c.verified).length;
  const failedClaims = claims.length - verifiedClaims;

  return {
    passed: violations.length === 0,
    totalClaims: claims.length,
    verifiedClaims,
    failedClaims,
    claims,
    violations,
    fallbackTriggered: opts?.fallbackTriggered ?? false,
    fallbackReason: opts?.fallbackReason,
  };
}
