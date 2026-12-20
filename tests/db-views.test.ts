import { describe, expect, it } from "vitest";
import { createInMemoryDb } from "@/lib/db/client";
import { queryAnalyticsViews } from "@/lib/db/repository";
import { loadWorkspaceLedgerCsvs } from "@/lib/ledgers";
import { runPreClosePipeline } from "@/lib/pipeline";

describe("PostgreSQL / PGlite SQL Analytics Views", () => {
  it("runs exact migrations and populates all 4 SQL views for all 3 Canadian datasets", async () => {
    const db = await createInMemoryDb();
    try {
      for (const key of ["north_harbour_roasters", "harbourside_court_club", "atlantic_marine_supply"] as const) {
        const ledger = loadWorkspaceLedgerCsvs(key);
        const res = await runPreClosePipeline(db, {
          companyName: ledger.meta.companyName,
          datasetKey: key,
          periodLabel: ledger.meta.periodLabel,
          asOfDate: ledger.meta.asOfDate,
          province: ledger.meta.province,
          bankCsv: ledger.bankCsv,
          stripeCsv: ledger.stripeCsv,
          apCsv: ledger.apCsv,
          arCsv: ledger.arCsv,
        });

        const views = await queryAnalyticsViews(db, res.runId);
        expect(views.monthlyPnl).toHaveLength(3); // Oct, Nov, Dec 2025
        expect(views.monthlyPnl[0].revenueMomPct).toBeNull();
        expect(views.monthlyPnl[1].revenueMomPct).not.toBeNull();
        expect(views.cashBuildBurn).toHaveLength(3);
        expect(views.cashBuildBurn[2].endingBalance).toBeGreaterThan(0);
        expect(views.arAging.length).toBeGreaterThanOrEqual(3);
        expect(views.arAging.some((b) => b.isHighRisk)).toBe(true);
        expect(views.exceptionSummary.length).toBeGreaterThanOrEqual(4);
      }
    } finally {
      await db.close();
    }
  });
});
