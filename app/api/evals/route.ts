import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { listEvalRuns } from "@/lib/db/repository";
import { runEvalSuite } from "@/evals/lib";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const evalRuns = await listEvalRuns(db);
    return NextResponse.json({ evalRuns });
  } catch (err) {
    console.error("GET /api/evals failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load eval runs" },
      { status: 500 }
    );
  }
}

export async function POST() {
  try {
    const db = await getDb();
    const saved = await runEvalSuite(db);
    const evalRuns = await listEvalRuns(db);
    return NextResponse.json({ evalRun: saved, evalRuns }, { status: 201 });
  } catch (err) {
    console.error("POST /api/evals failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Eval runner failed" },
      { status: 500 }
    );
  }
}
