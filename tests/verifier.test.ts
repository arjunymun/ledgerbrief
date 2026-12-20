import { describe, expect, it } from "vitest";
import { createInMemoryDb } from "@/lib/db/client";
import { loadWorkspaceLedgerCsvs } from "@/lib/ledgers";
import { runPreClosePipeline } from "@/lib/pipeline";
import { loadFactRegistryForRun } from "@/lib/fact-registry-loader";
import { simulateHallucinationCheck } from "@/lib/ai/brief-generator";
import { verifyBriefGrounding } from "@/lib/verifier";
import { queryAnalyticsViews } from "@/lib/db/repository";
import { formatCAD } from "@/lib/reconcile/money";
import { toJson } from "@/lib/db/client";
import type { ActionChecklistItem, ExecutiveSignal } from "@/lib/types";

describe("Numeric Grounding Verifier (lib/verifier.ts)", () => {
  it("verifies 100% of figures on the full North Harbour Roasters dataset and blocks ungrounded claims", async () => {
    const db = await createInMemoryDb();
    try {
      const ledger = loadWorkspaceLedgerCsvs("north_harbour_roasters");
      const res = await runPreClosePipeline(db, {
        companyName: ledger.meta.companyName,
        datasetKey: ledger.meta.key,
        periodLabel: ledger.meta.periodLabel,
        asOfDate: ledger.meta.asOfDate,
        province: ledger.meta.province,
        bankCsv: ledger.bankCsv,
        stripeCsv: ledger.stripeCsv,
        apCsv: ledger.apCsv,
        arCsv: ledger.arCsv,
      });
      expect(res.groundingPassed).toBe(true);

      const registry = await loadFactRegistryForRun(db, res.runId);
      expect(registry).not.toBeNull();
      const briefRows = await db.query<Record<string, unknown>>(
        `SELECT * FROM client_briefs WHERE run_id = $1 LIMIT 1`,
        [res.runId]
      );
      const draft = {
        executive_signals: toJson<ExecutiveSignal[]>(briefRows[0].signals_json, []),
        email_subject: String(briefRows[0].email_subject),
        email_body: String(briefRows[0].email_body),
        action_checklist: toJson<ActionChecklistItem[]>(briefRows[0].checklist_json, []),
      };

      const cleanReport = verifyBriefGrounding(draft, registry!);
      expect(cleanReport.passed).toBe(true);
      expect(cleanReport.totalClaims).toBeGreaterThan(15);
      expect(cleanReport.failedClaims).toBe(0);

      // Inject ungrounded currency + nonexistent row ID
      const sim = simulateHallucinationCheck(draft, registry!);
      expect(sim.blocked).toBe(true);
      expect(sim.caughtViolations.some((v) => v.token === "$99,876.54")).toBe(true);
      expect(sim.caughtViolations.some((v) => v.token === "AP-999")).toBe(true);
      expect(sim.fallbackPassed).toBe(true);

      // Sign-flip check: North Harbour Q4 cumulative net cash flow is negative (burn)
      const views = await queryAnalyticsViews(db, res.runId);
      const q4NetCash = views.cashBuildBurn.at(-1)?.rollingNetCash ?? 0;
      expect(q4NetCash).toBeLessThan(0);
      const flippedToken = `+${formatCAD(Math.abs(q4NetCash))}`;
      const signFlipped = {
        ...draft,
        email_body: `${draft.email_body}\nIncorrect cash line: ${flippedToken} net cash build.`,
      };
      const signReport = verifyBriefGrounding(signFlipped, registry!);
      expect(signReport.passed).toBe(false);
      expect(
        signReport.violations.some((v) => v.token === flippedToken && v.reason.includes("Sign mismatch"))
      ).toBe(true);
    } finally {
      await db.close();
    }
  });
});
