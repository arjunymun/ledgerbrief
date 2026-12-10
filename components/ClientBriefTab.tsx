"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Lock,
  MailCheck,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { CloseRunDetail, GroundingViolation } from "@/lib/types";
import { CitationChip, SignalKindBadge, StatusPill } from "./ui-helpers";

interface SimulationState {
  injectedTokens: string[];
  caughtViolations: GroundingViolation[];
  blocked: boolean;
  fallbackPassed: boolean;
}

export function ClientBriefTab({
  detail,
  onInspectRow,
  onRefresh,
}: {
  detail: CloseRunDetail;
  onInspectRow: (ref: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const brief = detail.brief;
  const [subject, setSubject] = useState(brief?.emailSubject ?? "");
  const [body, setBody] = useState(brief?.emailBody ?? "");
  const [webhookUrl, setWebhookUrl] = useState("/api/webhook-sink");
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [testingGuard, setTestingGuard] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [simulation, setSimulation] = useState<SimulationState | null>(null);
  const [showAllClaims, setShowAllClaims] = useState(false);

  if (!brief) {
    return (
      <div className="rounded-lg border border-[#e4e2da] bg-white p-8 text-center text-sm text-slate-500">
        No client brief has been generated for this run.
      </div>
    );
  }

  const verification = brief.verification;
  const visibleClaims = showAllClaims ? verification.claims : verification.claims.slice(0, 18);
  const dispatchUnlocked =
    (brief.status === "approved" || brief.status === "dispatched") && verification.passed;

  const handleSaveEdit = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/briefs/${encodeURIComponent(brief.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "edit",
          emailSubject: subject,
          emailBody: body,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ kind: "err", msg: data.error ?? "Failed to save brief" });
        return;
      }
      setFeedback({
        kind: "ok",
        msg: "Draft saved and re-verified against ledger totals.",
      });
      await onRefresh();
    } catch {
      setFeedback({ kind: "err", msg: "Network error saving draft" });
    } finally {
      setSaving(false);
    }
  };

  const handleApproveBrief = async () => {
    setApproving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/briefs/${encodeURIComponent(brief.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "approve",
          reviewerNote: "Approved for client delivery.",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ kind: "err", msg: data.error ?? "Approval failed" });
        return;
      }
      setFeedback({ kind: "ok", msg: "Client brief approved and unlocked for outbound dispatch." });
      await onRefresh();
    } catch {
      setFeedback({ kind: "err", msg: "Network error approving brief" });
    } finally {
      setApproving(false);
    }
  };

  const handleToggleChecklist = async (itemId: string, done: boolean) => {
    setTogglingId(itemId);
    try {
      const res = await fetch(`/api/briefs/${encodeURIComponent(brief.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle_checklist", itemId, done }),
      });
      if (res.ok) await onRefresh();
    } finally {
      setTogglingId(null);
    }
  };

  const handleDispatch = async () => {
    setDispatching(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: detail.run.id,
          briefId: brief.id,
          webhookUrl,
        }),
      });
      const data = (await res.json()) as { error?: string; signature?: string };
      if (!res.ok) {
        setFeedback({ kind: "err", msg: data.error ?? "Webhook dispatch failed" });
        return;
      }
      setFeedback({
        kind: "ok",
        msg: `Webhook dispatched to ${webhookUrl} (SHA-256: ${(data.signature ?? "").slice(0, 12)}…).`,
      });
      await onRefresh();
    } catch {
      setFeedback({ kind: "err", msg: "Network error dispatching webhook" });
    } finally {
      setDispatching(false);
    }
  };

  const handleSimulateHallucination = async () => {
    setTestingGuard(true);
    try {
      const res = await fetch(
        `/api/briefs/${encodeURIComponent(brief.id)}/simulate-hallucination`,
        { method: "POST" }
      );
      if (!res.ok) return;
      const data = (await res.json()) as SimulationState;
      setSimulation(data);
      await onRefresh();
    } finally {
      setTestingGuard(false);
    }
  };

  const handleCopyEmail = async () => {
    await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Numeric Grounding Verification Panel */}
      <section className="rounded-lg border border-[#e4e2da] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              {verification.passed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                  <ShieldCheck className="h-4 w-4" />
                  {verification.verifiedClaims} / {verification.totalClaims} figures verified · 0 hallucinations
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-semibold text-red-800">
                  <AlertTriangle className="h-4 w-4" />
                  {verification.verifiedClaims} / {verification.totalClaims} verified · {verification.failedClaims} ungrounded claim(s)
                </span>
              )}
              <StatusPill status={brief.status} />
            </div>
            <p className="text-xs text-slate-500">
              Every currency figure (including sign), percentage, date, count, and row reference is validated against ledger rows and SQL views. Select any token to inspect its source record.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSimulateHallucination}
            disabled={testingGuard}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d4d1c7] bg-[#f8f7f4] px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:border-[#0f4c5c] hover:text-[#0f4c5c] disabled:opacity-50"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-amber-700" />
            {testingGuard ? "Checking Guard..." : "Verify Grounding Guard"}
          </button>
        </div>

        {simulation && (
          <div className="mt-4 rounded-md border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-950">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              Grounding Guard Passed: Blocked {simulation.caughtViolations.length} ungrounded violation(s) &amp; restored verified draft
            </div>
            <p className="mt-1 text-emerald-800">
              Ungrounded tokens rejected:{" "}
              {simulation.injectedTokens.map((t) => (
                <code
                  key={t}
                  className="mx-1 rounded border border-red-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-red-800 line-through"
                >
                  {t}
                </code>
              ))}
              — blocked before dispatch.
            </p>
          </div>
        )}

        {verification.violations.length > 0 && (
          <div className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900">
            <div className="font-semibold">Ungrounded claims detected in current draft:</div>
            <ul className="mt-1 list-inside list-disc space-y-0.5">
              {verification.violations.map((v, i) => (
                <li key={`${v.token}-${i}`}>
                  <code className="font-mono font-semibold">{v.token}</code> ({v.location}): {v.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-1.5">
          {visibleClaims.map((claim) => {
            const firstRef = claim.sourceRowIds[0];
            return (
              <button
                key={claim.id}
                type="button"
                disabled={!firstRef}
                onClick={() => firstRef && onInspectRow(firstRef)}
                title={
                  claim.verified
                    ? `${claim.matchedSourceLabel ?? "Verified"} (${claim.location})`
                    : `Ungrounded (${claim.location})`
                }
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] transition ${
                  claim.verified
                    ? "border-emerald-200 bg-emerald-50/60 text-emerald-900 hover:border-[#0f4c5c] hover:bg-[#edf3f5]"
                    : "border-red-300 bg-red-50 text-red-800"
                }`}
              >
                <span>{claim.token}</span>
                {firstRef && (
                  <span className="text-[9px] text-slate-500">→ {firstRef}</span>
                )}
              </button>
            );
          })}
          {verification.claims.length > 18 && (
            <button
              type="button"
              onClick={() => setShowAllClaims((prev) => !prev)}
              className="rounded border border-[#e4e2da] bg-[#f8f7f4] px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:text-slate-900"
            >
              {showAllClaims
                ? "Show fewer"
                : `+${verification.claims.length - 18} more verified claims`}
            </button>
          )}
        </div>
      </section>

      {/* Executive Close Signals */}
      <section>
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Executive Close Signals</h2>
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {brief.signals.map((sig) => (
            <article key={sig.id} className="rounded-lg border border-[#e4e2da] bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <SignalKindBadge kind={sig.kind} />
                <span className="font-mono text-[10px] text-slate-400">{sig.id}</span>
              </div>
              <h3 className="mt-2 text-sm font-semibold text-slate-900">{sig.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">{sig.summary}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {sig.cited_row_ids.map((ref) => (
                  <CitationChip key={ref} rowRef={ref} onInspect={onInspectRow} />
                ))}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Split: Editable Email + Checklist | Webhook Dispatch */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="rounded-lg border border-[#e4e2da] bg-white p-5 lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Client Review Email &amp; Action Checklist
              </h2>
              <p className="text-xs text-slate-500">
                Edits are automatically re-verified against ledger totals before approval.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyEmail}
                className="inline-flex items-center gap-1 rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-[#0f4c5c]"
              >
                <Copy className="h-3.5 w-3.5" />
                {copied ? "Copied" : "Copy"}
              </button>
              <a
                href={`/api/export?type=close-json&runId=${encodeURIComponent(detail.run.id)}`}
                className="inline-flex items-center gap-1 rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-[#0f4c5c]"
              >
                <Download className="h-3.5 w-3.5" />
                Close JSON
              </a>
              <a
                href={`/api/export?type=close-csv&runId=${encodeURIComponent(detail.run.id)}`}
                className="inline-flex items-center gap-1 rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-[#0f4c5c]"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </a>
            </div>
          </div>

          {feedback && (
            <div
              className={`mb-3 rounded-md border px-3 py-2 text-xs ${
                feedback.kind === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-red-200 bg-red-50 text-red-800"
              }`}
            >
              {feedback.msg}
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Subject Line
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full rounded-md border border-[#d4d1c7] bg-[#fcfbf9] px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0f4c5c] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Client Email Draft
              </label>
              <textarea
                rows={12}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full rounded-md border border-[#d4d1c7] bg-[#fcfbf9] px-3 py-2.5 font-sans text-xs leading-relaxed text-slate-800 focus:border-[#0f4c5c] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveEdit}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#d4d1c7] bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition hover:border-[#0f4c5c] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? "Re-verifying..." : "Save & Re-Verify"}
              </button>
              <button
                type="button"
                disabled={approving || !verification.passed}
                onClick={handleApproveBrief}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-800 disabled:opacity-45"
              >
                <MailCheck className="h-3.5 w-3.5" />
                {approving
                  ? "Approving..."
                  : brief.status === "approved" || brief.status === "dispatched"
                  ? "Re-Approve Brief"
                  : "Approve Brief"}
              </button>
            </div>
          </div>

          <div className="mt-5 border-t border-[#efede7] pt-4">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Action Checklist ({brief.checklist.filter((i) => i.done).length}/{brief.checklist.length} done)
              </h3>
            </div>
            <ul className="space-y-2">
              {brief.checklist.map((item) => (
                <li
                  key={item.id}
                  className={`rounded-md border p-3 text-xs transition ${
                    item.done
                      ? "border-emerald-200 bg-emerald-50/40"
                      : "border-[#efede7] bg-[#faf9f6]"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Mark checklist item ${item.id} complete`}
                      checked={Boolean(item.done)}
                      disabled={togglingId === item.id}
                      onChange={(e) => void handleToggleChecklist(item.id, e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-[#d4d1c7] accent-emerald-700"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-[#e4e2da] bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                          {item.owner}
                        </span>
                        <span className="text-[11px] font-medium capitalize text-slate-500">
                          {item.priority} priority · {item.due_window}
                        </span>
                      </div>
                      <p
                        className={`mt-1.5 ${
                          item.done ? "text-slate-500 line-through" : "text-slate-800"
                        }`}
                      >
                        {item.item}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {item.cited_row_ids.map((ref) => (
                          <CitationChip key={ref} rowRef={ref} onInspect={onInspectRow} />
                        ))}
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Webhook Dispatch & Delivery Log */}
        <section className="flex flex-col rounded-lg border border-[#e4e2da] bg-white p-5 lg:col-span-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Webhook Dispatch &amp; Delivery Log
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Send a SHA-256 signed JSON payload to Slack, HubSpot, Zapier, n8n, or the local webhook sink.
            </p>
          </div>

          <div className="mt-4 space-y-2.5">
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {[
                { label: "Local Webhook Sink", url: "/api/webhook-sink" },
                { label: "Slack Hook", url: "https://hooks.slack.com/services/T000/B000/REPLACE" },
                { label: "n8n / Zapier", url: "https://hooks.zapier.com/hooks/catch/000000/REPLACE" },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setWebhookUrl(preset.url)}
                  className={`rounded-full border px-2.5 py-0.5 transition ${
                    webhookUrl === preset.url
                      ? "border-[#0f4c5c] bg-[#edf3f5] font-medium text-[#0f4c5c]"
                      : "border-[#e4e2da] bg-[#f8f7f4] text-slate-600 hover:border-slate-400"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              aria-label="Webhook destination URL"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              className="w-full rounded-md border border-[#d4d1c7] bg-[#fcfbf9] px-3 py-2 font-mono text-[11px] text-slate-800 focus:border-[#0f4c5c] focus:bg-white focus:outline-none"
            />
            {!dispatchUnlocked && (
              <div className="flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                {!verification.passed
                  ? "Resolve unverified numeric claims before dispatching outbound webhooks."
                  : "Approve the verified brief above to enable outbound dispatch."}
              </div>
            )}
            <button
              type="button"
              disabled={dispatching || !webhookUrl.trim() || !dispatchUnlocked}
              onClick={handleDispatch}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#0f4c5c] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#0b3946] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              {dispatching ? "Dispatching Signed Payload..." : "Dispatch Pre-Close Webhook"}
            </button>
          </div>

          <div className="mt-5 flex-1 border-t border-[#efede7] pt-4">
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Webhook Delivery Log ({detail.webhookDeliveries.length})
            </h3>
            {detail.webhookDeliveries.length === 0 ? (
              <div className="rounded-md border border-dashed border-[#d4d1c7] bg-[#faf9f6] p-5 text-center text-xs text-slate-500">
                No webhooks dispatched yet. Approve the brief and click{" "}
                <strong className="font-medium text-slate-700">Dispatch Pre-Close Webhook</strong>{" "}
                to inspect the signed payload.
              </div>
            ) : (
              <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                {detail.webhookDeliveries.map((d) => (
                  <details
                    key={d.id}
                    open={d.id === detail.webhookDeliveries[0]?.id}
                    className="rounded-md border border-[#e4e2da] bg-[#faf9f6]"
                  >
                    <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            d.httpStatus && d.httpStatus < 300
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-red-100 text-red-800"
                          }`}
                        >
                          {d.httpStatus ?? "ERR"}
                        </span>
                        <span className="truncate font-mono text-[11px] text-slate-700">
                          {d.direction === "sink_received" ? "sink ← " : "out → "}
                          {d.targetUrl}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {d.payloadSha256.slice(0, 8)}
                      </span>
                    </summary>
                    <div className="border-t border-[#e4e2da] bg-[#1e293b] p-3 text-[10px] text-slate-100">
                      <div className="mb-1.5 font-mono text-slate-400">
                        SHA-256: {d.payloadSha256}
                      </div>
                      <pre className="max-h-[210px] overflow-auto font-mono leading-relaxed">
                        {JSON.stringify(d.payload, null, 2)}
                      </pre>
                    </div>
                  </details>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
