import type { DbClient } from "./client";
import { loadWorkspaceLedgerCsvs } from "@/lib/ledgers";
import { runPreClosePipeline } from "@/lib/pipeline";

let seedPromise: Promise<string> | null = null;

/**
 * Ensures North Harbour Roasters Inc. is pre-seeded on first cold boot
 * so opening LedgerBrief lands directly on a real completed Q4 close.
 */
export async function ensureInitialSeed(db: DbClient): Promise<string> {
  const existing = await db.query<{ id: string }>(
    `SELECT id FROM close_runs ORDER BY created_at DESC LIMIT 1`
  );
  if (existing.length > 0) {
    return existing[0].id;
  }

  if (seedPromise) {
    return seedPromise;
  }

  seedPromise = (async () => {
    // Re-check inside lock
    const checkAgain = await db.query<{ id: string }>(
      `SELECT id FROM close_runs ORDER BY created_at DESC LIMIT 1`
    );
    if (checkAgain.length > 0) return checkAgain[0].id;

    const ledger = loadWorkspaceLedgerCsvs("north_harbour_roasters");
    const result = await runPreClosePipeline(db, {
      companyName: ledger.meta.companyName,
      datasetKey: ledger.meta.key,
      periodLabel: ledger.meta.periodLabel,
      asOfDate: ledger.meta.asOfDate,
      province: ledger.meta.province,
      bankCsv: ledger.bankCsv,
      stripeCsv: ledger.stripeCsv,
      apCsv: ledger.apCsv,
      arCsv: ledger.arCsv,
      actor: "auto-seed",
    });
    return result.runId;
  })();

  try {
    return await seedPromise;
  } finally {
    seedPromise = null;
  }
}
