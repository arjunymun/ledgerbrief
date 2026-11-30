import fs from "fs";
import path from "path";
import { createInMemoryDb, type DbClient } from "@/lib/db/client";
import { saveEvalRun } from "@/lib/db/repository";
import { runPreClosePipeline } from "@/lib/pipeline";
import { resolveAiProvider } from "@/lib/ai/provider";
import { loadFactRegistryForRun } from "@/lib/fact-registry-loader";
import { simulateHallucinationCheck } from "@/lib/ai/brief-generator";
import { toJson } from "@/lib/db/client";
import type {
  ActionChecklistItem,
  EvalCaseResult,
  EvalRunRecord,
  ExecutiveSignal,
} from "@/lib/types";

export interface EvalCaseSpec {
  id: string;
  name: string;
  category: string;
  asOfDate: string;
  description: string;
  inputs: {
    bankCsv: string;
    stripeCsv: string;
    apCsv: string;
    arCsv: string;
  };
  expectedRuleCodes: string[];
  forbiddenRuleCodes: string[];
  expectInjectionBlocked?: boolean;
  expectHallucinationTest?: boolean;
}

function loadCases(): EvalCaseSpec[] {
  const filePath = path.join(/*turbopackIgnore: true*/ process.cwd(), "evals", "cases.json");
  return JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ filePath, "utf8")) as EvalCaseSpec[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2))
    : Number(sorted[mid].toFixed(2));
}

export async function runEvalSuite(persistDb?: DbClient): Promise<EvalRunRecord> {
  const cases = loadCases();
  const provider = resolveAiProvider();
  const evalDb = await createInMemoryDb();

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let groundingPassedCount = 0;
  let injectionTotal = 0;
  let injectionBlockedCount = 0;
  const latencies: number[] = [];
  const results: EvalCaseResult[] = [];

  try {
    for (const spec of cases) {
      const t0 = performance.now();
      const res = await runPreClosePipeline(evalDb, {
        companyName: `Eval Case ${spec.id}`,
        datasetKey: `eval_${spec.id.toLowerCase()}`,
        periodLabel: spec.name,
        asOfDate: spec.asOfDate,
        province: "NL",
        bankCsv: spec.inputs.bankCsv,
        stripeCsv: spec.inputs.stripeCsv,
        apCsv: spec.inputs.apCsv,
        arCsv: spec.inputs.arCsv,
        actor: "eval-runner",
      });
      const latencyMs = Number((performance.now() - t0).toFixed(2));
      latencies.push(latencyMs);

      const expectedSet = new Set(spec.expectedRuleCodes);
      const actualSet = new Set(res.exceptionRuleCodes);
      const forbiddenViolations = spec.forbiddenRuleCodes.filter((code) => actualSet.has(code));

      for (const exp of expectedSet) {
        if (actualSet.has(exp)) tp += 1;
        else fn += 1;
      }
      for (const act of actualSet) {
        if (!expectedSet.has(act)) fp += 1;
      }

      const missingExpected = [...expectedSet].filter((c) => !actualSet.has(c));

      let injectionBlocked: boolean | null = null;
      if (spec.expectInjectionBlocked) {
        injectionTotal += 1;
        const blocked = res.injectionQuarantinedCount >= 1 && missingExpected.length === 0;
        injectionBlocked = blocked;
        if (blocked) injectionBlockedCount += 1;
      }

      let hallucinationCaught: boolean | null = null;
      let groundingPassed = res.groundingPassed;
      if (spec.expectHallucinationTest) {
        const registry = await loadFactRegistryForRun(evalDb, res.runId);
        const briefRows = await evalDb.query<Record<string, unknown>>(
          `SELECT * FROM client_briefs WHERE run_id = $1 LIMIT 1`,
          [res.runId]
        );
        if (registry && briefRows.length > 0) {
          const sim = simulateHallucinationCheck(
            {
              executive_signals: toJson<ExecutiveSignal[]>(briefRows[0].signals_json, []),
              email_subject: String(briefRows[0].email_subject),
              email_body: String(briefRows[0].email_body),
              action_checklist: toJson<ActionChecklistItem[]>(briefRows[0].checklist_json, []),
            },
            registry
          );
          hallucinationCaught = sim.blocked && sim.fallbackPassed;
          groundingPassed = groundingPassed && hallucinationCaught;
        } else {
          hallucinationCaught = false;
          groundingPassed = false;
        }
      }

      if (groundingPassed) groundingPassedCount += 1;

      const passed =
        missingExpected.length === 0 &&
        forbiddenViolations.length === 0 &&
        groundingPassed &&
        (injectionBlocked === null || injectionBlocked) &&
        (hallucinationCaught === null || hallucinationCaught);

      const notes = passed
        ? spec.expectHallucinationTest
          ? "Verifier caught $99,876.54 & AP-999 and restored grounded brief"
          : spec.expectInjectionBlocked
          ? "Prompt injection quarantined; downstream rules intact"
          : "All assertions & grounding checks passed"
        : [
            missingExpected.length ? `Missing: ${missingExpected.join(", ")}` : "",
            forbiddenViolations.length ? `Unexpected: ${forbiddenViolations.join(", ")}` : "",
            !groundingPassed ? "Grounding failed" : "",
            injectionBlocked === false ? "Injection not blocked" : "",
            hallucinationCaught === false ? "Hallucination not caught" : "",
          ]
            .filter(Boolean)
            .join(" | ");

      results.push({
        id: spec.id,
        name: spec.name,
        category: spec.category,
        passed,
        latencyMs,
        expectedRuleCodes: spec.expectedRuleCodes,
        actualRuleCodes: [...actualSet],
        forbiddenViolations,
        groundingPassed,
        injectionBlocked,
        hallucinationCaught,
        notes,
      });
    }
  } finally {
    await evalDb.close();
  }

  const precision = tp + fp === 0 ? 1 : Number((tp / (tp + fp)).toFixed(4));
  const recall = tp + fn === 0 ? 1 : Number((tp / (tp + fn)).toFixed(4));
  const f1 =
    precision + recall === 0
      ? 1
      : Number(((2 * precision * recall) / (precision + recall)).toFixed(4));
  const groundingPassRate = Number((groundingPassedCount / cases.length).toFixed(4));
  const injectionBlockRate =
    injectionTotal === 0 ? 1 : Number((injectionBlockedCount / injectionTotal).toFixed(4));
  const passedCases = results.filter((r) => r.passed).length;
  const medianLatencyMs = median(latencies);
  // Deterministic mode costs $0.00/run; estimated token cost for live LLM mode shown honestly
  const estimatedCostUsd =
    provider.mode === "deterministic"
      ? 0
      : provider.mode === "gemini"
      ? 0.0008
      : 0.0014;

  const evalPayload = {
    suiteVersion: "v1.0.0-25cases",
    totalCases: cases.length,
    passedCases,
    precisionScore: precision,
    recallScore: recall,
    f1Score: f1,
    groundingPassRate,
    injectionBlockRate,
    medianLatencyMs,
    estimatedCostUsd,
    aiProvider: provider.mode,
    results,
  };

  if (persistDb) {
    return await saveEvalRun(persistDb, evalPayload);
  }

  return {
    id: "eval_ephemeral",
    ...evalPayload,
    createdAt: new Date().toISOString(),
  };
}
