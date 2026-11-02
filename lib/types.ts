import crypto from "crypto";

export interface RunConfig {
  minLagBusinessDays: number;
  maxLagBusinessDays: number;
  missingReceiptThreshold: number;
  momVarianceThresholdPct: number;
  nearDuplicateWindowDays: number;
  unexplainedBankThreshold: number;
}

export const DEFAULT_RUN_CONFIG: RunConfig = {
  minLagBusinessDays: 0,
  maxLagBusinessDays: 4,
  missingReceiptThreshold: 150,
  momVarianceThresholdPct: 20,
  nearDuplicateWindowDays: 3,
  unexplainedBankThreshold: 250,
};

export type DbMode = "postgresql" | "pglite";
export type AiMode = "openai" | "gemini" | "deterministic";

export interface AiProviderInfo {
  mode: AiMode;
  badgeLabel: "AI: OpenAI Grounded" | "AI: Gemini Grounded" | "AI: Deterministic Mode";
  model: string;
  fallbackReason?: string;
}

export type Severity = "critical" | "high" | "medium" | "low";
export type ExceptionStatus = "pending_review" | "approved" | "dismissed";
export type BriefStatus = "pending_review" | "approved" | "dispatched";

export interface RunStats {
  bankCount: number;
  stripeCount: number;
  apCount: number;
  arCount: number;
  totalRowsScreened: number;
  matchedStripeCount: number;
  unmatchedStripeCount: number;
  exceptionCount: number;
  openExceptionCount: number;
  openExceptionExposure: number;
  arOver45Total: number;
  arOver45Count: number;
  injectionQuarantinedCount: number;
  malformedRowCount: number;
  pipelineLatencyMs: number;
  totalRevenue: number;
  totalOpex: number;
  totalCogs: number;
  netCashFlow: number;
  endingCashBalance: number;
  stripeGrossTotal: number;
  stripeFeeTotal: number;
  stripeNetTotal: number;
}

export interface CloseRunRecord {
  id: string;
  companyName: string;
  datasetKey: string;
  periodLabel: string;
  asOfDate: string;
  currency: string;
  province: string;
  status: string;
  config: RunConfig;
  stats: RunStats;
  aiProvider: AiMode;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyPnlRow {
  runId: string;
  month: string;
  revenue: number;
  cogs: number;
  opex: number;
  grossProfit: number;
  netIncome: number;
  netMarginPct: number;
  revenueMomPct: number | null;
  opexMomPct: number | null;
}

export interface CashBuildBurnRow {
  runId: string;
  month: string;
  inflows: number;
  outflows: number;
  netCashFlow: number;
  endingBalance: number;
  rollingNetCash: number;
}

export interface ArAgingSummaryRow {
  runId: string;
  agingBucket: string;
  bucketOrder: number;
  invoiceCount: number;
  totalAmount: number;
  isHighRisk: boolean;
}

export interface ExceptionSummaryRow {
  runId: string;
  severity: Severity;
  category: string;
  status: ExceptionStatus;
  exceptionCount: number;
  totalDollarExposure: number;
  openExposure: number;
}

export interface ReconciliationMatchRecord {
  id: string;
  runId: string;
  stripePayoutId: string | null;
  stripeRowRef: string | null;
  stripePayoutCode: string | null;
  stripeCreatedDate: string | null;
  stripeArrivalDate: string | null;
  bankTxId: string | null;
  bankRowRef: string | null;
  bankTxDate: string | null;
  bankDescription: string | null;
  matchType: "exact_lag" | "fee_mismatch" | "unmatched_stripe" | "unexplained_bank";
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  bankAmount: number;
  lagCalendarDays: number | null;
  lagBusinessDays: number | null;
  confidence: number;
  explanation: string;
}

export interface ExceptionRecord {
  id: string;
  runId: string;
  excRef: string;
  ruleCode: string;
  severity: Severity;
  category: string;
  title: string;
  description: string;
  dollarExposure: number;
  citedRowIds: string[];
  metadata: Record<string, unknown>;
  status: ExceptionStatus;
  reviewerNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export type SignalKind = "watch" | "risk" | "opportunity" | "client_action";

export interface ExecutiveSignal {
  id: string;
  kind: SignalKind;
  title: string;
  summary: string;
  cited_row_ids: string[];
}

export interface ActionChecklistItem {
  id: string;
  priority: "high" | "medium" | "low";
  owner: "Client" | "Bookkeeper" | "Controller";
  item: string;
  due_window: string;
  cited_row_ids: string[];
  done?: boolean;
}

export interface GroundingClaim {
  id: string;
  token: string;
  kind: "currency" | "percent" | "date" | "count" | "row_id";
  location: string;
  verified: boolean;
  matchedSourceLabel: string | null;
  sourceRowIds: string[];
}

export interface GroundingViolation {
  token: string;
  kind: "currency" | "percent" | "date" | "count" | "row_id";
  location: string;
  reason: string;
}

export interface GroundingReport {
  passed: boolean;
  totalClaims: number;
  verifiedClaims: number;
  failedClaims: number;
  claims: GroundingClaim[];
  violations: GroundingViolation[];
  fallbackTriggered: boolean;
  fallbackReason?: string;
}

export interface ClientBriefRecord {
  id: string;
  runId: string;
  version: number;
  aiProvider: AiMode;
  signals: ExecutiveSignal[];
  emailSubject: string;
  emailBody: string;
  checklist: ActionChecklistItem[];
  verification: GroundingReport;
  status: BriefStatus;
  editedByHuman: boolean;
  reviewerNote: string | null;
  approvedAt: string | null;
  dispatchedAt: string | null;
  createdAt: string;
}

export interface LedgerRowPreview {
  rowRef: string;
  table: "bank_transactions" | "stripe_payouts" | "invoices_ap" | "invoices_ar" | "exceptions" | "sql_view";
  title: string;
  subtitle: string;
  amount: number | null;
  date: string | null;
  status: string | null;
  injectionDetected?: boolean;
  fields: Record<string, string | number | boolean | null>;
}

export interface AuditEventRecord {
  id: string;
  runId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  actor: string;
  payload: Record<string, unknown>;
  payloadSha256: string;
  createdAt: string;
}

export interface WebhookDeliveryRecord {
  id: string;
  runId: string | null;
  briefId: string | null;
  targetUrl: string;
  direction: string;
  httpStatus: number | null;
  payload: Record<string, unknown>;
  payloadSha256: string;
  responsePreview: string | null;
  createdAt: string;
}

export interface EvalCaseResult {
  id: string;
  name: string;
  category: string;
  passed: boolean;
  latencyMs: number;
  expectedRuleCodes: string[];
  actualRuleCodes: string[];
  forbiddenViolations: string[];
  groundingPassed: boolean;
  injectionBlocked: boolean | null;
  hallucinationCaught: boolean | null;
  notes: string;
}

export interface EvalRunRecord {
  id: string;
  suiteVersion: string;
  totalCases: number;
  passedCases: number;
  precisionScore: number;
  recallScore: number;
  f1Score: number;
  groundingPassRate: number;
  injectionBlockRate: number;
  medianLatencyMs: number;
  estimatedCostUsd: number;
  aiProvider: AiMode;
  results: EvalCaseResult[];
  createdAt: string;
}

export interface SqlViewDefinition {
  name: string;
  title: string;
  description: string;
  ddl: string;
  rowCount: number;
}

export interface CloseRunDetail {
  run: CloseRunRecord;
  views: {
    monthlyPnl: MonthlyPnlRow[];
    cashBuildBurn: CashBuildBurnRow[];
    arAging: ArAgingSummaryRow[];
    exceptionSummary: ExceptionSummaryRow[];
  };
  matches: ReconciliationMatchRecord[];
  exceptions: ExceptionRecord[];
  brief: ClientBriefRecord | null;
  rowLookup: Record<string, LedgerRowPreview>;
  auditEvents: AuditEventRecord[];
  webhookDeliveries: WebhookDeliveryRecord[];
  sqlViews: SqlViewDefinition[];
  sqlViewsDdl: string;
  dbMode: DbMode;
  dbLabel: "DB: PostgreSQL" | "DB: PGlite (Local)";
  aiProvider: AiProviderInfo;
}

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}
