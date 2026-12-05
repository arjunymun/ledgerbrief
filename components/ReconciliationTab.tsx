"use client";

import React, { useState } from "react";
import { Check, Filter, GitCompareArrows, X } from "lucide-react";
import type { CloseRunDetail, ExceptionRecord } from "@/lib/types";
import {
  CitationChip,
  fmtCAD,
  formatCategoryLabel,
  formatRuleCode,
  SeverityPill,
  StatusPill,
} from "./ui-helpers";

export function ReconciliationTab({
  detail,
  onInspectRow,
  onExceptionUpdated,
}: {
  detail: CloseRunDetail;
  onInspectRow: (ref: string) => void;
  onExceptionUpdated: () => Promise<void>;
}) {
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const categories = Array.from(new Set(detail.exceptions.map((e) => e.category))).sort();

  const filteredExceptions = detail.exceptions.filter((exc) => {
    if (severityFilter !== "all" && exc.severity !== severityFilter) return false;
    if (statusFilter !== "all" && exc.status !== statusFilter) return false;
    if (categoryFilter !== "all" && exc.category !== categoryFilter) return false;
    return true;
  });

  const handleAction = async (
    exc: ExceptionRecord,
    action: "approve" | "dismiss",
    note?: string
  ) => {
    setBusyId(exc.id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/exceptions/${encodeURIComponent(exc.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          note: note?.trim() || (action === "approve" ? "Approved during pre-close review" : ""),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error ?? "Failed to update exception");
        return;
      }
      setDismissingId(null);
      setDismissReason("");
      await onExceptionUpdated();
    } catch {
      setErrorMsg("Network error updating exception status");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Stripe <-> Bank Settlement Matcher */}
      <section className="rounded-lg border border-[#e4e2da] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4e2da] px-5 py-4">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-[#0f4c5c]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Stripe ↔ Bank Settlement Reconciliation
              </h2>
              <p className="text-xs text-slate-500">
                Deterministic integer-cent matching across {detail.run.config.minLagBusinessDays}–{detail.run.config.maxLagBusinessDays} business-day lag window · Gross − Fee = Net
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 text-xs tabular-nums">
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-800">
              {detail.run.stats.matchedStripeCount} Matched
            </span>
            {detail.run.stats.unmatchedStripeCount > 0 && (
              <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 font-medium text-red-800">
                {detail.run.stats.unmatchedStripeCount} Unmatched
              </span>
            )}
          </div>
        </div>
        <div className="max-h-[340px] overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-[#e4e2da] bg-[#f8f7f4] text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Stripe Payout</th>
                <th className="px-3 py-2.5 text-right font-medium">Gross</th>
                <th className="px-3 py-2.5 text-right font-medium">Fee</th>
                <th className="px-3 py-2.5 text-right font-medium">Net</th>
                <th className="px-3 py-2.5 font-medium">Bank Row</th>
                <th className="px-3 py-2.5 text-right font-medium">Lag</th>
                <th className="px-5 py-2.5 font-medium">Explanation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efede7]">
              {detail.matches.map((m) => (
                <tr key={m.id} className="hover:bg-[#faf9f6]">
                  <td className="px-5 py-2.5 whitespace-nowrap">
                    <StatusPill status={m.matchType} />
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {m.stripeRowRef ? (
                      <div className="flex items-center gap-1.5">
                        <CitationChip rowRef={m.stripeRowRef} onInspect={onInspectRow} />
                        <span className="font-mono text-[11px] text-slate-500">
                          {m.stripePayoutCode}
                        </span>
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-slate-700">
                    {m.stripeRowRef ? fmtCAD(m.grossAmount) : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-slate-500">
                    {m.stripeRowRef ? `−${fmtCAD(m.feeAmount)}` : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap font-medium tabular-nums text-slate-900">
                    {m.stripeRowRef ? fmtCAD(m.netAmount) : fmtCAD(m.bankAmount)}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {m.bankRowRef ? (
                      <CitationChip rowRef={m.bankRowRef} onInspect={onInspectRow} />
                    ) : (
                      <span className="text-xs font-medium text-red-700">Missing</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums text-slate-600">
                    {m.lagBusinessDays !== null ? `${m.lagBusinessDays} bd` : "—"}
                  </td>
                  <td className="px-5 py-2.5 text-[11px] leading-snug text-slate-600">
                    {m.explanation}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Filterable Exception Queue with HITL Controls */}
      <section className="rounded-lg border border-[#e4e2da] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4e2da] px-5 py-4">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-[#0f4c5c]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Pre-Close Exception Queue ({filteredExceptions.length} of {detail.exceptions.length})
              </h2>
              <p className="text-xs text-slate-500">
                Every action writes an append-only SHA-256 record to <code className="font-mono text-[11px]">audit_events</code>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0f4c5c] focus:outline-none"
            >
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0f4c5c] focus:outline-none"
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {formatCategoryLabel(cat)}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0f4c5c] focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="pending_review">Pending Review</option>
              <option value="approved">Approved</option>
              <option value="dismissed">Dismissed</option>
            </select>
          </div>
        </div>

        {errorMsg && (
          <div className="border-b border-red-200 bg-red-50 px-5 py-2 text-xs text-red-800">
            {errorMsg}
          </div>
        )}

        <div className="divide-y divide-[#efede7]">
          {filteredExceptions.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              No exceptions match the active filters.
            </div>
          ) : (
            filteredExceptions.map((exc) => {
              const isBusy = busyId === exc.id;
              const isDismissing = dismissingId === exc.id;
              return (
                <div key={exc.id} className="px-5 py-4 transition hover:bg-[#faf9f6]">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-semibold text-slate-600">
                          {exc.excRef}
                        </span>
                        <SeverityPill severity={exc.severity} />
                        <StatusPill status={exc.status} />
                        <span className="rounded bg-[#f2f1ec] px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          {formatRuleCode(exc.ruleCode)}
                        </span>
                      </div>
                      <h3 className="text-sm font-medium text-slate-900">{exc.title}</h3>
                      <p className="text-xs leading-relaxed text-slate-600">{exc.description}</p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[11px] text-slate-500">Citations:</span>
                        {exc.citedRowIds.length > 0 ? (
                          exc.citedRowIds.map((ref) => (
                            <CitationChip key={ref} rowRef={ref} onInspect={onInspectRow} />
                          ))
                        ) : (
                          <span className="text-[11px] italic text-slate-400">
                            Data-quality diagnostic
                          </span>
                        )}
                      </div>
                      {exc.reviewerNote && (
                        <p className="rounded border border-[#e4e2da] bg-[#f8f7f4] px-2.5 py-1.5 text-[11px] text-slate-600">
                          <span className="font-medium text-slate-700">Reviewer note:</span>{" "}
                          {exc.reviewerNote}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-2">
                      <div className="text-right">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500">
                          Exposure
                        </div>
                        <div className="text-sm font-semibold tabular-nums text-slate-900">
                          {fmtCAD(exc.dollarExposure)}
                        </div>
                      </div>

                      {exc.status !== "approved" && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleAction(exc, "approve")}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-700 bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve
                          </button>
                          {exc.status !== "dismissed" && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setDismissingId(isDismissing ? null : exc.id);
                                setDismissReason("");
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-slate-500 disabled:opacity-50"
                            >
                              <X className="h-3.5 w-3.5" />
                              Dismiss
                            </button>
                          )}
                        </div>
                      )}
                      {exc.status === "approved" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setDismissingId(isDismissing ? null : exc.id);
                            setDismissReason("");
                          }}
                          className="text-[11px] font-medium text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline"
                        >
                          Dismiss instead
                        </button>
                      )}
                    </div>
                  </div>

                  {isDismissing && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[#e4e2da] bg-[#f8f7f4] p-2.5">
                      <input
                        type="text"
                        placeholder="Required reason for dismissing this exception..."
                        value={dismissReason}
                        onChange={(e) => setDismissReason(e.target.value)}
                        className="min-w-[260px] flex-1 rounded border border-[#d4d1c7] bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#0f4c5c] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy || dismissReason.trim().length < 2}
                        onClick={() => handleAction(exc, "dismiss", dismissReason)}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-900 disabled:opacity-40"
                      >
                        Confirm Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={() => setDismissingId(null)}
                        className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
