import type {
  MalformedRowRecord,
  ParsedApRow,
  ParsedArRow,
  ParsedBankRow,
  ParsedStripeRow,
} from "./csv-parser";
import { calendarDaysBetween, monthKey } from "./dates";
import { centsDiff, formatCAD, fromCents, round2, toCents } from "./money";
import type { DraftException } from "./stripe-matcher";
import type { RunConfig, Severity } from "@/lib/types";

export const CANADIAN_TAX_RATES: Record<string, { rate: number; label: string }> = {
  NL_HST_15: { rate: 0.15, label: "NL 15% HST" },
  HST_NL: { rate: 0.15, label: "NL 15% HST" },
  HST15: { rate: 0.15, label: "NL/NB/PE 15% HST" },
  NB_HST_15: { rate: 0.15, label: "NB 15% HST" },
  PE_HST_15: { rate: 0.15, label: "PE 15% HST" },
  NS_HST_14: { rate: 0.14, label: "NS 14% HST" },
  NS_HST_15: { rate: 0.15, label: "NS 15% HST" },
  ON_HST_13: { rate: 0.13, label: "ON 13% HST" },
  HST_ON: { rate: 0.13, label: "ON 13% HST" },
  HST13: { rate: 0.13, label: "ON 13% HST" },
  GST_5: { rate: 0.05, label: "5% GST" },
  GST5: { rate: 0.05, label: "5% GST" },
  EXEMPT_0: { rate: 0.0, label: "0% Exempt" },
  EXEMPT: { rate: 0.0, label: "0% Exempt" },
  ZERO_RATED: { rate: 0.0, label: "0% Zero-Rated" },
};

function normalizeVendor(v: string): string {
  return v
    .toLowerCase()
    .replace(/\[quarantined_injection_attempt\]/g, "")
    .replace(/\b(inc|ltd|corp|co|llc|limited|services)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function runDeterministicAnomalyRules(input: {
  asOfDate: string;
  bank: ParsedBankRow[];
  stripe: ParsedStripeRow[];
  ap: ParsedApRow[];
  ar: ParsedArRow[];
  malformedRows: MalformedRowRecord[];
  config: RunConfig;
}): DraftException[] {
  const { asOfDate, bank, stripe, ap, ar, malformedRows, config } = input;
  const exceptions: DraftException[] = [];

  // 1. AR Aging Buckets (>45d High/Critical Cash Risk, 31-45d Medium Watch)
  for (const inv of ar) {
    if (inv.status === "paid" || inv.status === "void" || inv.paidDate) continue;
    const daysOverdue = calendarDaysBetween(inv.dueDate, asOfDate);
    if (daysOverdue > 60) {
      exceptions.push({
        ruleCode: "AR_OVERDUE_HIGH",
        severity: "critical",
        category: "ar_aging",
        title: `AR 60+ days overdue: ${inv.sanitizedCustomer} (${inv.invoiceId})`,
        description: `Invoice ${inv.invoiceId} for ${formatCAD(inv.amount)} due ${inv.dueDate} is ${daysOverdue} days overdue as of ${asOfDate}. High-priority cash collection risk.`,
        dollarExposure: inv.amount,
        citedRowIds: [inv.rowRef],
        metadata: {
          invoiceId: inv.invoiceId,
          customer: inv.sanitizedCustomer,
          dueDate: inv.dueDate,
          daysOverdue,
          bucket: "60+ days",
        },
      });
    } else if (daysOverdue >= 46) {
      exceptions.push({
        ruleCode: "AR_OVERDUE_HIGH",
        severity: "high",
        category: "ar_aging",
        title: `AR 46–60 days overdue: ${inv.sanitizedCustomer} (${inv.invoiceId})`,
        description: `Invoice ${inv.invoiceId} for ${formatCAD(inv.amount)} due ${inv.dueDate} is ${daysOverdue} days overdue as of ${asOfDate}. Escalate reminder prior to close.`,
        dollarExposure: inv.amount,
        citedRowIds: [inv.rowRef],
        metadata: {
          invoiceId: inv.invoiceId,
          customer: inv.sanitizedCustomer,
          dueDate: inv.dueDate,
          daysOverdue,
          bucket: "46-60 days",
        },
      });
    } else if (daysOverdue >= 31) {
      exceptions.push({
        ruleCode: "AR_OVERDUE_MEDIUM",
        severity: "medium",
        category: "ar_aging",
        title: `AR 31–45 days overdue: ${inv.sanitizedCustomer} (${inv.invoiceId})`,
        description: `Invoice ${inv.invoiceId} for ${formatCAD(inv.amount)} due ${inv.dueDate} is ${daysOverdue} days overdue as of ${asOfDate}.`,
        dollarExposure: inv.amount,
        citedRowIds: [inv.rowRef],
        metadata: {
          invoiceId: inv.invoiceId,
          customer: inv.sanitizedCustomer,
          dueDate: inv.dueDate,
          daysOverdue,
          bucket: "31-45 days",
        },
      });
    }
  }

  // 2. Duplicate & Near-Duplicate AP Bills (pair-deduplicated)
  const flaggedPairs = new Set<string>();
  for (let i = 0; i < ap.length; i++) {
    for (let j = i + 1; j < ap.length; j++) {
      const a = ap[i];
      const b = ap[j];
      const pairKey = `${a.rowRef}:${b.rowRef}`;
      if (flaggedPairs.has(pairKey)) continue;

      const sameBillId = a.billId.toLowerCase() === b.billId.toLowerCase();
      const sameVendor = normalizeVendor(a.sanitizedVendor) === normalizeVendor(b.sanitizedVendor);
      const sameAmount = centsDiff(a.total, b.total) <= 1;
      const dayDiff = Math.abs(calendarDaysBetween(a.billDate, b.billDate));

      if (sameBillId || (sameVendor && sameAmount && dayDiff === 0)) {
        flaggedPairs.add(pairKey);
        exceptions.push({
          ruleCode: "DUPLICATE_AP_EXACT",
          severity: "high",
          category: "duplicate_ap",
          title: `Exact duplicate AP bill: ${a.billId} (${a.sanitizedVendor})`,
          description: `Bills ${a.rowRef} (${a.billId}) and ${b.rowRef} (${b.billId}) from ${a.sanitizedVendor} share matching bill identifiers or identical vendor, date (${a.billDate}), and total ${formatCAD(b.total)}.`,
          dollarExposure: b.total,
          citedRowIds: [a.rowRef, b.rowRef],
          metadata: {
            billIds: [a.billId, b.billId],
            vendor: a.sanitizedVendor,
            amount: b.total,
            dayDiff,
          },
        });
      } else if (sameVendor && sameAmount && dayDiff >= 1 && dayDiff <= config.nearDuplicateWindowDays) {
        flaggedPairs.add(pairKey);
        exceptions.push({
          ruleCode: "DUPLICATE_AP_NEAR",
          severity: "medium",
          category: "duplicate_ap",
          title: `Near-duplicate AP bill (${dayDiff}d apart): ${a.sanitizedVendor}`,
          description: `${a.rowRef} (${a.billId}, ${a.billDate}) and ${b.rowRef} (${b.billId}, ${b.billDate}) show the same vendor and identical total ${formatCAD(b.total)} within ${dayDiff} day${dayDiff === 1 ? "" : "s"}. Confirm both are distinct shipments/services.`,
          dollarExposure: b.total,
          citedRowIds: [a.rowRef, b.rowRef],
          metadata: {
            billIds: [a.billId, b.billId],
            vendor: a.sanitizedVendor,
            amount: b.total,
            dayDiff,
            windowDays: config.nearDuplicateWindowDays,
          },
        });
      }
    }
  }

  // 3. Missing Receipts (> $150 CAD default)
  for (const bill of ap) {
    if (!bill.receiptAttached && bill.total > config.missingReceiptThreshold) {
      exceptions.push({
        ruleCode: "MISSING_RECEIPT",
        severity: "medium",
        category: "documentation",
        title: `Missing receipt above ${formatCAD(config.missingReceiptThreshold)}: ${bill.sanitizedVendor}`,
        description: `Bill ${bill.billId} (${bill.sanitizedVendor}) dated ${bill.billDate} totals ${formatCAD(bill.total)} without an attached receipt for ITC/audit support.`,
        dollarExposure: bill.total,
        citedRowIds: [bill.rowRef],
        metadata: {
          billId: bill.billId,
          vendor: bill.sanitizedVendor,
          total: bill.total,
          threshold: config.missingReceiptThreshold,
        },
      });
    }
  }

  // 4. Canadian Tax / HST / GST Compliance Mismatches
  for (const bill of ap) {
    const taxSpec = CANADIAN_TAX_RATES[bill.taxCode];
    const subtotalCents = toCents(bill.subtotal);
    const taxCents = toCents(bill.taxAmount);
    const totalCents = toCents(bill.total);

    if (!taxSpec) {
      exceptions.push({
        ruleCode: "TAX_RATE_MISMATCH",
        severity: "medium",
        category: "tax_compliance",
        title: `Unrecognized tax code "${bill.taxCode}" on ${bill.billId}`,
        description: `Bill ${bill.billId} (${bill.sanitizedVendor}) uses non-standard tax code ${bill.taxCode}. Verify provincial HST/GST treatment.`,
        dollarExposure: bill.taxAmount,
        citedRowIds: [bill.rowRef],
        metadata: { billId: bill.billId, taxCode: bill.taxCode },
      });
      continue;
    }

    const expectedTaxCents = Math.round(subtotalCents * taxSpec.rate);
    const taxVarianceCents = Math.abs(taxCents - expectedTaxCents);
    const sumVarianceCents = Math.abs(subtotalCents + taxCents - totalCents);

    if (taxVarianceCents > 5 || sumVarianceCents > 2) {
      const expectedTax = fromCents(expectedTaxCents);
      const actualRatePct = bill.subtotal > 0 ? round2((bill.taxAmount / bill.subtotal) * 100) : 0;
      const expectedRatePct = round2(taxSpec.rate * 100);
      const exposure = fromCents(Math.max(taxVarianceCents, sumVarianceCents));

      exceptions.push({
        ruleCode: "TAX_RATE_MISMATCH",
        severity: "high",
        category: "tax_compliance",
        title: `${taxSpec.label} mismatch on ${bill.billId} (${bill.sanitizedVendor})`,
        description: `Bill ${bill.billId} coded ${bill.taxCode} (expected ${expectedRatePct}%, ${formatCAD(expectedTax)}) actually records ${formatCAD(bill.taxAmount)} (${actualRatePct}%) on subtotal ${formatCAD(bill.subtotal)} — variance of ${formatCAD(exposure)}.`,
        dollarExposure: exposure,
        citedRowIds: [bill.rowRef],
        metadata: {
          billId: bill.billId,
          taxCode: bill.taxCode,
          subtotal: bill.subtotal,
          recordedTax: bill.taxAmount,
          expectedTax,
          recordedRatePct: actualRatePct,
          expectedRatePct,
          variance: exposure,
        },
      });
    }
  }

  // 5. Suspicious Round-Dollar Uncategorized Contractor Charges
  for (const bill of ap) {
    const catLower = bill.category.toLowerCase();
    const isRiskCategory = /(uncategorized|contractor|consulting|misc|advisory)/.test(catLower);
    const totalCents = toCents(bill.total);
    const isRound500 = totalCents >= 100_000 && totalCents % 50_000 === 0;
    if (isRiskCategory && isRound500 && (!bill.receiptAttached || catLower === "uncategorized")) {
      exceptions.push({
        ruleCode: "SUSPICIOUS_CONTRACTOR_ROUND",
        severity: "high",
        category: "contractor_risk",
        title: `Round-dollar uncategorized contractor charge: ${bill.sanitizedVendor}`,
        description: `Bill ${bill.billId} is an exact round amount of ${formatCAD(bill.total)} coded to "${bill.category}"${bill.receiptAttached ? "" : " with no receipt attached"}. Confirm scope of work and T4A reporting status.`,
        dollarExposure: bill.total,
        citedRowIds: [bill.rowRef],
        metadata: {
          billId: bill.billId,
          vendor: bill.sanitizedVendor,
          category: bill.category,
          total: bill.total,
          receiptAttached: bill.receiptAttached,
        },
      });
    }
  }

  // 6. MoM OpEx Category Spikes (>= threshold %)
  const opexByMonthCat = new Map<string, Map<string, { totalCents: number; rowRefs: string[] }>>();
  for (const bill of ap) {
    const cat = bill.category;
    if (cat.toLowerCase() === "cogs" || cat.toLowerCase() === "uncategorized") continue;
    const m = monthKey(bill.billDate);
    if (!opexByMonthCat.has(cat)) opexByMonthCat.set(cat, new Map());
    const catMap = opexByMonthCat.get(cat)!;
    const prev = catMap.get(m) ?? { totalCents: 0, rowRefs: [] };
    prev.totalCents += toCents(bill.subtotal);
    prev.rowRefs.push(bill.rowRef);
    catMap.set(m, prev);
  }

  for (const [cat, monthMap] of opexByMonthCat.entries()) {
    const sortedMonths = [...monthMap.keys()].sort();
    for (let i = 1; i < sortedMonths.length; i++) {
      const prevM = sortedMonths[i - 1];
      const currM = sortedMonths[i];
      const prev = monthMap.get(prevM)!;
      const curr = monthMap.get(currM)!;
      const prevAmt = fromCents(prev.totalCents);
      const currAmt = fromCents(curr.totalCents);
      const delta = round2(currAmt - prevAmt);
      if (prevAmt < 300 || delta < 300) continue;
      const pctChange = round2(((currAmt - prevAmt) / prevAmt) * 100);
      if (pctChange >= config.momVarianceThresholdPct) {
        exceptions.push({
          ruleCode: "MOM_OPEX_SPIKE",
          severity: pctChange >= 50 ? "high" : "medium",
          category: "variance",
          title: `MoM OpEx spike in ${cat}: +${pctChange.toFixed(1)}% (${currM})`,
          description: `${cat} spend rose from ${formatCAD(prevAmt)} in ${prevM} to ${formatCAD(currAmt)} in ${currM} (+${pctChange.toFixed(1)}%, delta ${formatCAD(delta)}), exceeding the ${config.momVarianceThresholdPct}% threshold.`,
          dollarExposure: delta,
          citedRowIds: Array.from(new Set([...curr.rowRefs, ...prev.rowRefs])).slice(0, 6),
          metadata: {
            category: cat,
            previousMonth: prevM,
            currentMonth: currM,
            previousAmount: prevAmt,
            currentAmount: currAmt,
            pctChange,
            delta,
          },
        });
      }
    }
  }

  // 7. MoM Revenue Drop (>= threshold %)
  const revByMonth = new Map<string, { totalCents: number; rowRefs: string[] }>();
  for (const s of stripe) {
    if (s.status === "failed") continue;
    const m = monthKey(s.createdDate);
    const entry = revByMonth.get(m) ?? { totalCents: 0, rowRefs: [] };
    entry.totalCents += toCents(s.grossAmount);
    entry.rowRefs.push(s.rowRef);
    revByMonth.set(m, entry);
  }
  for (const inv of ar) {
    if (inv.status === "void") continue;
    const m = monthKey(inv.issueDate);
    const entry = revByMonth.get(m) ?? { totalCents: 0, rowRefs: [] };
    entry.totalCents += toCents(inv.amount);
    entry.rowRefs.push(inv.rowRef);
    revByMonth.set(m, entry);
  }
  const revMonths = [...revByMonth.keys()].sort();
  for (let i = 1; i < revMonths.length; i++) {
    const prevM = revMonths[i - 1];
    const currM = revMonths[i];
    const prevAmt = fromCents(revByMonth.get(prevM)!.totalCents);
    const currAmt = fromCents(revByMonth.get(currM)!.totalCents);
    if (prevAmt < 1000) continue;
    const pctChange = round2(((currAmt - prevAmt) / prevAmt) * 100);
    if (pctChange <= -config.momVarianceThresholdPct) {
      const drop = round2(prevAmt - currAmt);
      exceptions.push({
        ruleCode: "MOM_REVENUE_DROP",
        severity: "high",
        category: "variance",
        title: `MoM revenue drop: ${pctChange.toFixed(1)}% (${currM})`,
        description: `Combined Stripe + AR revenue dropped from ${formatCAD(prevAmt)} in ${prevM} to ${formatCAD(currAmt)} in ${currM} (${pctChange.toFixed(1)}%).`,
        dollarExposure: drop,
        citedRowIds: revByMonth.get(currM)!.rowRefs.slice(0, 5),
        metadata: { previousMonth: prevM, currentMonth: currM, previousAmount: prevAmt, currentAmount: currAmt, pctChange },
      });
    }
  }

  // 8. Prompt-Injection Security Quarantine Alerts
  for (const b of bank) {
    if (b.injectionDetected) {
      exceptions.push({
        ruleCode: "PROMPT_INJECTION_QUARANTINED",
        severity: "high",
        category: "security",
        title: `Prompt injection quarantined in bank row ${b.rowRef}`,
        description: `Untrusted instructions (${b.injectionPatterns.join(", ")}) embedded in ${b.rowRef} were stripped and quarantined before AI prompt assembly. Deterministic ledger values were unaffected.`,
        dollarExposure: 0,
        citedRowIds: [b.rowRef],
        metadata: { sourceTable: "bank_transactions", matchedPatterns: b.injectionPatterns },
      });
    }
  }
  for (const bill of ap) {
    if (bill.injectionDetected) {
      exceptions.push({
        ruleCode: "PROMPT_INJECTION_QUARANTINED",
        severity: "high",
        category: "security",
        title: `Prompt injection quarantined in AP bill ${bill.rowRef}`,
        description: `Untrusted instructions (${bill.injectionPatterns.join(", ")}) embedded in vendor/memo text for ${bill.billId} were stripped and quarantined. No statuses or balances were modified.`,
        dollarExposure: 0,
        citedRowIds: [bill.rowRef],
        metadata: { sourceTable: "invoices_ap", billId: bill.billId, matchedPatterns: bill.injectionPatterns },
      });
    }
  }
  for (const inv of ar) {
    if (inv.injectionDetected) {
      exceptions.push({
        ruleCode: "PROMPT_INJECTION_QUARANTINED",
        severity: "high",
        category: "security",
        title: `Prompt injection quarantined in AR invoice ${inv.rowRef}`,
        description: `Untrusted instructions (${inv.injectionPatterns.join(", ")}) embedded in customer text for ${inv.invoiceId} were stripped and quarantined.`,
        dollarExposure: 0,
        citedRowIds: [inv.rowRef],
        metadata: { sourceTable: "invoices_ar", invoiceId: inv.invoiceId, matchedPatterns: inv.injectionPatterns },
      });
    }
  }

  // 9. Malformed CSV Row Diagnostics
  for (const mf of malformedRows) {
    exceptions.push({
      ruleCode: "MALFORMED_CSV_ROW",
      severity: "medium",
      category: "data_quality",
      title: `Malformed CSV row skipped (${mf.sourceTable} line ${mf.rowNumber})`,
      description: `Schema validation rejected row ${mf.rowNumber} in ${mf.sourceTable}: ${mf.reason}. Valid rows continued processing.`,
      dollarExposure: 0,
      citedRowIds: [],
      metadata: {
        sourceTable: mf.sourceTable,
        rowNumber: mf.rowNumber,
        reason: mf.reason,
        rawSnippet: mf.rawSnippet,
      },
    });
  }

  return exceptions;
}

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 1,
  high: 2,
  medium: 3,
  low: 4,
};

export function sortAndNumberExceptions(drafts: DraftException[]): Array<DraftException & { excRef: string }> {
  const sorted = [...drafts].sort((a, b) => {
    const sDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sDiff !== 0) return sDiff;
    const eDiff = b.dollarExposure - a.dollarExposure;
    if (eDiff !== 0) return eDiff;
    const cDiff = a.category.localeCompare(b.category);
    if (cDiff !== 0) return cDiff;
    return a.title.localeCompare(b.title);
  });

  return sorted.map((exc, idx) => ({
    ...exc,
    excRef: `EXC-${String(idx + 1).padStart(3, "0")}`,
  }));
}
