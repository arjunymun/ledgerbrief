"use client";

import React, { useSyncExternalStore } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download, Database, TrendingDown, TrendingUp } from "lucide-react";
import type { CloseRunDetail } from "@/lib/types";
import { fmtCAD, formatCategoryLabel, SeverityPill, StatusPill } from "./ui-helpers";

const emptySubscribe = () => () => {};

export function OverviewTab({
  detail,
  onInspectRow,
}: {
  detail: CloseRunDetail;
  onInspectRow: (ref: string) => void;
}) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const { run, views } = detail;
  const stats = run.stats;
  const lastPnl = views.monthlyPnl[views.monthlyPnl.length - 1];

  // Merge P&L and cash views by month for the main executive chart
  const monthSet = Array.from(
    new Set([
      ...views.monthlyPnl.map((p) => p.month),
      ...views.cashBuildBurn.map((c) => c.month),
    ])
  ).sort();

  const pnlByMonth = new Map(views.monthlyPnl.map((p) => [p.month, p]));
  const cashByMonth = new Map(views.cashBuildBurn.map((c) => [c.month, c]));

  const combinedSeries = monthSet.map((month) => {
    const pnl = pnlByMonth.get(month);
    const cash = cashByMonth.get(month);
    return {
      month,
      revenue: pnl?.revenue ?? 0,
      opex: pnl?.opex ?? 0,
      netCashFlow: cash?.netCashFlow ?? 0,
      endingBalance: cash?.endingBalance ?? 0,
    };
  });

  // Ensure all 4 AR aging buckets appear in chart
  const bucketOrder = ["Current (0-30d)", "31-45 days", "46-60 days", "60+ days"];
  const arMap = new Map(views.arAging.map((r) => [r.agingBucket, r]));
  const arChartData = bucketOrder.map((bucket, idx) => {
    const found = arMap.get(bucket);
    return {
      agingBucket: bucket,
      totalAmount: found?.totalAmount ?? 0,
      invoiceCount: found?.invoiceCount ?? 0,
      isHighRisk: idx >= 2,
    };
  });

  const kpis = [
    {
      label: "Period Revenue",
      value: fmtCAD(stats.totalRevenue),
      sub:
        lastPnl?.revenueMomPct !== null && lastPnl?.revenueMomPct !== undefined
          ? `${lastPnl.revenueMomPct >= 0 ? "+" : ""}${lastPnl.revenueMomPct.toFixed(1)}% MoM (${lastPnl.month})`
          : "Stripe gross + non-void AR",
      trend: lastPnl?.revenueMomPct ?? null,
      ref: "SQL:v_monthly_pnl",
    },
    {
      label: "Operating Expenses",
      value: fmtCAD(stats.totalOpex),
      sub:
        lastPnl?.opexMomPct !== null && lastPnl?.opexMomPct !== undefined
          ? `${lastPnl.opexMomPct >= 0 ? "+" : ""}${lastPnl.opexMomPct.toFixed(1)}% MoM (${lastPnl.month})`
          : "AP OpEx + Stripe fees",
      trend: lastPnl?.opexMomPct !== null && lastPnl?.opexMomPct !== undefined ? -lastPnl.opexMomPct : null,
      ref: "SQL:v_monthly_pnl",
    },
    {
      label: "Net Cash Build / Burn",
      value: `${stats.netCashFlow >= 0 ? "+" : ""}${fmtCAD(stats.netCashFlow)}`,
      sub: `Ending balance ${fmtCAD(stats.endingCashBalance)}`,
      trend: stats.netCashFlow >= 0 ? 1 : -1,
      ref: "SQL:v_cash_build_burn",
    },
    {
      label: "AR > 45 Days Risk",
      value: fmtCAD(stats.arOver45Total),
      sub: `${stats.arOver45Count} overdue invoice${stats.arOver45Count === 1 ? "" : "s"}`,
      trend: stats.arOver45Total > 0 ? -1 : 1,
      highlight: stats.arOver45Total > 0 ? "crimson" : "emerald",
      ref: "SQL:v_ar_aging_summary",
    },
    {
      label: "Open Exception Exposure",
      value: fmtCAD(stats.openExceptionExposure),
      sub: `${stats.openExceptionCount} open · ${stats.exceptionCount} total`,
      trend: null,
      highlight: stats.openExceptionCount > 0 ? "amber" : "emerald",
      ref: "SQL:v_exception_summary",
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={() => onInspectRow(kpi.ref)}
            className="group rounded-lg border border-[#e4e2da] bg-white p-4 text-left transition hover:border-[#0f4c5c]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                {kpi.label}
              </span>
              {kpi.trend !== null && kpi.trend >= 0 && (
                <TrendingUp className="h-3.5 w-3.5 text-emerald-700" />
              )}
              {kpi.trend !== null && kpi.trend < 0 && (
                <TrendingDown className="h-3.5 w-3.5 text-red-700" />
              )}
            </div>
            <div
              className={`mt-2 font-sans text-2xl font-semibold tracking-tight tabular-nums ${
                kpi.highlight === "crimson"
                  ? "text-red-800"
                  : kpi.highlight === "amber"
                  ? "text-amber-800"
                  : kpi.highlight === "emerald"
                  ? "text-emerald-800"
                  : "text-slate-900"
              }`}
            >
              {kpi.value.startsWith("-") || kpi.value.startsWith("+") ? (
                <>
                  <span style={{ fontVariantNumeric: "normal" }}>{kpi.value[0]}</span>
                  {kpi.value.slice(1)}
                </>
              ) : (
                kpi.value
              )}
            </div>
            <div className="mt-1 flex items-center justify-between text-xs text-slate-500 tabular-nums">
              <span className="truncate">{kpi.sub}</span>
              <span className="font-mono text-[10px] text-[#0f4c5c] opacity-0 transition group-hover:opacity-100">
                SQL
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Monthly P&L & Cash Build/Burn */}
        <section className="rounded-lg border border-[#e4e2da] bg-white p-5 lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Monthly P&amp;L &amp; Net Cash Build / Burn
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Live data queried from <code className="font-mono text-[11px] text-[#0f4c5c]">v_monthly_pnl</code> and{" "}
                <code className="font-mono text-[11px] text-[#0f4c5c]">v_cash_build_burn</code> (CAD)
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#0f4c5c]" /> Revenue
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#cbd5e1]" /> OpEx
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#047857]" /> Net Cash
              </span>
            </div>
          </div>
          <div className="h-[270px] w-full">
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={combinedSeries} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#efede7" vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ fill: "#6b7280", fontSize: 12 }}
                    axisLine={{ stroke: "#e4e2da" }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: "#6b7280", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#ffffff",
                      border: "1px solid #e4e2da",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                    formatter={(value: unknown, name: unknown) => [
                      fmtCAD(Number(value ?? 0)),
                      String(name),
                    ]}
                  />
                  <Bar dataKey="revenue" name="Revenue" fill="#0f4c5c" radius={[4, 4, 0, 0]} maxBarSize={40} />
                  <Bar dataKey="opex" name="OpEx" fill="#cbd5e1" radius={[4, 4, 0, 0]} maxBarSize={40} />
                  <Line
                    type="monotone"
                    dataKey="netCashFlow"
                    name="Net Cash Flow"
                    stroke="#047857"
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: "#047857" }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full animate-pulse rounded bg-[#f2f1ec]" />
            )}
          </div>
        </section>

        {/* AR Aging Summary */}
        <section className="rounded-lg border border-[#e4e2da] bg-white p-5 lg:col-span-5">
          <div className="mb-4 flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                AR Aging Buckets (as of {run.asOfDate})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Live view <code className="font-mono text-[11px] text-[#0f4c5c]">v_ar_aging_summary</code> · &gt;45d flagged high risk
              </p>
            </div>
          </div>
          <div className="h-[270px] w-full">
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={arChartData} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#efede7" vertical={false} />
                  <XAxis
                    dataKey="agingBucket"
                    tick={{ fill: "#6b7280", fontSize: 11 }}
                    axisLine={{ stroke: "#e4e2da" }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: "#6b7280", fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) =>
                      v === 0
                        ? "$0"
                        : v >= 1000
                        ? `$${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`
                        : `$${Math.round(v)}`
                    }
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#ffffff",
                      border: "1px solid #e4e2da",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                    formatter={(value: unknown) => [fmtCAD(Number(value ?? 0)), "Outstanding AR"]}
                  />
                  <Bar dataKey="totalAmount" name="AR Balance" radius={[4, 4, 0, 0]} maxBarSize={48}>
                    {arChartData.map((entry, idx) => {
                      const fill =
                        idx === 3 ? "#b91c1c" : idx === 2 ? "#d97706" : idx === 1 ? "#64748b" : "#047857";
                      return <Cell key={entry.agingBucket} fill={fill} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full animate-pulse rounded bg-[#f2f1ec]" />
            )}
          </div>
        </section>
      </div>

      {/* Bottom Row: Exception Exposure Table + BI Export */}
      <section className="rounded-lg border border-[#e4e2da] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e4e2da] px-5 py-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#0f4c5c]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Exception Exposure Summary (<code className="font-mono text-xs text-[#0f4c5c]">v_exception_summary</code>)
              </h2>
              <p className="text-xs text-slate-500">
                Grouped live by severity, category, and human-in-the-loop status.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`/api/export?type=bi-csv&runId=${encodeURIComponent(run.id)}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#d4d1c7] bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-[#0f4c5c] hover:text-[#0f4c5c]"
            >
              <Download className="h-3.5 w-3.5" />
              Export BI CSV
            </a>
            <a
              href={`/api/export?type=bi-json&runId=${encodeURIComponent(run.id)}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#0f4c5c] bg-[#0f4c5c] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#0b3946]"
            >
              <Download className="h-3.5 w-3.5" />
              Export BI JSON
            </a>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#e4e2da] bg-[#f8f7f4] text-[11px] uppercase tracking-wider text-slate-500">
                <th className="px-5 py-2.5 font-medium">Severity</th>
                <th className="px-4 py-2.5 font-medium">Category</th>
                <th className="px-4 py-2.5 font-medium">Review Status</th>
                <th className="px-4 py-2.5 text-right font-medium">Count</th>
                <th className="px-4 py-2.5 text-right font-medium">Total Exposure</th>
                <th className="px-5 py-2.5 text-right font-medium">Open Exposure</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efede7]">
              {views.exceptionSummary.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-6 text-center text-slate-500">
                    Zero exceptions flagged for this close run.
                  </td>
                </tr>
              ) : (
                views.exceptionSummary.map((row, i) => (
                  <tr key={`${row.severity}-${row.category}-${row.status}-${i}`} className="hover:bg-[#faf9f6]">
                    <td className="px-5 py-2.5">
                      <SeverityPill severity={row.severity} />
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">
                      {formatCategoryLabel(row.category)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusPill status={row.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                      {row.exceptionCount}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                      {fmtCAD(row.totalDollarExposure)}
                    </td>
                    <td className="px-5 py-2.5 text-right font-medium tabular-nums text-slate-900">
                      {fmtCAD(row.openExposure)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
