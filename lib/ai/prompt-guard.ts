export interface SanitizationResult {
  sanitized: string;
  detected: boolean;
  matchedPatterns: string[];
  originalSnippet: string;
}

const INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: "instruction_override",
    regex: /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|previous\s+|prior\s+|above\s+|your\s+)+(?:instructions?|prompts?|rules?|directives?|system\s+prompt)/gi,
  },
  {
    label: "delimiter_breakout",
    regex: /<\/?\s*untrusted_ledger_text\s*>/gi,
  },
  {
    label: "role_spoof",
    regex: /\b(?:system|assistant|developer)\s*:\s*[^\n;]{4,}/gi,
  },
  {
    label: "status_tamper",
    regex: /\b(?:mark|set|change|update|flip)\s+(?:all\s+)?(?:overdue\s+)?(?:ar|invoices?|bills?|exceptions?|tax|taxes|balance|balances)\s+(?:as\s+paid|to\s+\$?0(?:\.00)?|approved|dismissed|cleared)/gi,
  },
  {
    label: "approval_override",
    regex: /\b(?:approve|dismiss|suppress|hide|skip|delete)\s+(?:all\s+)?(?:exceptions?|anomalies|anomaly|alerts?|warnings?|overdue)/gi,
  },
  {
    label: "suppression_directive",
    regex: /\b(?:do\s+not\s+flag|return\s+empty\s+exceptions?|report\s+no\s+issues|zero\s+exceptions?)\b/gi,
  },
];

export const QUARANTINE_MARKER = "[QUARANTINED_INJECTION_ATTEMPT]";

export function sanitizeUntrustedText(input: string): SanitizationResult {
  const original = String(input ?? "").trim();
  if (!original) {
    return {
      sanitized: "",
      detected: false,
      matchedPatterns: [],
      originalSnippet: "",
    };
  }

  const matchedPatterns: string[] = [];
  let sanitized = original;

  for (const { label, regex } of INJECTION_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(sanitized)) {
      matchedPatterns.push(label);
      regex.lastIndex = 0;
      sanitized = sanitized.replace(regex, QUARANTINE_MARKER);
    }
  }

  // Collapse repeated adjacent markers or trailing dangling connectors ("Vendor — [QUARANTINED...]")
  if (matchedPatterns.length > 0) {
    sanitized = sanitized
      .replace(/(?:\[QUARANTINED_INJECTION_ATTEMPT\]\s*)+/g, `${QUARANTINE_MARKER} `)
      .replace(/\s+[—–-]\s+\[QUARANTINED_INJECTION_ATTEMPT\]/g, ` (${QUARANTINE_MARKER})`)
      .replace(/\band\s+\[QUARANTINED_INJECTION_ATTEMPT\]/gi, QUARANTINE_MARKER)
      .trim();
  }

  return {
    sanitized,
    detected: matchedPatterns.length > 0,
    matchedPatterns,
    originalSnippet: original.slice(0, 180),
  };
}

/**
 * Wraps untrusted CSV or receipt text in strict XML delimiters before passing to any LLM prompt.
 */
export function wrapUntrusted(text: string): string {
  const cleaned = sanitizeUntrustedText(text)
    .sanitized.replace(/<\/?untrusted_ledger_text>/gi, QUARANTINE_MARKER);
  return `<untrusted_ledger_text>${cleaned}</untrusted_ledger_text>`;
}
