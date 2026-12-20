import { describe, expect, it } from "vitest";
import { parseLedgerCsvBundle } from "@/lib/reconcile/csv-parser";
import { runDeterministicAnomalyRules } from "@/lib/reconcile/anomaly-rules";
import { DEFAULT_RUN_CONFIG } from "@/lib/types";

describe("Deterministic Anomaly & Tax Rules", () => {
  it("buckets AR aging accurately relative to as_of_date", () => {
    const parsed = parseLedgerCsvBundle({
      bankCsv: "",
      stripeCsv: "",
      apCsv: "",
      arCsv: [
        "invoice_id,customer,issue_date,due_date,amount,status,paid_date",
        "INV-CUR,Current Co,2025-12-01,2025-12-20,500.00,open,",
        "INV-35,Mid Co,2025-11-01,2025-11-26,600.00,open,",
        "INV-50,High Co,2025-10-20,2025-11-11,700.00,overdue,",
        "INV-70,Crit Co,2025-10-01,2025-10-22,800.00,overdue,",
        "INV-PAID,Paid Co,2025-10-01,2025-10-15,900.00,paid,2025-10-14",
      ].join("\n"),
    });
    const excs = runDeterministicAnomalyRules({
      asOfDate: "2025-12-31",
      ...parsed,
      config: DEFAULT_RUN_CONFIG,
    });
    expect(excs.filter((e) => e.ruleCode === "AR_OVERDUE_MEDIUM")).toHaveLength(1);
    expect(excs.filter((e) => e.ruleCode === "AR_OVERDUE_HIGH")).toHaveLength(2);
    expect(excs.some((e) => e.severity === "critical" && e.title.includes("INV-70"))).toBe(true);
    expect(excs.some((e) => e.title.includes("INV-PAID") || e.title.includes("INV-CUR"))).toBe(false);
  });

  it("detects exact duplicates, near-duplicates within 3d, and ignores bills 10d apart", () => {
    const parsed = parseLedgerCsvBundle({
      bankCsv: "",
      stripeCsv: "",
      apCsv: [
        "bill_id,vendor,bill_date,due_date,subtotal,tax_amount,total,tax_code,category,receipt_attached,memo",
        "B-1,Acme Inc.,2025-12-01,2025-12-16,100.00,15.00,115.00,NL_HST_15,Office,true,a",
        "B-1,Acme Inc.,2025-12-01,2025-12-16,100.00,15.00,115.00,NL_HST_15,Office,true,dup",
        "B-2,Beta Co,2025-12-04,2025-12-19,200.00,30.00,230.00,NL_HST_15,COGS,true,a",
        "B-3,Beta Co,2025-12-06,2025-12-21,200.00,30.00,230.00,NL_HST_15,COGS,true,b",
        "B-4,Gamma Ltd,2025-12-01,2025-12-16,300.00,45.00,345.00,NL_HST_15,Rent,true,r1",
        "B-5,Gamma Ltd,2025-12-12,2025-12-27,300.00,45.00,345.00,NL_HST_15,Rent,true,r2",
      ].join("\n"),
      arCsv: "",
    });
    const excs = runDeterministicAnomalyRules({
      asOfDate: "2025-12-31",
      ...parsed,
      config: DEFAULT_RUN_CONFIG,
    });
    expect(excs.filter((e) => e.ruleCode === "DUPLICATE_AP_EXACT")).toHaveLength(1);
    expect(excs.filter((e) => e.ruleCode === "DUPLICATE_AP_NEAR")).toHaveLength(1);
  });

  it("enforces Canadian HST/GST codes, missing receipt threshold ($150), MoM spikes, and round contractor checks", () => {
    const parsed = parseLedgerCsvBundle({
      bankCsv: "",
      stripeCsv: "",
      apCsv: [
        "bill_id,vendor,bill_date,due_date,subtotal,tax_amount,total,tax_code,category,receipt_attached,memo",
        "B-TAX-OK,Utility,2025-11-10,2025-11-25,1000.00,150.00,1150.00,NL_HST_15,Marketing,true,ok",
        "B-TAX-BAD,Vendor X,2025-12-10,2025-12-25,2000.00,260.00,2260.00,NL_HST_15,Marketing,true,charged 13%",
        "B-SMALL,Coffee,2025-12-11,2025-12-26,100.00,15.00,115.00,NL_HST_15,Office,false,under 150",
        "B-BIG,Repair,2025-12-12,2025-12-27,400.00,60.00,460.00,NL_HST_15,Maintenance,false,over 150",
        "B-CONT,Advisor,2025-12-15,2025-12-30,4500.00,0.00,4500.00,EXEMPT_0,Uncategorized,false,flat fee",
      ].join("\n"),
      arCsv: "",
    });
    const excs = runDeterministicAnomalyRules({
      asOfDate: "2025-12-31",
      ...parsed,
      config: DEFAULT_RUN_CONFIG,
    });
    const codes = excs.map((e) => e.ruleCode);
    expect(codes.filter((c) => c === "TAX_RATE_MISMATCH")).toHaveLength(1);
    expect(codes.filter((c) => c === "MISSING_RECEIPT")).toHaveLength(2); // B-BIG and B-CONT, NOT B-SMALL
    expect(codes).toContain("MOM_OPEX_SPIKE");
    expect(codes).toContain("SUSPICIOUS_CONTRACTOR_ROUND");
  });
});
