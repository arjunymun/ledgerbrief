"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Play,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { CloseRunDetail, EvalRunRecord } from "@/lib/types";
import { fmtCAD, formatCategoryLabel } from "./ui-helpers";

function SqlViewDataPreview({ viewName, detail }: { viewName: string; detail: CloseRunDetail }) {
  if (viewName === "v_monthly_pnl") {
    return (
      <div className="overflow-x-auto rounded-md border border-[#e4e2da] bg-white">
        <table className="w-full text-left text-[11px]">
          <thead className="border-b border-[#e4e2da] bg-[#f8f7f4] text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-1.5 font-medium">month</th>
              <th className="px-3 py-1.5 text-right font-medium">revenue</th>
              <th className="px-3 py-1.5 text-right font-medium">cogs</th>
              <th className="px-3 py-1.5 text-right font-medium">opex</th>
              <th className="px-3 py-1.5 text-right font-medium">net_income</th>
              <th className="px-3 py-1.5 text-right font-medium">net_margin_pct</th>
              <th className="px-3 py-1.5 text-right font-medium">rev_mom_pct</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#efede7] font-mono tabular-nums">
            {detail.views.monthlyPnl.map((r) => (
              <tr key={r.month}>
                <td className="px-3 py-1.5 text-slate-800">{r.month}</td>
                <td className="px-3 py-1.5 text-right text-slate-700">{fmtCAD(r.revenue)}</td>
                <td className="px-3 py-1.5 text-right text-slate-700">{fmtCAD(r.cogs)}</td>
                <td className="px-3 py-1.5 text-right text-slate-700">{fmtCAD(r.opex)}</td>
                <td className="px-3 py-1.5 text-right font-medium text-slate-900">{fmtCAD(r.netIncome)}</td>
                <td className="px-3 py-1.5 text-right text-slate-700">{r.netMarginPct.toFixed(2)}%</td>
                <td className="px-3 py-1.5 text-right text-slate-500">
                  {r.revenueMomPct !== null ? `${r.revenueMomPct >= 0 ? "+" : ""}${r.revenueMomPct.toFixed(1)}%` : "NULL"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (viewName === "v_cash_build_burn") {
    return (
      <div className="overflow-x-auto rounded-md border border-[#e4e2da] bg-white">
        <table className="w-full text-left text-[11px]">
          <thead className="border-b border-[#e4e2da] bg-[#f8f7f4] text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-1.5 font-medium">month</th>
              <th className="px-3 py-1.5 text-right font-medium">inflows</th>
              <th className="px-3 py-1.5 text-right font-medium">outflows</th>
              <th className="px-3 py-1.5 text-right font-medium">net_cash_flow</th>
              <th className="px-3 py-1.5 text-right font-medium">ending_balance</th>
              <th className="px-3 py-1.5 text-right font-medium">rolling_net_cash</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#efede7] font-mono tabular-nums">
            {detail.views.cashBuildBurn.map((r) => (
              <tr key={r.month}>
                <td className="px-3 py-1.5 text-slate-800">{r.month}</td>
                <td className="px-3 py-1.5 text-right text-emerald-800">{fmtCAD(r.inflows)}</td>
                <td className="px-3 py-1.5 text-right text-slate-700">{fmtCAD(r.outflows)}</td>
                <td className="px-3 py-1.5 text-right font-medium text-slate-900">{fmtCAD(r.netCashFlow)}</td>
                <td className="px-3 py-1.5 text-right text-slate-700">{fmtCAD(r.endingBalance)}</td>
                <td className="px-3 py-1.5 text-right text-slate-500">{fmtCAD(r.rollingNetCash)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (viewName === "v_ar_aging_summary") {
    return (
      <div className="overflow-x-auto rounded-md border border-[#e4e2da] bg-white">
        <table className="w-full text-left text-[11px]">
          <thead className="border-b border-[#e4e2da] bg-[#f8f7f4] text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-1.5 font-medium">aging_bucket</th>
              <th className="px-3 py-1.5 text-right font-medium">invoice_count</th>
              <th className="px-3 py-1.5 text-right font-medium">total_amount</th>
              <th className="px-3 py-1.5 font-medium">is_high_risk</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#efede7] font-mono tabular-nums">
            {detail.views.arAging.map((r) => (
              <tr key={r.agingBucket}>
                <td className="px-3 py-1.5 text-slate-800">{r.agingBucket}</td>
                <td className="px-3 py-1.5 text-right text-slate-700">{r.invoiceCount}</td>
                <td className="px-3 py-1.5 text-right font-medium text-slate-900">{fmtCAD(r.totalAmount)}</td>
                <td className={`px-3 py-1.5 ${r.isHighRisk ? "text-red-700 font-semibold" : "text-slate-500"}`}>
                  {String(r.isHighRisk)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-md border border-[#e4e2da] bg-white">
      <table className="w-full text-left text-[11px]">
        <thead className="border-b border-[#e4e2da] bg-[#f8f7f4] text-[10px] uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-3 py-1.5 font-medium">severity</th>
            <th className="px-3 py-1.5 font-medium">category</th>
            <th className="px-3 py-1.5 font-medium">status</th>
            <th className="px-3 py-1.5 text-right font-medium">exception_count</th>
            <th className="px-3 py-1.5 text-right font-medium">open_exposure</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#efede7] font-mono tabular-nums">
          {detail.views.exceptionSummary.map((r, i) => (
            <tr key={`${r.severity}-${r.category}-${r.status}-${i}`}>
              <td className="px-3 py-1.5 text-slate-800">{r.severity}</td>
              <td className="px-3 py-1.5 text-slate-700">{r.category}</td>
              <td className="px-3 py-1.5 text-slate-600">{r.status}</td>
              <td className="px-3 py-1.5 text-right text-slate-700">{r.exceptionCount}</td>
              <td className="px-3 py-1.5 text-right font-medium text-slate-900">{fmtCAD(r.openExposure)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EvalsAuditSqlTab({
  detail,
  evalRuns,
  onEvalRunsUpdated,
}: {
  detail: CloseRunDetail;
  evalRuns: EvalRunRecord[];
  onEvalRunsUpdated: (runs: EvalRunRecord[]) => void;
}) {
  const [runningEval, setRunningEval] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("all");
  const [openView, setOpenView] = useState<string | null>("v_monthly_pnl");
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState<string | null>(null);

  const latestEval = evalRuns[0] ?? null;

  const actions = Array.from(new Set(detail.auditEvents.map((e) => e.action))).sort();
  const filteredEvents =
    actionFilter === "all"
      ? detail.auditEvents
      : detail.auditEvents.filter((e) => e.action === actionFilter);

  const handleRunEval = async () => {
    setRunningEval(true);
    setEvalError(null);
    try {
      const res = await fetch("/api/evals", { method: "POST" });
      const data = (await res.json()) as { error?: string; evalRuns?: EvalRunRecord[] };
      if (!res.ok || !data.evalRuns) {
        setEvalError(data.error ?? "Eval suite execution failed");
        return;
      }
      onEvalRunsUpdated(data.evalRuns);
    } catch {
      setEvalError("Network error running eval suite");
    } finally {
      setRunningEval(false);
    }
  };

  const copyText = async (text: string, key: string, target: "hash" | "sql") => {
    await navigator.clipboard.writeText(text);
    if (target === "hash") {
      setCopiedHash(key);
      setTimeout(() => setCopiedHash(null), 1500);
    } else {
      setCopiedSql(key);
      setTimeout(() => setCopiedSql(null), 1500);
    }
  };

  return (
    <div className="space-y-6">
      {/* 25-Case Eval Suite Panel */}
      <section className="rounded-lg border border-[#e4e2da] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4e2da] px-5 py-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#0f4c5c]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                25-Case Regression &amp; Security Suite
              </h2>
              <p className="text-xs text-slate-500">
                Runs isolated test ledgers across reconciliation, tax rules, numeric grounding, and prompt-injection quarantine, persisting results to{" "}
                <code className="font-mono text-[11px]">eval_runs</code>.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={runningEval}
            onClick={handleRunEval}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0f4c5c] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#0b3946] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {runningEval ? "Running 25 Cases..." : "Run 25-Case Suite"}
          </button>
        </div>

        {evalError && (
          <div className="border-b border-red-200 bg-red-50 px-5 py-2 text-xs text-red-800">
            {evalError}
          </div>
        )}

        {latestEval ? (
          <div className="space-y-4 p-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              {[
                { label: "Passed", value: `${latestEval.passedCases}/${latestEval.totalCases}` },
                { label: "Precision", value: `${(latestEval.precisionScore * 100).toFixed(1)}%` },
                { label: "Recall", value: `${(latestEval.recallScore * 100).toFixed(1)}%` },
                { label: "F1 Score", value: `${(latestEval.f1Score * 100).toFixed(1)}%` },
                {
                  label: "Grounding",
                  value: `${(latestEval.groundingPassRate * 100).toFixed(0)}%`,
                  good: latestEval.groundingPassRate === 1,
                },
                {
                  label: "Inj. Block",
                  value: `${(latestEval.injectionBlockRate * 100).toFixed(0)}%`,
                  good: latestEval.injectionBlockRate === 1,
                },
                {
                  label: "Median / Cost",
                  value: `${latestEval.medianLatencyMs.toFixed(1)}ms · $${latestEval.estimatedCostUsd.toFixed(4)}`,
                },
              ].map((m) => (
                <div key={m.label} className="rounded-md border border-[#e4e2da] bg-[#f8f7f4] p-3">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                    {m.label}
                  </div>
                  <div
                    className={`mt-1 text-sm font-semibold tabular-nums ${
                      m.good ? "text-emerald-800" : "text-slate-900"
                    }`}
                  >
                    {m.value}
                  </div>
                </div>
              ))}
            </div>

            <div className="max-h-[340px] overflow-auto rounded-md border border-[#e4e2da]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-[#e4e2da] bg-[#f8f7f4] text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Case</th>
                    <th className="px-3 py-2 font-medium">Category</th>
                    <th className="px-3 py-2 font-medium">Scenario</th>
                    <th className="px-3 py-2 text-right font-medium">Latency</th>
                    <th className="px-3 py-2 font-medium">Result</th>
                    <th className="px-3 py-2 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#efede7]">
                  {latestEval.results.map((r) => (
                    <tr key={r.id} className="hover:bg-[#faf9f6]">
                      <td className="px-3 py-2 font-mono text-[11px] font-medium text-slate-700">
                        {r.id}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-[11px] text-slate-600">
                        {formatCategoryLabel(r.category)}
                      </td>
                      <td className="px-3 py-2 text-slate-900">{r.name}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-500">
                        {r.latencyMs.toFixed(1)} ms
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {r.passed ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                            <CheckCircle2 className="h-3 w-3" /> PASS
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-800">
                            <XCircle className="h-3 w-3" /> FAIL
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-500">{r.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center text-xs text-slate-500">
            No persisted evaluation run yet. Click{" "}
            <strong className="font-medium text-slate-700">Run 25-Case Suite</strong> to execute and store results.
          </div>
        )}
      </section>

      {/* Collapsible SQL View Inspector with Live Output Preview */}
      <section className="rounded-lg border border-[#e4e2da] bg-white">
        <div className="flex items-center justify-between border-b border-[#e4e2da] px-5 py-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#0f4c5c]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                SQL Analytics Views ({detail.dbLabel})
              </h2>
              <p className="text-xs text-slate-500">
                Live view definitions from <code className="font-mono text-[11px]">migrations/002_analytics_views.sql</code> and current query output for this run.
              </p>
            </div>
          </div>
        </div>
        <div className="divide-y divide-[#efede7]">
          {detail.sqlViews.map((v) => {
            const isOpen = openView === v.name;
            return (
              <div key={v.name}>
                <button
                  type="button"
                  onClick={() => setOpenView(isOpen ? null : v.name)}
                  className="flex w-full items-center justify-between px-5 py-3 text-left hover:bg-[#faf9f6]"
                >
                  <div className="flex items-center gap-2">
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 text-slate-500" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-500" />
                    )}
                    <code className="font-mono text-xs font-semibold text-[#0f4c5c]">{v.name}</code>
                    <span className="text-xs text-slate-600">— {v.title}</span>
                  </div>
                  <span className="rounded bg-[#f2f1ec] px-2 py-0.5 font-mono text-[10px] text-slate-600">
                    {v.rowCount} rows
                  </span>
                </button>
                {isOpen && (
                  <div className="space-y-3 border-t border-[#efede7] bg-[#fcfbf9] px-5 py-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs text-slate-600">{v.description}</p>
                      <button
                        type="button"
                        onClick={() => copyText(v.ddl, v.name, "sql")}
                        className="shrink-0 inline-flex items-center gap-1 rounded border border-[#d4d1c7] bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0f4c5c]"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedSql === v.name ? "Copied SQL" : "Copy DDL"}
                      </button>
                    </div>
                    <pre className="max-h-[260px] overflow-auto rounded-md bg-[#1e293b] p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">
                      {v.ddl}
                    </pre>
                    <div>
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Live Query Results ({v.rowCount} rows)
                      </div>
                      <SqlViewDataPreview viewName={v.name} detail={detail} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Append-Only Audit Log */}
      <section className="rounded-lg border border-[#e4e2da] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4e2da] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Append-Only Audit Trail ({filteredEvents.length} events)
            </h2>
            <p className="text-xs text-slate-500">
              Every pipeline run, approval, dismissal, edit, receipt match, checklist change, and webhook dispatch records a canonical SHA-256 digest.
            </p>
          </div>
          <select
            aria-label="Filter audit events by action"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#0f4c5c] focus:outline-none"
          >
            <option value="all">All Actions</option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
        <div className="max-h-[360px] overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-[#e4e2da] bg-[#f8f7f4] text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-2 font-medium">Timestamp (UTC)</th>
                <th className="px-3 py-2 font-medium">Action</th>
                <th className="px-3 py-2 font-medium">Entity</th>
                <th className="px-3 py-2 font-medium">Actor</th>
                <th className="px-5 py-2 font-medium">SHA-256 Digest</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efede7]">
              {filteredEvents.map((ev) => (
                <tr key={ev.id} className="hover:bg-[#faf9f6]">
                  <td className="px-5 py-2 whitespace-nowrap font-mono text-[11px] text-slate-500">
                    {ev.createdAt.replace("T", " ").slice(0, 19)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="rounded bg-[#f2f1ec] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-800">
                      {ev.action}
                    </span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-[#0f4c5c]">
                    {ev.entityType}:{ev.entityId}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600">{ev.actor}</td>
                  <td className="px-5 py-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => copyText(ev.payloadSha256, ev.id, "hash")}
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 hover:text-slate-900"
                      title={`Copy full SHA-256: ${ev.payloadSha256}`}
                    >
                      {ev.payloadSha256.slice(0, 16)}…
                      <Copy className="h-3 w-3" />
                      {copiedHash === ev.id && (
                        <span className="text-[10px] text-emerald-700">copied</span>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
