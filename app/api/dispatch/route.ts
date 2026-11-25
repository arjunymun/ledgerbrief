import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, toJson } from "@/lib/db/client";
import { recordAuditEvent, sha256Payload } from "@/lib/db/audit";
import { listWebhookDeliveries, recordWebhookDelivery } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

const DispatchSchema = z.object({
  runId: z.string().min(1),
  briefId: z.string().min(1),
  webhookUrl: z.string().trim().min(1).default("/api/webhook-sink"),
});

function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = DispatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid dispatch payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { runId, briefId, webhookUrl } = parsed.data;
    const db = await getDb();

    const [runRows, briefRows, excRows] = await Promise.all([
      db.query<Record<string, unknown>>(`SELECT * FROM close_runs WHERE id = $1`, [runId]),
      db.query<Record<string, unknown>>(`SELECT * FROM client_briefs WHERE id = $1`, [briefId]),
      db.query<Record<string, unknown>>(
        `SELECT exc_ref, rule_code, severity, title, dollar_exposure, status, cited_row_ids
         FROM exceptions WHERE run_id = $1 ORDER BY exc_ref ASC`,
        [runId]
      ),
    ]);

    if (runRows.length === 0 || briefRows.length === 0) {
      return NextResponse.json({ error: "Run or brief not found" }, { status: 404 });
    }

    const run = runRows[0];
    const brief = briefRows[0];
    const briefStatus = String(brief.status);
    const verificationSummary = toJson<{
      passed?: boolean;
      verifiedClaims?: number;
      totalClaims?: number;
    }>(brief.verification_json, {});

    if (briefStatus !== "approved" && briefStatus !== "dispatched") {
      return NextResponse.json(
        { error: "Approve the client brief before dispatching outbound webhooks." },
        { status: 409 }
      );
    }

    if (!verificationSummary.passed) {
      return NextResponse.json(
        { error: "Resolve unverified numeric claims before dispatching outbound webhooks." },
        { status: 409 }
      );
    }

    const payload: Record<string, unknown> = {
      event: "ledgerbrief.pre_close.ready",
      dispatchedAt: new Date().toISOString(),
      run: {
        id: String(run.id),
        companyName: String(run.company_name),
        periodLabel: String(run.period_label),
        province: String(run.province),
        currency: String(run.currency),
        stats: toJson(run.stats_json, {}),
      },
      brief: {
        id: String(brief.id),
        status: String(brief.status),
        aiProvider: String(brief.ai_provider),
        emailSubject: String(brief.email_subject),
        emailBody: String(brief.email_body),
        signals: toJson(brief.signals_json, []),
        checklist: toJson(brief.checklist_json, []),
        groundingSummary: (() => {
          const v = toJson<{ passed?: boolean; verifiedClaims?: number; totalClaims?: number }>(
            brief.verification_json,
            {}
          );
          return {
            passed: Boolean(v.passed),
            verifiedClaims: v.verifiedClaims ?? 0,
            totalClaims: v.totalClaims ?? 0,
          };
        })(),
      },
      exceptions: excRows.map((e) => ({
        excRef: String(e.exc_ref),
        ruleCode: String(e.rule_code),
        severity: String(e.severity),
        title: String(e.title),
        dollarExposure: Number(e.dollar_exposure),
        status: String(e.status),
        citedRowIds: toJson(e.cited_row_ids, []),
      })),
    };

    const signature = sha256Payload(payload);
    const isBuiltInSink =
      webhookUrl === "/api/webhook-sink" || webhookUrl.endsWith("/api/webhook-sink");

    let httpStatus = 200;
    let responsePreview = "";

    if (isBuiltInSink) {
      // Built-in local webhook receiver captures exact dispatched payload with zero external setup
      const sinkRecord = await recordWebhookDelivery(db, {
        runId,
        briefId,
        targetUrl: "/api/webhook-sink",
        direction: "sink_received",
        httpStatus: 200,
        payload,
        responsePreview: JSON.stringify({
          ok: true,
          receiver: "built-in-webhook-sink",
          signature,
        }),
      });
      responsePreview = JSON.stringify({
        ok: true,
        sinkDeliveryId: sinkRecord.id,
        signature,
      });
    } else {
      if (!isSafeExternalHttpsUrl(webhookUrl)) {
        return NextResponse.json(
          {
            error:
              "External webhooks must use public https:// URLs (Slack, HubSpot, Zapier, n8n), or use built-in /api/webhook-sink.",
          },
          { status: 400 }
        );
      }
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-LedgerBrief-Signature": `sha256=${signature}`,
          "X-LedgerBrief-Event": "ledgerbrief.pre_close.ready",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      httpStatus = res.status;
      responsePreview = (await res.text()).slice(0, 400);
    }

    const outboundRecord = await recordWebhookDelivery(db, {
      runId,
      briefId,
      targetUrl: isBuiltInSink ? "/api/webhook-sink" : webhookUrl,
      direction: "outbound",
      httpStatus,
      payload,
      responsePreview,
    });

    const now = new Date().toISOString();
    await db.query(
      `UPDATE client_briefs SET status = 'dispatched', dispatched_at = $1 WHERE id = $2`,
      [now, briefId]
    );
    await db.query(
      `UPDATE close_runs SET status = 'dispatched', updated_at = NOW() WHERE id = $1`,
      [runId]
    );

    await recordAuditEvent(db, {
      runId,
      action: "WEBHOOK_DISPATCHED",
      entityType: "webhook_delivery",
      entityId: outboundRecord.id,
      actor: "operator",
      payload: {
        briefId,
        targetUrl: outboundRecord.targetUrl,
        httpStatus,
        signature,
        isBuiltInSink,
      },
    });

    const deliveries = await listWebhookDeliveries(db, runId);

    return NextResponse.json({
      ok: httpStatus >= 200 && httpStatus < 300,
      delivery: outboundRecord,
      deliveries,
      signature,
      dispatchedAt: now,
    });
  } catch (err) {
    console.error("POST /api/dispatch failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Webhook dispatch failed" },
      { status: 500 }
    );
  }
}
