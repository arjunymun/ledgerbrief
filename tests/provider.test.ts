import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAiProvider } from "@/lib/ai/provider";
import { generateVerifiedClientBrief } from "@/lib/ai/brief-generator";
import { composeDeterministicBrief } from "@/lib/ai/deterministic-composer";
import { createInMemoryDb } from "@/lib/db/client";
import { queryAnalyticsViews } from "@/lib/db/repository";
import { runPreClosePipeline } from "@/lib/pipeline";
import { parseLedgerCsvBundle } from "@/lib/reconcile/csv-parser";
import { reconcileStripeAndBank } from "@/lib/reconcile/stripe-matcher";
import { loadWorkspaceLedgerCsvs } from "@/lib/ledgers";
import { DEFAULT_RUN_CONFIG } from "@/lib/types";
import type { FactRegistryContext } from "@/lib/verifier";

const ORIGINAL_ENV = { ...process.env };

function restoreEnv() {
  for (const key of ["LLM_PROVIDER", "OPENAI_API_KEY", "OPENAI_MODEL", "GEMINI_API_KEY", "GEMINI_MODEL"]) {
    if (ORIGINAL_ENV[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL_ENV[key];
  }
}

async function buildNorthHarbourContext(): Promise<{ ctx: FactRegistryContext; cleanup: () => Promise<void> }> {
  const db = await createInMemoryDb();
  const ledger = loadWorkspaceLedgerCsvs("north_harbour_roasters");
  const parsed = parseLedgerCsvBundle({
    bankCsv: ledger.bankCsv,
    stripeCsv: ledger.stripeCsv,
    apCsv: ledger.apCsv,
    arCsv: ledger.arCsv,
  });
  const recon = reconcileStripeAndBank(parsed.stripe, parsed.bank, parsed.ar, DEFAULT_RUN_CONFIG);
  const run = await runPreClosePipeline(db, {
    companyName: ledger.meta.companyName,
    datasetKey: ledger.meta.key,
    periodLabel: ledger.meta.periodLabel,
    asOfDate: ledger.meta.asOfDate,
    province: ledger.meta.province,
    bankCsv: ledger.bankCsv,
    stripeCsv: ledger.stripeCsv,
    apCsv: ledger.apCsv,
    arCsv: ledger.arCsv,
  });
  const views = await queryAnalyticsViews(db, run.runId);
  const excRows = await db.query<Record<string, unknown>>(`SELECT * FROM exceptions WHERE run_id = $1`, [run.runId]);
  const ctx: FactRegistryContext = {
    asOfDate: ledger.meta.asOfDate,
    config: DEFAULT_RUN_CONFIG,
    stats: run.stats,
    bank: parsed.bank,
    stripe: parsed.stripe,
    ap: parsed.ap,
    ar: parsed.ar,
    matches: recon.matches,
    exceptions: excRows.map((e) => ({
      excRef: String(e.exc_ref),
      ruleCode: String(e.rule_code),
      severity: String(e.severity) as "critical" | "high" | "medium" | "low",
      category: String(e.category),
      title: String(e.title),
      description: String(e.description),
      dollarExposure: Number(e.dollar_exposure),
      citedRowIds: (typeof e.cited_row_ids === "string" ? JSON.parse(e.cited_row_ids) : e.cited_row_ids) as string[],
      metadata: (typeof e.metadata_json === "string" ? JSON.parse(e.metadata_json) : e.metadata_json) as Record<string, unknown>,
    })),
    views,
  };
  return { ctx, cleanup: () => db.close() };
}

describe("AI Provider Adapter, Retry & Fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    restoreEnv();
  });

  it("resolves provider modes accurately based on env vars", () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    process.env.LLM_PROVIDER = "deterministic";
    expect(resolveAiProvider().badgeLabel).toBe("AI: Deterministic Mode");

    process.env.LLM_PROVIDER = "openai";
    expect(resolveAiProvider().mode).toBe("deterministic");
    expect(resolveAiProvider().fallbackReason).toContain("OPENAI_API_KEY");

    process.env.OPENAI_API_KEY = "sk-test";
    expect(resolveAiProvider().badgeLabel).toBe("AI: OpenAI Grounded");

    process.env.LLM_PROVIDER = "gemini";
    expect(resolveAiProvider().mode).toBe("deterministic");
    process.env.GEMINI_API_KEY = "AIza-test";
    expect(resolveAiProvider().badgeLabel).toBe("AI: Gemini Grounded");
  });

  it("accepts a grounded OpenAI response on the first attempt", async () => {
    const { ctx, cleanup } = await buildNorthHarbourContext();
    try {
      const grounded = composeDeterministicBrief("North Harbour Roasters Inc.", "Q4 2025 Close", ctx);
      process.env.LLM_PROVIDER = "openai";
      process.env.OPENAI_API_KEY = "sk-test";

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify(grounded) } }] }),
      });
      vi.stubGlobal("fetch", fetchMock);

      const res = await generateVerifiedClientBrief("North Harbour Roasters Inc.", "Q4 2025 Close", ctx);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res.provider.mode).toBe("openai");
      expect(res.verification.passed).toBe(true);
      expect(res.verification.fallbackTriggered).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("retries Gemini once after an ungrounded dollar figure and succeeds on attempt 2", async () => {
    const { ctx, cleanup } = await buildNorthHarbourContext();
    try {
      const grounded = composeDeterministicBrief("North Harbour Roasters Inc.", "Q4 2025 Close", ctx);
      const badDraft = {
        ...grounded,
        email_body: `${grounded.email_body}\nHallucinated rebate: $88,888.88.`,
      };
      process.env.LLM_PROVIDER = "gemini";
      process.env.GEMINI_API_KEY = "AIza-test";

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify(badDraft) }] } }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            candidates: [{ content: { parts: [{ text: JSON.stringify(grounded) }] } }],
          }),
        });
      vi.stubGlobal("fetch", fetchMock);

      const res = await generateVerifiedClientBrief("North Harbour Roasters Inc.", "Q4 2025 Close", ctx);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(res.provider.mode).toBe("gemini");
      expect(res.verification.passed).toBe(true);
      expect(res.verification.fallbackTriggered).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it("falls back to verified deterministic brief when OpenAI fails grounding twice", async () => {
    const { ctx, cleanup } = await buildNorthHarbourContext();
    try {
      const grounded = composeDeterministicBrief("North Harbour Roasters Inc.", "Q4 2025 Close", ctx);
      const badDraft = {
        ...grounded,
        email_body: `${grounded.email_body}\nFabricated credit: $77,777.77.`,
      };
      process.env.LLM_PROVIDER = "openai";
      process.env.OPENAI_API_KEY = "sk-test";

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify(badDraft) } }] }),
      });
      vi.stubGlobal("fetch", fetchMock);

      const res = await generateVerifiedClientBrief("North Harbour Roasters Inc.", "Q4 2025 Close", ctx);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(res.verification.passed).toBe(true);
      expect(res.verification.fallbackTriggered).toBe(true);
      expect(res.auditFallbackEvent).toBeDefined();
      expect(res.auditFallbackEvent?.violations.some((v) => v.token === "$77,777.77")).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
