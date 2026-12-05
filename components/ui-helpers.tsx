"use client";

import React from "react";
import type { ExceptionStatus, Severity, SignalKind } from "@/lib/types";

export function fmtCAD(value: number, compact = false): string {
  const abs = Math.abs(value);
  const formatted = new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: compact && abs >= 1000 && Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: compact && abs >= 1000 && Number.isInteger(value) ? 0 : 2,
  }).format(abs);
  return value < 0 ? `-${formatted}` : formatted;
}

export function SeverityPill({ severity }: { severity: Severity }) {
  const styles: Record<Severity, string> = {
    critical: "bg-red-50 text-red-800 border-red-200",
    high: "bg-amber-50 text-amber-800 border-amber-200",
    medium: "bg-slate-100 text-slate-700 border-slate-200",
    low: "bg-emerald-50 text-emerald-700 border-emerald-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide ${styles[severity]}`}
    >
      {severity}
    </span>
  );
}

export function StatusPill({ status }: { status: ExceptionStatus | string }) {
  const styles: Record<string, string> = {
    pending_review: "bg-amber-50 text-amber-800 border-amber-200",
    approved: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dismissed: "bg-slate-100 text-slate-600 border-slate-200",
    dispatched: "bg-sky-50 text-sky-800 border-sky-200",
    exact_lag: "bg-emerald-50 text-emerald-800 border-emerald-200",
    fee_mismatch: "bg-amber-50 text-amber-800 border-amber-200",
    unmatched_stripe: "bg-red-50 text-red-800 border-red-200",
    unexplained_bank: "bg-red-50 text-red-800 border-red-200",
  };
  const label = status.replace(/_/g, " ");
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${styles[status] ?? "bg-slate-100 text-slate-700 border-slate-200"}`}
    >
      {label}
    </span>
  );
}

export function SignalKindBadge({ kind }: { kind: SignalKind }) {
  const map: Record<SignalKind, { label: string; cls: string }> = {
    risk: { label: "Risk", cls: "bg-red-50 text-red-800 border-red-200" },
    watch: { label: "Watch", cls: "bg-amber-50 text-amber-800 border-amber-200" },
    opportunity: { label: "Opportunity", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
    client_action: { label: "Client Action", cls: "bg-sky-50 text-sky-800 border-sky-200" },
  };
  const spec = map[kind];
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${spec.cls}`}>
      {spec.label}
    </span>
  );
}

export function CitationChip({
  rowRef,
  onInspect,
  active = false,
}: {
  rowRef: string;
  onInspect: (ref: string) => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => onInspect(rowRef)}
      title={`Inspect source record ${rowRef}`}
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium transition ${
        active
          ? "border-[#0f4c5c] bg-[#0f4c5c] text-white"
          : "border-[#d4d1c7] bg-[#f8f7f4] text-[#0f4c5c] hover:border-[#0f4c5c] hover:bg-[#edf3f5]"
      }`}
    >
      {rowRef}
    </button>
  );
}

export function formatRuleCode(code: string): string {
  return code
    .toLowerCase()
    .split("_")
    .map((w) => (w === "ar" || w === "ap" || w === "mom" || w === "csv" ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

const CATEGORY_LABELS: Record<string, string> = {
  ar_aging: "AR Aging",
  duplicate_ap: "Duplicate AP",
  stripe_reconciliation: "Stripe Reconciliation",
  tax_compliance: "Tax Compliance",
  contractor_risk: "Contractor Risk",
  data_quality: "Data Quality",
  documentation: "Documentation",
  variance: "Variance",
  security: "Security",
  grounding: "Grounding",
};

export function formatCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category.toLowerCase()] ?? formatRuleCode(category);
}
