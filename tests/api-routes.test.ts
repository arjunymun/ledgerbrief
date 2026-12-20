import { beforeEach, describe, expect, it } from "vitest";
import { getDb, resetDbForTesting } from "@/lib/db/client";
import { GET as getRuns, POST as postRun } from "@/app/api/runs/route";
import { GET as getRunDetail } from "@/app/api/runs/[id]/route";
import { PATCH as patchException } from "@/app/api/exceptions/[id]/route";
import { PATCH as patchBrief } from "@/app/api/briefs/[id]/route";
import { POST as simulateHallucination } from "@/app/api/briefs/[id]/simulate-hallucination/route";
import { POST as postDispatch } from "@/app/api/dispatch/route";
import { GET as getWebhookSink } from "@/app/api/webhook-sink/route";
import { POST as postReceipt } from "@/app/api/intake/receipt/route";
import { GET as getExport } from "@/app/api/export/route";
import { POST as postEval } from "@/app/api/evals/route";

describe("API Route Integration Flow", () => {
  beforeEach(async () => {
    await resetDbForTesting();
    if (process.env.DATABASE_URL?.trim()) {
      const db = await getDb();
      await db.exec(
        "TRUNCATE TABLE webhook_deliveries, audit_events, eval_runs, client_briefs, exceptions, reconciliation_matches, invoices_ar, invoices_ap, stripe_payouts, bank_transactions, close_runs CASCADE;"
      );
    }
  });

  it("supports seed, dataset run, HITL approve/dismiss, brief approve, hallucination guard, receipt match, webhook sink, export, and evals", async () => {
    // 1. Auto-seed on GET /api/runs
    const runsRes = await getRuns();
    expect(runsRes.status).toBe(200);
    const runsData = (await runsRes.json()) as {
      activeRunId: string;
      dbLabel: string;
      aiProvider: { badgeLabel: string };
    };
    const expectedDbLabel = process.env.DATABASE_URL?.trim()
      ? "DB: PostgreSQL"
      : "DB: PGlite (Local)";
    expect(runsData.dbLabel).toBe(expectedDbLabel);
    expect(runsData.aiProvider.badgeLabel).toBe("AI: Deterministic Mode");

    // 2. Load detail
    const detailRes = await getRunDetail(new Request("http://localhost/api/runs/x"), {
      params: Promise.resolve({ id: runsData.activeRunId }),
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      run: { id: string };
      exceptions: Array<{ id: string }>;
      brief: { id: string };
    };
    expect(detail.exceptions.length).toBeGreaterThan(5);

    // 3. HITL approve & dismiss (dismiss requires reason)
    const badDismiss = await patchException(
      new Request("http://localhost/api/exceptions/x", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismiss", note: "" }),
      }),
      { params: Promise.resolve({ id: detail.exceptions[0].id }) }
    );
    expect(badDismiss.status).toBe(400);

    const approveRes = await patchException(
      new Request("http://localhost/api/exceptions/x", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", note: "Confirmed with client" }),
      }),
      { params: Promise.resolve({ id: detail.exceptions[0].id }) }
    );
    expect(approveRes.status).toBe(200);

    // 4. Backend HITL gate rejects dispatch while brief is pending_review
    const blockedDispatch = await postDispatch(
      new Request("http://localhost/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: detail.run.id,
          briefId: detail.brief.id,
          webhookUrl: "/api/webhook-sink",
        }),
      })
    );
    expect(blockedDispatch.status).toBe(409);

    // Hallucination simulation guard + checklist toggle + brief approve
    const simRes = await simulateHallucination(
      new Request("http://localhost/api/briefs/x/simulate-hallucination", { method: "POST" }),
      { params: Promise.resolve({ id: detail.brief.id }) }
    );
    expect(simRes.status).toBe(200);
    const simData = (await simRes.json()) as { blocked: boolean; fallbackPassed: boolean };
    expect(simData.blocked).toBe(true);
    expect(simData.fallbackPassed).toBe(true);

    const toggleRes = await patchBrief(
      new Request("http://localhost/api/briefs/x", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_checklist",
          itemId: "CHK-01",
          done: true,
        }),
      }),
      { params: Promise.resolve({ id: detail.brief.id }) }
    );
    expect(toggleRes.status).toBe(200);
    const toggledData = (await toggleRes.json()) as {
      brief: { checklist: Array<{ id: string; done?: boolean }>; status: string };
    };
    expect(toggledData.brief.checklist.find((i) => i.id === "CHK-01")?.done).toBe(true);
    expect(toggledData.brief.status).toBe("pending_review");

    const briefApprove = await patchBrief(
      new Request("http://localhost/api/briefs/x", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve" }),
      }),
      { params: Promise.resolve({ id: detail.brief.id }) }
    );
    expect(briefApprove.status).toBe(200);

    // 5. Receipt auto-match
    const receiptRes = await postReceipt(
      new Request("http://localhost/api/intake/receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: detail.run.id,
          filename: "qve.txt",
          text: "QUIDI VIDI EQUIPMENT SERVICE\nDate: 2025-12-17\nSubtotal: $760.00\nTax (NL HST 15%): $114.00\nTotal: $874.00",
        }),
      })
    );
    expect(receiptRes.status).toBe(200);
    const receiptData = (await receiptRes.json()) as { matchedApRow: { rowRef: string } | null };
    expect(receiptData.matchedApRow).not.toBeNull();

    // 6. Webhook dispatch -> built-in sink
    const dispRes = await postDispatch(
      new Request("http://localhost/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: detail.run.id,
          briefId: detail.brief.id,
          webhookUrl: "/api/webhook-sink",
        }),
      })
    );
    expect(dispRes.status).toBe(200);
    const sinkRes = await getWebhookSink(
      new Request(`http://localhost/api/webhook-sink?runId=${detail.run.id}`)
    );
    const sinkData = (await sinkRes.json()) as { deliveries: unknown[] };
    expect(sinkData.deliveries.length).toBeGreaterThanOrEqual(2);

    // 7. Harbourside dataset trigger & BI CSV export
    const hccRes = await postRun(
      new Request("http://localhost/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ datasetKey: "harbourside_court_club" }),
      })
    );
    expect(hccRes.status).toBe(201);

    const exportRes = await getExport(
      new Request(`http://localhost/api/export?type=bi-csv&runId=${detail.run.id}`)
    );
    expect(exportRes.status).toBe(200);
    expect(await exportRes.text()).toContain("v_monthly_pnl");

    // 8. Live eval run persisted
    const evalRes = await postEval();
    expect(evalRes.status).toBe(201);
    const evalData = (await evalRes.json()) as {
      evalRun: { passedCases: number; totalCases: number; groundingPassRate: number; injectionBlockRate: number };
    };
    expect(evalData.evalRun.passedCases).toBe(25);
    expect(evalData.evalRun.totalCases).toBe(25);
    expect(evalData.evalRun.groundingPassRate).toBe(1);
    expect(evalData.evalRun.injectionBlockRate).toBe(1);
  });
});
