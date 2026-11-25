import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { ensureInitialSeed } from "@/lib/db/seed";
import { getCloseRunDetail, listCloseRuns } from "@/lib/db/repository";
import { resolveAiProvider } from "@/lib/ai/provider";
import { loadWorkspaceLedgerCsvs, CLIENT_WORKSPACES } from "@/lib/ledgers";
import { runPreClosePipeline } from "@/lib/pipeline";
import { RunConfigSchema } from "@/lib/reconcile/schemas";

export const dynamic = "force-dynamic";

const TriggerRunSchema = z.object({
  datasetKey: z.enum(["north_harbour_roasters", "harbourside_court_club", "atlantic_marine_supply"]),
  config: RunConfigSchema.partial().optional(),
});

export async function GET() {
  try {
    const db = await getDb();
    const activeRunId = await ensureInitialSeed(db);
    const runs = await listCloseRuns(db);
    const aiProvider = resolveAiProvider();

    return NextResponse.json({
      runs,
      activeRunId: runs[0]?.id ?? activeRunId,
      dbMode: db.mode,
      dbLabel: db.label,
      aiProvider,
      datasets: CLIENT_WORKSPACES,
    });
  } catch (err) {
    console.error("GET /api/runs failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load close runs" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = TriggerRunSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const db = await getDb();
    const ledger = loadWorkspaceLedgerCsvs(parsed.data.datasetKey);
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
      config: parsed.data.config,
      actor: "operator",
    });

    const aiProvider = resolveAiProvider();
    const detail = await getCloseRunDetail(db, result.runId, aiProvider);
    const runs = await listCloseRuns(db);

    return NextResponse.json(
      { runId: result.runId, detail, runs },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/runs failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to execute pipeline" },
      { status: 500 }
    );
  }
}
