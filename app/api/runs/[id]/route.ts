import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { getCloseRunDetail } from "@/lib/db/repository";
import { resolveAiProvider } from "@/lib/ai/provider";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = await getDb();
    const aiProvider = resolveAiProvider();
    const detail = await getCloseRunDetail(db, id, aiProvider);
    if (!detail) {
      return NextResponse.json({ error: "Close run not found" }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch (err) {
    console.error("GET /api/runs/[id] failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load run detail" },
      { status: 500 }
    );
  }
}
