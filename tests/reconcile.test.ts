import { describe, expect, it } from "vitest";
import { parseLedgerCsvBundle } from "@/lib/reconcile/csv-parser";
import { reconcileStripeAndBank } from "@/lib/reconcile/stripe-matcher";
import { DEFAULT_RUN_CONFIG } from "@/lib/types";

describe("Stripe-to-Bank Reconciliation Matcher", () => {
  it("matches payouts across weekend lag without false alarms", () => {
    const parsed = parseLedgerCsvBundle({
      bankCsv:
        "date,description,amount,balance,memo,category\n2025-12-09,STRIPE TRANSFER PO_1,970.70,5970.70,Settlement,Stripe Settlement",
      stripeCsv:
        "payout_id,created_date,arrival_date,gross_amount,fee_amount,net_amount,status\npo_1,2025-12-05,2025-12-09,1000.00,29.30,970.70,paid",
      apCsv: "",
      arCsv: "",
    });
    const res = reconcileStripeAndBank(parsed.stripe, parsed.bank, parsed.ar, DEFAULT_RUN_CONFIG);
    expect(res.matchedStripeCount).toBe(1);
    expect(res.unmatchedStripeCount).toBe(0);
    expect(res.exceptions).toHaveLength(0);
    expect(res.matches[0].lagBusinessDays).toBe(2);
    expect(res.matches[0].lagCalendarDays).toBe(4);
    expect(res.matches[0].matchType).toBe("exact_lag");
  });

  it("flags unmatched Stripe payouts outside the lag window", () => {
    const parsed = parseLedgerCsvBundle({
      bankCsv:
        "date,description,amount,balance,memo,category\n2025-12-20,STRIPE TRANSFER PO_LATE,970.70,5970.70,Too late,Stripe Settlement",
      stripeCsv:
        "payout_id,created_date,arrival_date,gross_amount,fee_amount,net_amount,status\npo_late,2025-12-01,2025-12-03,1000.00,29.30,970.70,paid",
      apCsv: "",
      arCsv: "",
    });
    const res = reconcileStripeAndBank(parsed.stripe, parsed.bank, parsed.ar, DEFAULT_RUN_CONFIG);
    expect(res.unmatchedStripeCount).toBe(1);
    expect(res.exceptions.some((e) => e.ruleCode === "UNMATCHED_STRIPE_PAYOUT")).toBe(true);
  });

  it("flags fee-split discrepancies when gross - fee != net", () => {
    const parsed = parseLedgerCsvBundle({
      bankCsv:
        "date,description,amount,balance,memo,category\n2025-12-03,STRIPE TRANSFER PO_SPLIT,970.70,5970.70,Settlement,Stripe Settlement",
      stripeCsv:
        "payout_id,created_date,arrival_date,gross_amount,fee_amount,net_amount,status\npo_split,2025-12-01,2025-12-03,1000.00,44.30,970.70,paid",
      apCsv: "",
      arCsv: "",
    });
    const res = reconcileStripeAndBank(parsed.stripe, parsed.bank, parsed.ar, DEFAULT_RUN_CONFIG);
    expect(res.matchedStripeCount).toBe(1);
    expect(res.matches[0].matchType).toBe("fee_mismatch");
    expect(res.exceptions.some((e) => e.ruleCode === "STRIPE_FEE_MISMATCH")).toBe(true);
  });

  it("flags genuinely unexplained bank inflows without flagging paid AR EFT deposits", () => {
    const parsed = parseLedgerCsvBundle({
      bankCsv: [
        "date,description,amount,balance,memo,category",
        "2025-12-10,EFT DEPOSIT BAKERY,1200.00,6200.00,INV-1,Wholesale AR",
        "2025-12-12,UNKNOWN INTERAC DEPOSIT,850.00,7050.00,No remittance,Unexplained",
      ].join("\n"),
      stripeCsv: "",
      apCsv: "",
      arCsv: "invoice_id,customer,issue_date,due_date,amount,status,paid_date\nINV-1,Bakery,2025-12-01,2025-12-16,1200.00,paid,2025-12-10",
    });
    const res = reconcileStripeAndBank(parsed.stripe, parsed.bank, parsed.ar, DEFAULT_RUN_CONFIG);
    expect(res.exceptions.filter((e) => e.ruleCode === "UNEXPLAINED_BANK_FLOW")).toHaveLength(1);
    expect(res.exceptions[0].dollarExposure).toBe(850);
  });
});
