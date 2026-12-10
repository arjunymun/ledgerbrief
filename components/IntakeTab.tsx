"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Receipt,
  Sparkles,
  Upload,
} from "lucide-react";
import type { ClientWorkspaceMeta } from "@/lib/ledgers";
import type { CloseRunDetail } from "@/lib/types";
import { CitationChip, fmtCAD } from "./ui-helpers";

interface CsvSlotState {
  filename: string;
  content: string;
  rowCount: number;
  headers: string[];
}

interface ReceiptResult {
  extracted: {
    vendor: string;
    date: string;
    subtotal: number;
    tax_amount: number;
    total: number;
    tax_code: string;
    receipt_number?: string;
    injection_detected?: boolean;
  };
  matchedApRow: { rowRef: string; label: string; amount: number; score: number } | null;
  matchedBankRow: { rowRef: string; label: string; amount: number; score: number } | null;
  resolvedExceptionRef: string | null;
}

function summarizeCsv(text: string): { rowCount: number; headers: string[] } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { rowCount: 0, headers: [] };
  const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  return { rowCount: Math.max(0, lines.length - 1), headers };
}

const SLOTS = [
  { key: "bank" as const, label: "Bank Statement CSV", req: "date, description, amount, balance, memo" },
  { key: "stripe" as const, label: "Stripe Payouts & Fees CSV", req: "payout_id, created_date, arrival_date, gross_amount, fee_amount, net_amount, status" },
  { key: "ap" as const, label: "AP Vendor Bills CSV", req: "bill_id, vendor, bill_date, due_date, subtotal, tax_amount, total, tax_code, category, receipt_attached" },
  { key: "ar" as const, label: "AR Customer Invoices CSV", req: "invoice_id, customer, issue_date, due_date, amount, status, paid_date" },
];

export function IntakeTab({
  detail,
  datasets,
  onInspectRow,
  onRunCreated,
  onRefreshActive,
}: {
  detail: CloseRunDetail;
  datasets: ClientWorkspaceMeta[];
  onInspectRow: (ref: string) => void;
  onRunCreated: (newRunId: string) => Promise<void>;
  onRefreshActive: () => Promise<void>;
}) {
  const [companyName, setCompanyName] = useState("Atlantic Tide Bakery Ltd.");
  const [periodLabel, setPeriodLabel] = useState("Q4 2025 Custom Intake");
  const [asOfDate, setAsOfDate] = useState("2025-12-31");
  const [province, setProvince] = useState("NL");
  const [slots, setSlots] = useState<Partial<Record<"bank" | "stripe" | "ap" | "ar", CsvSlotState>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [intakeMsg, setIntakeMsg] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  // Receipt extractor state
  const [receiptText, setReceiptText] = useState("");
  const [receiptFilename, setReceiptFilename] = useState("pasted_receipt.txt");
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptResult, setReceiptResult] = useState<ReceiptResult | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  const loadFileIntoSlot = async (
    slotKey: "bank" | "stripe" | "ap" | "ar",
    file: File
  ) => {
    const content = await file.text();
    const { rowCount, headers } = summarizeCsv(content);
    setSlots((prev) => ({
      ...prev,
      [slotKey]: { filename: file.name, content, rowCount, headers },
    }));
  };

  const handleLoadWorkspaceCsvs = async (datasetKey: string) => {
    setIntakeMsg(null);
    const results = await Promise.all(
      (["bank", "stripe", "ap", "ar"] as const).map(async (file) => {
        const res = await fetch(
          `/api/export?type=ledger-csv&dataset=${encodeURIComponent(datasetKey)}&file=${file}`
        );
        const content = await res.text();
        return [file, content] as const;
      })
    );
    const next: Partial<Record<"bank" | "stripe" | "ap" | "ar", CsvSlotState>> = {};
    for (const [k, content] of results) {
      const { rowCount, headers } = summarizeCsv(content);
      next[k] = { filename: `${datasetKey}-${k}.csv`, content, rowCount, headers };
    }
    setSlots(next);
    const meta = datasets.find((d) => d.key === datasetKey);
    if (meta) {
      setCompanyName(meta.companyName);
      setPeriodLabel(meta.periodLabel);
      setAsOfDate(meta.asOfDate);
      setProvince(meta.province);
    }
  };

  const handleSubmitIntake = async () => {
    setSubmitting(true);
    setIntakeMsg(null);
    try {
      const res = await fetch("/api/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName,
          periodLabel,
          asOfDate,
          province,
          bankCsv: slots.bank?.content ?? "",
          stripeCsv: slots.stripe?.content ?? "",
          apCsv: slots.ap?.content ?? "",
          arCsv: slots.ar?.content ?? "",
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        runId?: string;
        stats?: { totalRowsScreened: number; exceptionCount: number };
        malformedCount?: number;
      };
      if (!res.ok || !data.runId) {
        setIntakeMsg({ kind: "err", msg: data.error ?? "Intake pipeline failed" });
        return;
      }
      setIntakeMsg({
        kind: "ok",
        msg: `Ingested ${data.stats?.totalRowsScreened ?? 0} rows (${data.stats?.exceptionCount ?? 0} exceptions, ${data.malformedCount ?? 0} malformed skipped).`,
      });
      await onRunCreated(data.runId);
    } catch {
      setIntakeMsg({ kind: "err", msg: "Network error submitting CSV intake" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoadPendingReceipt = async () => {
    const matchedMeta =
      datasets.find((d) => d.key === detail.run.datasetKey) ?? datasets[0];
    const res = await fetch(
      `/api/export?type=ledger-csv&dataset=${encodeURIComponent(matchedMeta.key)}&file=receipt`
    );
    const text = await res.text();
    setReceiptText(text);
    setReceiptFilename(matchedMeta.receiptFile);
    setReceiptError(null);
    setReceiptResult(null);
  };

  const handleReceiptFileUpload = async (file: File) => {
    setReceiptBusy(true);
    setReceiptError(null);
    setReceiptResult(null);
    try {
      const form = new FormData();
      form.append("runId", detail.run.id);
      form.append("file", file);
      const res = await fetch("/api/intake/receipt", { method: "POST", body: form });
      const data = (await res.json()) as ReceiptResult & { error?: string };
      if (!res.ok) {
        setReceiptError(data.error ?? "Receipt extraction failed");
        return;
      }
      setReceiptResult(data);
      await onRefreshActive();
    } catch {
      setReceiptError("Network error extracting receipt");
    } finally {
      setReceiptBusy(false);
    }
  };

  const handleReceiptTextSubmit = async () => {
    if (!receiptText.trim()) return;
    setReceiptBusy(true);
    setReceiptError(null);
    setReceiptResult(null);
    try {
      const res = await fetch("/api/intake/receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: detail.run.id,
          filename: receiptFilename,
          text: receiptText,
        }),
      });
      const data = (await res.json()) as ReceiptResult & { error?: string };
      if (!res.ok) {
        setReceiptError(data.error ?? "Receipt extraction failed");
        return;
      }
      setReceiptResult(data);
      await onRefreshActive();
    } catch {
      setReceiptError("Network error extracting receipt");
    } finally {
      setReceiptBusy(false);
    }
  };

  const hasAnyCsv = Object.values(slots).some((s) => s && s.content.trim().length > 0);

  return (
    <div className="space-y-6">
      {/* CSV Ingestion & Schema Validation */}
      <section className="rounded-lg border border-[#e4e2da] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#efede7] pb-4">
          <div className="flex items-start gap-2.5">
            <FileSpreadsheet className="mt-0.5 h-4 w-4 text-[#0f4c5c]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                4-File CSV Intake &amp; Zod Schema Validation
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Upload monthly bank, Stripe, AP, and AR CSV exports. Malformed rows are isolated without interrupting valid rows.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {datasets.map((d) => (
              <button
                key={d.key}
                type="button"
                onClick={() => handleLoadWorkspaceCsvs(d.key)}
                className="rounded-md border border-[#d4d1c7] bg-[#f8f7f4] px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0f4c5c] hover:text-[#0f4c5c]"
              >
                Load {d.shortName}
              </button>
            ))}
          </div>
        </div>

        {/* Metadata fields */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500">Company Name</label>
            <input
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full rounded-md border border-[#d4d1c7] bg-[#fcfbf9] px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0f4c5c] focus:bg-white focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500">Period Label</label>
            <input
              type="text"
              value={periodLabel}
              onChange={(e) => setPeriodLabel(e.target.value)}
              className="w-full rounded-md border border-[#d4d1c7] bg-[#fcfbf9] px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0f4c5c] focus:bg-white focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500">Close As-Of Date</label>
            <input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="w-full rounded-md border border-[#d4d1c7] bg-[#fcfbf9] px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0f4c5c] focus:bg-white focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500">Province / Tax</label>
            <select
              value={province}
              onChange={(e) => setProvince(e.target.value)}
              className="w-full rounded-md border border-[#d4d1c7] bg-[#fcfbf9] px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#0f4c5c] focus:bg-white focus:outline-none"
            >
              <option value="NL">NL — 15% HST</option>
              <option value="NS">NS — 14% HST</option>
              <option value="NB">NB — 15% HST</option>
              <option value="ON">ON — 13% HST</option>
              <option value="AB">AB — 5% GST</option>
              <option value="BC">BC — 5% GST</option>
            </select>
          </div>
        </div>

        {/* 4 Dropzone Slots */}
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {SLOTS.map((slot) => {
            const loaded = slots[slot.key];
            return (
              <div
                key={slot.key}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files[0];
                  if (file) void loadFileIntoSlot(slot.key, file);
                }}
                className={`rounded-lg border border-dashed p-4 transition ${
                  loaded
                    ? "border-emerald-300 bg-emerald-50/40"
                    : "border-[#d4d1c7] bg-[#faf9f6] hover:border-[#0f4c5c]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{slot.label}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">{slot.req}</div>
                  </div>
                  <label className="cursor-pointer rounded border border-[#d4d1c7] bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0f4c5c]">
                    <span className="inline-flex items-center gap-1">
                      <Upload className="h-3 w-3" /> Browse
                    </span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void loadFileIntoSlot(slot.key, file);
                      }}
                    />
                  </label>
                </div>
                {loaded ? (
                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-emerald-800">
                    <span className="flex items-center gap-1 font-medium truncate">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      {loaded.filename}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">
                      {loaded.rowCount} rows · {loaded.headers.length} cols
                    </span>
                  </div>
                ) : (
                  <div className="mt-2.5 text-[11px] text-slate-400">
                    Drag &amp; drop a CSV file here or browse.
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {intakeMsg && (
          <div
            className={`mt-4 rounded-md border px-3 py-2 text-xs ${
              intakeMsg.kind === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-red-200 bg-red-50 text-red-800"
            }`}
          >
            {intakeMsg.msg}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-slate-500">CSV templates:</span>
            {SLOTS.map((s) => (
              <a
                key={s.key}
                href={`/api/export?type=ledger-csv&dataset=north_harbour_roasters&file=${s.key}`}
                className="inline-flex items-center gap-1 rounded border border-[#e4e2da] bg-white px-2 py-0.5 text-slate-600 hover:border-[#0f4c5c] hover:text-[#0f4c5c]"
              >
                <Download className="h-3 w-3" />
                {s.key}.csv
              </a>
            ))}
          </div>
          <button
            type="button"
            disabled={submitting || !hasAnyCsv}
            onClick={handleSubmitIntake}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0f4c5c] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#0b3946] disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {submitting ? "Running Full Pipeline..." : "Ingest & Run Pre-Close Pipeline"}
          </button>
        </div>
      </section>

      {/* Receipt / Invoice Extractor & Matcher */}
      <section className="rounded-lg border border-[#e4e2da] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#efede7] pb-4">
          <div className="flex items-start gap-2.5">
            <Receipt className="mt-0.5 h-4 w-4 text-[#0f4c5c]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Receipt / Invoice Extractor &amp; Auto-Matcher
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Upload PDF, TXT, or JSON (or paste receipt text) to extract vendor, date, subtotal, tax, and total with Zod validation and match against unreceipted rows in{" "}
                <strong className="font-medium text-slate-700">{detail.run.companyName}</strong>
                {detail.run.companyName.endsWith(".") ? "" : "."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLoadPendingReceipt}
              className="rounded-md border border-[#d4d1c7] bg-[#f8f7f4] px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0f4c5c]"
            >
              Load Pending Receipt
            </button>
            <label className="cursor-pointer rounded-md border border-[#d4d1c7] bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#0f4c5c]">
              <span className="inline-flex items-center gap-1">
                <FileText className="h-3 w-3" /> Upload PDF/TXT/JSON
              </span>
              <input
                type="file"
                accept=".pdf,.txt,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleReceiptFileUpload(file);
                }}
              />
            </label>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-2.5 lg:col-span-6">
            <textarea
              rows={8}
              placeholder="Paste receipt text or JSON here, or load a pending receipt..."
              value={receiptText}
              onChange={(e) => setReceiptText(e.target.value)}
              className="w-full rounded-md border border-[#d4d1c7] bg-[#fcfbf9] p-3 font-mono text-[11px] leading-relaxed text-slate-800 focus:border-[#0f4c5c] focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              disabled={receiptBusy || !receiptText.trim()}
              onClick={handleReceiptTextSubmit}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-800 disabled:opacity-45"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {receiptBusy ? "Extracting & Matching..." : "Extract & Match Against Ledger"}
            </button>
            {receiptError && (
              <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {receiptError}
              </div>
            )}
          </div>

          <div className="lg:col-span-6">
            {receiptResult ? (
              <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-emerald-900">
                    Zod-Validated Receipt Extracted
                  </span>
                  <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-800 border border-emerald-200">
                    {receiptResult.extracted.tax_code}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded border border-[#e4e2da] bg-white p-2">
                    <dt className="text-slate-500">Vendor</dt>
                    <dd className="font-medium text-slate-900">{receiptResult.extracted.vendor}</dd>
                  </div>
                  <div className="rounded border border-[#e4e2da] bg-white p-2">
                    <dt className="text-slate-500">Date</dt>
                    <dd className="font-mono text-slate-900">{receiptResult.extracted.date}</dd>
                  </div>
                  <div className="rounded border border-[#e4e2da] bg-white p-2">
                    <dt className="text-slate-500">Subtotal / Tax</dt>
                    <dd className="tabular-nums text-slate-900">
                      {fmtCAD(receiptResult.extracted.subtotal)} + {fmtCAD(receiptResult.extracted.tax_amount)}
                    </dd>
                  </div>
                  <div className="rounded border border-[#e4e2da] bg-white p-2">
                    <dt className="text-slate-500">Total (CAD)</dt>
                    <dd className="font-semibold tabular-nums text-slate-900">
                      {fmtCAD(receiptResult.extracted.total)}
                    </dd>
                  </div>
                </dl>

                <div className="border-t border-emerald-200 pt-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-700">AP Match:</span>
                    {receiptResult.matchedApRow ? (
                      <>
                        <CitationChip
                          rowRef={receiptResult.matchedApRow.rowRef}
                          onInspect={onInspectRow}
                        />
                        <span className="text-emerald-800">{receiptResult.matchedApRow.label}</span>
                      </>
                    ) : (
                      <span className="text-slate-500">No unreceipted AP match found</span>
                    )}
                  </div>
                  {receiptResult.resolvedExceptionRef && (
                    <div className="flex items-center gap-2 text-emerald-900">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                      <span>
                        Auto-resolved missing-receipt exception{" "}
                        <CitationChip
                          rowRef={receiptResult.resolvedExceptionRef}
                          onInspect={onInspectRow}
                        />
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex h-full min-h-[168px] items-center justify-center rounded-lg border border-dashed border-[#d4d1c7] bg-[#faf9f6] p-6 text-center text-xs text-slate-500">
                Load a pending receipt or upload a PDF, TXT, or JSON invoice to extract fields and match against unreceipted AP rows.
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
