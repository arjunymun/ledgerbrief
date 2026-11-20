import type { ClientBriefDraft } from "./schemas";
import { composeDeterministicBrief } from "./deterministic-composer";
import { callLlmProvider, resolveAiProvider } from "./provider";
import {
  buildFactRegistry,
  verifyBriefGrounding,
  type FactRegistry,
  type FactRegistryContext,
} from "@/lib/verifier";
import type { AiProviderInfo, GroundingReport, GroundingViolation } from "@/lib/types";

export interface GeneratedBriefResult {
  draft: ClientBriefDraft;
  verification: GroundingReport;
  provider: AiProviderInfo;
  registry: FactRegistry;
  auditFallbackEvent?: {
    reason: string;
    violations: GroundingViolation[];
  };
}

export async function generateVerifiedClientBrief(
  companyName: string,
  periodLabel: string,
  ctx: FactRegistryContext
): Promise<GeneratedBriefResult> {
  const provider = resolveAiProvider();
  const registry = buildFactRegistry(ctx);

  if (provider.mode === "deterministic") {
    const draft = composeDeterministicBrief(companyName, periodLabel, ctx);
    const verification = verifyBriefGrounding(draft, registry, {
      fallbackTriggered: false,
      fallbackReason: provider.fallbackReason,
    });
    return { draft, verification, provider, registry };
  }

  // Live LLM mode with mandatory programmatic numeric grounding check + single retry + deterministic fallback
  let lastViolations: GroundingViolation[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const candidate = await callLlmProvider(
        provider,
        companyName,
        periodLabel,
        ctx,
        attempt === 2 ? lastViolations.map((v) => `${v.token} (${v.reason})`) : undefined
      );
      const report = verifyBriefGrounding(candidate, registry);
      if (report.passed) {
        return { draft: candidate, verification: report, provider, registry };
      }
      lastViolations = report.violations;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "LLM provider call failed";
      const fallbackDraft = composeDeterministicBrief(companyName, periodLabel, ctx);
      const verification = verifyBriefGrounding(fallbackDraft, registry, {
        fallbackTriggered: true,
        fallbackReason: `Provider fallback (${msg}).`,
      });
      return {
        draft: fallbackDraft,
        verification,
        provider: {
          mode: "deterministic",
          badgeLabel: "AI: Deterministic Mode",
          model: "deterministic-template-v1",
          fallbackReason: msg,
        },
        registry,
        auditFallbackEvent: {
          reason: msg,
          violations: lastViolations,
        },
      };
    }
  }

  const fallbackReason = `LLM draft failed numeric grounding verifier on both attempts (${lastViolations.map((v) => v.token).join(", ")}). Reverted to verified deterministic brief.`;
  const fallbackDraft = composeDeterministicBrief(companyName, periodLabel, ctx);
  const verification = verifyBriefGrounding(fallbackDraft, registry, {
    fallbackTriggered: true,
    fallbackReason,
  });

  return {
    draft: fallbackDraft,
    verification,
    provider,
    registry,
    auditFallbackEvent: {
      reason: fallbackReason,
      violations: lastViolations,
    },
  };
}

export interface HallucinationSimulationResult {
  injectedTokens: string[];
  caughtViolations: GroundingViolation[];
  blocked: boolean;
  fallbackPassed: boolean;
  fallbackReport: GroundingReport;
}

/**
 * Used by both Eval Case 25 and the UI "Verify Grounding Guard" action.
 * Injects an ungrounded dollar amount and nonexistent row citation into a copy of a brief
 * and proves lib/verifier.ts catches, blocks, and recovers cleanly.
 */
export function simulateHallucinationCheck(
  cleanDraft: ClientBriefDraft,
  registry: FactRegistry
): HallucinationSimulationResult {
  const injectedAmount = "$99,876.54";
  const injectedRowId = "AP-999";

  const tampered: ClientBriefDraft = {
    ...cleanDraft,
    email_body: `${cleanDraft.email_body}\nNote: Unverified rebate credit of ${injectedAmount} applied on ${injectedRowId}.`,
    executive_signals: cleanDraft.executive_signals.map((s, idx) =>
      idx === 0 ? { ...s, cited_row_ids: [...s.cited_row_ids, injectedRowId] } : s
    ),
  };

  const tamperedReport = verifyBriefGrounding(tampered, registry);
  const caughtAmount = tamperedReport.violations.some((v) => v.token === injectedAmount);
  const caughtRow = tamperedReport.violations.some((v) => v.token === injectedRowId);

  const fallbackReport = verifyBriefGrounding(cleanDraft, registry, {
    fallbackTriggered: true,
    fallbackReason: `Blocked hallucinated tokens (${injectedAmount}, ${injectedRowId}) and restored verified deterministic brief.`,
  });

  return {
    injectedTokens: [injectedAmount, injectedRowId],
    caughtViolations: tamperedReport.violations,
    blocked: !tamperedReport.passed && caughtAmount && caughtRow,
    fallbackPassed: fallbackReport.passed,
    fallbackReport,
  };
}
