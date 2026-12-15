"use client";

import React, { useState } from "react";
import {
  Clock,
  Cpu,
  Database,
  FileSpreadsheet,
  GitCompareArrows,
  LayoutDashboard,
  MailCheck,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { ClientWorkspaceMeta } from "@/lib/ledgers";
import {
  DEFAULT_RUN_CONFIG,
  type CloseRunDetail,
  type CloseRunRecord,
  type EvalRunRecord,
  type RunConfig,
} from "@/lib/types";
import { OverviewTab } from "./OverviewTab";
import { ReconciliationTab } from "./ReconciliationTab";
import { ClientBriefTab } from "./ClientBriefTab";
import { IntakeTab } from "./IntakeTab";
import { EvalsAuditSqlTab } from "./EvalsAuditSqlTab";
import { fmtCAD } from "./ui-helpers";

export type TabId = "overview" | "reconcile" | "brief" | "intake" | "evals";

const TABS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "overview", label: "Overview & SQL Analytics", icon: LayoutDashboard },
  { id: "reconcile", label: "Reconciliation & Exceptions", icon: GitCompareArrows },
  { id: "brief", label: "Client Brief & Automation", icon: MailCheck },
  { id: "intake", label: "Intake & Upload", icon: FileSpreadsheet },
  { id: "evals", label: "Evals, Audit & SQL", icon: ShieldCheck },
];

function syncUrlParams(tab: TabId, runId: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  url.searchParams.set("run", runId);
  window.history.replaceState(null, "", url.pathname + url.search);
}

export function LedgerBriefApp({
  initialRuns,
  initialDetail,
  initialEvalRuns,
  datasets,
  initialTab = "overview",
}: {
  initialRuns: CloseRunRecord[];
  initialDetail: CloseRunDetail;
  initialEvalRuns: EvalRunRecord[];
  datasets: ClientWorkspaceMeta[];
  initialTab?: TabId;
}) {
  const [runs, setRuns] = useState<CloseRunRecord[]>(initialRuns);
  const [detail, setDetail] = useState<CloseRunDetail>(initialDetail);
  const [evalRuns, setEvalRuns] = useState<EvalRunRecord[]>(initialEvalRuns);
  const [activeTab, setActiveTab] = useState<TabId>(initialTab);
  const [selectedDataset, setSelectedDataset] = useState<string>(
    datasets.some((d) => d.key === initialDetail.run.datasetKey)
      ? initialDetail.run.datasetKey
      : "north_harbour_roasters"
  );
  const [runningPipeline, setRunningPipeline] = useState(false);
  const [inspectedRef, setInspectedRef] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // Configurable reconciliation & exception rules popover
  const [showRulesPopover, setShowRulesPopover] = useState(false);
  const [rulesDraft, setRulesDraft] = useState<RunConfig>(
    initialDetail.run.config ?? DEFAULT_RUN_CONFIG
  );

  // Time estimate assumptions
  const [minsPerRow, setMinsPerRow] = useState<number>(2.5);
  const [hourlyRate, setHourlyRate] = useState<number>(95);
  const [showRoiControls, setShowRoiControls] = useState(false);

  const screened = detail.run.stats.totalRowsScreened;
  const flagged = detail.run.stats.exceptionCount;
  const manualHours = (screened * minsPerRow) / 60;
  const reviewHours = (flagged * 3.5) / 60;
  const savedHours = Math.max(0, manualHours - reviewHours);
  const savedDollars = savedHours * hourlyRate;

  const selectTab = (tab: TabId) => {
    setActiveTab(tab);
    syncUrlParams(tab, detail.run.id);
  };

  const refreshActiveRun = async (targetRunId?: string, tabOverride?: TabId) => {
    const id = targetRunId ?? detail.run.id;
    const [detailRes, runsRes] = await Promise.all([
      fetch(`/api/runs/${encodeURIComponent(id)}`),
      fetch("/api/runs"),
    ]);
    if (detailRes.ok) {
      const nextDetail = (await detailRes.json()) as CloseRunDetail;
      setDetail(nextDetail);
      setRulesDraft(nextDetail.run.config ?? DEFAULT_RUN_CONFIG);
      syncUrlParams(tabOverride ?? activeTab, nextDetail.run.id);
    }
    if (runsRes.ok) {
      const nextRunsData = (await runsRes.json()) as { runs?: CloseRunRecord[] };
      if (nextRunsData.runs) setRuns(nextRunsData.runs);
    }
  };

  const handleRunPipeline = async (
    datasetKeyOverride?: string,
    configOverride?: Partial<RunConfig>
  ) => {
    const key = datasetKeyOverride ?? selectedDataset;
    if (!datasets.some((d) => d.key === key)) return;
    setRunningPipeline(true);
    setBannerError(null);
    setShowRulesPopover(false);
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          datasetKey: key,
          config: configOverride,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        detail?: CloseRunDetail;
        runs?: CloseRunRecord[];
      };
      if (!res.ok || !data.detail) {
        setBannerError(data.error ?? "Failed to run pre-close pipeline");
        return;
      }
      setDetail(data.detail);
      setRulesDraft(data.detail.run.config ?? DEFAULT_RUN_CONFIG);
      if (data.runs) setRuns(data.runs);
      setSelectedDataset(key);
      syncUrlParams(activeTab, data.detail.run.id);
    } catch {
      setBannerError("Network error triggering pre-close pipeline");
    } finally {
      setRunningPipeline(false);
    }
  };

  const handleSwitcherChange = async (value: string) => {
    const existingRun = runs.find((r) => r.id === value);
    if (existingRun) {
      await refreshActiveRun(existingRun.id);
      if (datasets.some((d) => d.key === existingRun.datasetKey)) {
        setSelectedDataset(existingRun.datasetKey);
      }
      return;
    }
    const existingForDataset = runs.find((r) => r.datasetKey === value);
    if (existingForDataset) {
      setSelectedDataset(value);
      await refreshActiveRun(existingForDataset.id);
    } else {
      await handleRunPipeline(value);
    }
  };

  const inspectedRow = inspectedRef ? detail.rowLookup[inspectedRef] ?? null : null;

  return (
    <div className="min-h-screen bg-[#f8f7f4]">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-[#e4e2da] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#0f4c5c] font-mono text-xs font-bold tracking-tight text-white">
              LB
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-slate-900">
                  LedgerBrief
                </h1>
                <span className="hidden rounded border border-[#e4e2da] bg-[#f8f7f4] px-1.5 py-0.5 text-[10px] font-medium text-slate-500 sm:inline">
                  Pre-Close · CAD
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {detail.run.companyName} · {detail.run.periodLabel}
              </p>
            </div>
          </div>

          {/* Right Controls & Runtime Badges */}
          <div className="relative flex flex-wrap items-center gap-2">
            <select
              aria-label="Switch client workspace or run"
              value={
                runs.some((r) => r.id === detail.run.id) ? detail.run.id : selectedDataset
              }
              onChange={(e) => void handleSwitcherChange(e.target.value)}
              disabled={runningPipeline}
              className="max-w-[215px] truncate rounded-md border border-[#d4d1c7] bg-[#fcfbf9] px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-[#0f4c5c] focus:outline-none"
            >
              <optgroup label="Client Workspaces">
                {datasets.map((d) => {
                  const existing = runs.find((r) => r.datasetKey === d.key);
                  return (
                    <option key={d.key} value={existing ? existing.id : d.key}>
                      {d.companyName} ({d.location})
                    </option>
                  );
                })}
              </optgroup>
              {runs.some((r) => r.datasetKey === "custom_upload") && (
                <optgroup label="Imported Runs">
                  {runs
                    .filter((r) => r.datasetKey === "custom_upload")
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.companyName} — {r.periodLabel}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>

            <button
              type="button"
              onClick={() => {
                setRulesDraft(detail.run.config ?? DEFAULT_RUN_CONFIG);
                setShowRulesPopover((v) => !v);
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                showRulesPopover
                  ? "border-[#0f4c5c] bg-[#edf3f5] text-[#0f4c5c]"
                  : "border-[#d4d1c7] bg-white text-slate-700 hover:border-[#0f4c5c]"
              }`}
              title="Configure reconciliation lag and exception thresholds"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Rules
            </button>

            <button
              type="button"
              onClick={() => void handleRunPipeline()}
              disabled={runningPipeline}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0f4c5c] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#0b3946] disabled:opacity-55"
            >
              <Play className="h-3.5 w-3.5" />
              {runningPipeline ? "Running..." : "Run Pre-Close Pipeline"}
            </button>

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                detail.dbMode === "postgresql"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-[#d4d1c7] bg-[#f8f7f4] text-slate-700"
              }`}
              title="Active relational database engine"
            >
              <Database className="h-3 w-3" />
              {detail.dbLabel}
            </span>

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                detail.aiProvider.mode === "deterministic"
                  ? "border-[#d4d1c7] bg-[#f8f7f4] text-slate-700"
                  : "border-sky-200 bg-sky-50 text-sky-800"
              }`}
              title="Active brief synthesis mode"
            >
              <Cpu className="h-3 w-3" />
              {detail.aiProvider.badgeLabel}
            </span>

            {/* Configurable Rules Popover */}
            {showRulesPopover && (
              <div className="absolute right-0 top-full z-40 mt-2 w-80 rounded-lg border border-[#d4d1c7] bg-white p-4 shadow-lg">
                <div className="flex items-center justify-between border-b border-[#efede7] pb-2">
                  <h2 className="text-xs font-semibold text-slate-900">
                    Pipeline Rules &amp; Thresholds
                  </h2>
                  <button
                    type="button"
                    aria-label="Close rules popover"
                    onClick={() => setShowRulesPopover(false)}
                    className="rounded p-0.5 text-slate-400 hover:text-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-3 space-y-2.5 text-xs">
                  <label className="flex items-center justify-between gap-3">
                    <span className="text-slate-600">Stripe max lag (bd)</span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={rulesDraft.maxLagBusinessDays}
                      onChange={(e) =>
                        setRulesDraft((prev) => ({
                          ...prev,
                          maxLagBusinessDays: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                        }))
                      }
                      className="w-20 rounded border border-[#d4d1c7] px-2 py-1 text-right font-mono tabular-nums text-slate-900"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3">
                    <span className="text-slate-600">Receipt threshold (CAD)</span>
                    <input
                      type="number"
                      min={0}
                      max={2500}
                      step={25}
                      value={rulesDraft.missingReceiptThreshold}
                      onChange={(e) =>
                        setRulesDraft((prev) => ({
                          ...prev,
                          missingReceiptThreshold: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-20 rounded border border-[#d4d1c7] px-2 py-1 text-right font-mono tabular-nums text-slate-900"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3">
                    <span className="text-slate-600">MoM spike alert (%)</span>
                    <input
                      type="number"
                      min={5}
                      max={100}
                      step={5}
                      value={rulesDraft.momVarianceThresholdPct}
                      onChange={(e) =>
                        setRulesDraft((prev) => ({
                          ...prev,
                          momVarianceThresholdPct: Math.max(5, Number(e.target.value) || 20),
                        }))
                      }
                      className="w-20 rounded border border-[#d4d1c7] px-2 py-1 text-right font-mono tabular-nums text-slate-900"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-3">
                    <span className="text-slate-600">Near-dup window (days)</span>
                    <input
                      type="number"
                      min={1}
                      max={14}
                      value={rulesDraft.nearDuplicateWindowDays}
                      onChange={(e) =>
                        setRulesDraft((prev) => ({
                          ...prev,
                          nearDuplicateWindowDays: Math.max(1, Math.min(14, Number(e.target.value) || 3)),
                        }))
                      }
                      className="w-20 rounded border border-[#d4d1c7] px-2 py-1 text-right font-mono tabular-nums text-slate-900"
                    />
                  </label>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-[#efede7] pt-3">
                  <button
                    type="button"
                    onClick={() => setRulesDraft(DEFAULT_RUN_CONFIG)}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-900"
                  >
                    Reset defaults
                  </button>
                  <button
                    type="button"
                    disabled={runningPipeline}
                    onClick={() => void handleRunPipeline(selectedDataset, rulesDraft)}
                    className="rounded-md bg-[#0f4c5c] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0b3946] disabled:opacity-50"
                  >
                    Apply &amp; Run
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Time Savings Estimate Strip */}
        <div className="border-t border-[#efede7] bg-[#faf9f6]">
          <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-xs sm:px-6">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                <Clock className="h-3.5 w-3.5 text-[#0f4c5c]" />
                {screened} rows screened → {flagged} exceptions surfaced
              </span>
              <span className="tabular-nums">
                Est.{" "}
                <strong className="font-semibold text-emerald-800">
                  {savedHours.toFixed(1)} hrs
                </strong>{" "}
                /{" "}
                <strong className="font-semibold text-emerald-800">
                  {fmtCAD(savedDollars, true)}
                </strong>{" "}
                saved per close
              </span>
              <span className="rounded bg-[#f2f1ec] px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                Time Estimate
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowRoiControls((v) => !v)}
              className="text-[11px] font-medium text-[#0f4c5c] hover:underline"
            >
              {showRoiControls ? "Hide assumptions" : "Adjust assumptions"}
            </button>
          </div>
          {showRoiControls && (
            <div className="border-t border-[#efede7] bg-white">
              <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-6 px-4 py-2.5 text-xs text-slate-600 sm:px-6">
                <label className="flex items-center gap-2">
                  <span>Manual mins / row:</span>
                  <input
                    type="range"
                    min={0.5}
                    max={6}
                    step={0.5}
                    value={minsPerRow}
                    onChange={(e) => setMinsPerRow(Number(e.target.value))}
                    className="accent-[#0f4c5c]"
                  />
                  <span className="w-10 font-mono tabular-nums text-slate-900">{minsPerRow}m</span>
                </label>
                <label className="flex items-center gap-2">
                  <span>Staff rate (CAD/hr):</span>
                  <input
                    type="range"
                    min={45}
                    max={200}
                    step={5}
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(Number(e.target.value))}
                    className="accent-[#0f4c5c]"
                  />
                  <span className="w-12 font-mono tabular-nums text-slate-900">${hourlyRate}</span>
                </label>
                <span className="text-[11px] text-slate-400">
                  Estimated from screened row count and flagged exceptions.
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Workspace Navigation Tabs */}
        <nav className="border-t border-[#efede7] bg-white" aria-label="Workspace navigation">
          <div className="mx-auto flex max-w-[1400px] gap-1 overflow-x-auto px-4 sm:px-6">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition ${
                    isActive
                      ? "border-[#0f4c5c] text-[#0f4c5c]"
                      : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                  {tab.id === "reconcile" && detail.run.stats.openExceptionCount > 0 && (
                    <span className="ml-0.5 rounded-full bg-amber-100 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-amber-800">
                      {detail.run.stats.openExceptionCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        {bannerError && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            {bannerError}
          </div>
        )}

        {activeTab === "overview" && (
          <OverviewTab detail={detail} onInspectRow={setInspectedRef} />
        )}
        {activeTab === "reconcile" && (
          <ReconciliationTab
            detail={detail}
            onInspectRow={setInspectedRef}
            onExceptionUpdated={() => refreshActiveRun()}
          />
        )}
        {activeTab === "brief" && (
          <ClientBriefTab
            key={detail.brief?.id ?? "no-brief"}
            detail={detail}
            onInspectRow={setInspectedRef}
            onRefresh={() => refreshActiveRun()}
          />
        )}
        {activeTab === "intake" && (
          <IntakeTab
            detail={detail}
            datasets={datasets}
            onInspectRow={setInspectedRef}
            onRunCreated={async (newRunId) => {
              await refreshActiveRun(newRunId, "overview");
              setActiveTab("overview");
            }}
            onRefreshActive={() => refreshActiveRun()}
          />
        )}
        {activeTab === "evals" && (
          <EvalsAuditSqlTab
            detail={detail}
            evalRuns={evalRuns}
            onEvalRunsUpdated={setEvalRuns}
          />
        )}
      </main>

      {/* Source Row Inspector Slide-Over Drawer */}
      {inspectedRef && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/20 backdrop-blur-[1px]"
          onClick={() => setInspectedRef(null)}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col border-l border-[#e4e2da] bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#e4e2da] px-5 py-4">
              <div>
                <div className="font-mono text-xs font-semibold text-[#0f4c5c]">
                  {inspectedRef}
                </div>
                <div className="text-[11px] text-slate-500">
                  {inspectedRow ? inspectedRow.table.replace(/_/g, " ") : "Ledger Record"}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close source row inspector"
                onClick={() => setInspectedRef(null)}
                className="rounded-md p-1 text-slate-500 hover:bg-[#f2f1ec] hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-5">
              {inspectedRow ? (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{inspectedRow.title}</h3>
                    <p className="mt-0.5 text-xs text-slate-500">{inspectedRow.subtitle}</p>
                    {inspectedRow.injectionDetected && (
                      <div className="mt-2 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-800">
                        Untrusted instructions detected and quarantined before prompt assembly.
                      </div>
                    )}
                  </div>
                  <dl className="divide-y divide-[#efede7] rounded-md border border-[#e4e2da]">
                    {Object.entries(inspectedRow.fields).map(([k, v]) => (
                      <div key={k} className="grid grid-cols-3 gap-2 px-3 py-2 text-xs">
                        <dt className="font-mono text-[11px] text-slate-500">{k}</dt>
                        <dd className="col-span-2 break-words font-mono text-[11px] text-slate-900">
                          {typeof v === "number" &&
                          /(amount|balance|subtotal|tax|total|fee|exposure)/i.test(k)
                            ? fmtCAD(v)
                            : v === null
                            ? "—"
                            : String(v)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No persisted ledger record found for reference{" "}
                  <code className="font-mono">{inspectedRef}</code>.
                </p>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
