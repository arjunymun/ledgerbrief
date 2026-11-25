import { NextResponse } from "next/server";
import { getDb, toJson } from "@/lib/db/client";
import { recordAuditEvent } from "@/lib/db/audit";
import { loadFactRegistryForRun } from "@/lib/fact-registry-loader";
import { simulateHallucinationCheck } from "@/lib/ai/brief-generator";
import type { ActionChecklistItem, ExecutiveSignal } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = await getDb();
    const rows = await db.query<Record<string, unknown>>(
      `SELECT * FROM client_briefs WHERE id = $1`,
      [id]
    );
    if (rows.length === 0) {
      return NextResponse.json({ error: "Client brief not found" }, { status: 404 });
    }
    const row = rows[0];
    const runId = String(row.run_id);
    const registry = await loadFactRegistryForRun(db, runId);
    if (!registry) {
      return NextResponse.json({ error: "Close run context not found" }, { status: 404 });
    }

    const simulation = simulateHallucinationCheck(
      {
        executive_signals: toJson<ExecutiveSignal[]>(row.signals_json, []),
        email_subject: String(row.email_subject),
        email_body: String(row.email_body),
        action_checklist: toJson<ActionChecklistItem[]>(row.checklist_json, []),
      },
      registry
    );

    await recordAuditEvent(db, {
      runId,
      action: "HALLUCINATION_GUARD_TESTED",
      entityType: "client_brief",
      entityId: id,
      actor: "verifier-test",
      payload: {
        injectedTokens: simulation.injectedTokens,
        blocked: simulation.blocked,
        violationCount: simulation.caughtViolations.length,
        fallbackPassed: simulation.fallbackPassed,
      },
    });

    return NextResponse.json(simulation);
  } catch (err) {
    console.error("POST /api/briefs/[id]/simulate-hallucination failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Simulation failed" },
      { status: 500 }
    );
  }
}
