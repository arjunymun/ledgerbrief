import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { listWebhookDeliveries, recordWebhookDelivery } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const runId = searchParams.get("runId") ?? undefined;
    const db = await getDb();
    const deliveries = await listWebhookDeliveries(db, runId);
    return NextResponse.json({ deliveries });
  } catch (err) {
    console.error("GET /api/webhook-sink failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list webhook deliveries" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const payload = (await req.json()) as Record<string, unknown>;
    const db = await getDb();
    const runObj = payload.run as { id?: string } | undefined;
    const briefObj = payload.brief as { id?: string } | undefined;

    const saved = await recordWebhookDelivery(db, {
      runId: runObj?.id ?? null,
      briefId: briefObj?.id ?? null,
      targetUrl: "/api/webhook-sink",
      direction: "sink_received",
      httpStatus: 200,
      payload,
      responsePreview: JSON.stringify({ ok: true, receiver: "built-in-webhook-sink" }),
    });

    return NextResponse.json({
      ok: true,
      deliveryId: saved.id,
      sha256: saved.payloadSha256,
      receivedAt: saved.createdAt,
    });
  } catch (err) {
    console.error("POST /api/webhook-sink failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to record webhook" },
      { status: 400 }
    );
  }
}
