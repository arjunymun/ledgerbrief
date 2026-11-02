-- LedgerBrief Relational Schema (PostgreSQL 16 & PGlite compatible)
-- Version: 001_init

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS close_runs (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  dataset_key TEXT NOT NULL,
  period_label TEXT NOT NULL,
  as_of_date DATE NOT NULL,
  currency TEXT NOT NULL DEFAULT 'CAD',
  province TEXT NOT NULL DEFAULT 'NL',
  status TEXT NOT NULL DEFAULT 'pending_review',
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  stats_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ai_provider TEXT NOT NULL DEFAULT 'deterministic',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES close_runs(id) ON DELETE CASCADE,
  row_ref TEXT NOT NULL,
  tx_date DATE NOT NULL,
  description TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  balance NUMERIC(14,2) NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Uncategorized',
  sanitized_description TEXT NOT NULL,
  sanitized_memo TEXT NOT NULL DEFAULT '',
  injection_detected BOOLEAN NOT NULL DEFAULT FALSE,
  receipt_matched_id TEXT,
  UNIQUE(run_id, row_ref)
);

CREATE TABLE IF NOT EXISTS stripe_payouts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES close_runs(id) ON DELETE CASCADE,
  row_ref TEXT NOT NULL,
  payout_id TEXT NOT NULL,
  created_date DATE NOT NULL,
  arrival_date DATE NOT NULL,
  gross_amount NUMERIC(14,2) NOT NULL,
  fee_amount NUMERIC(14,2) NOT NULL,
  net_amount NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL,
  UNIQUE(run_id, row_ref)
);

CREATE TABLE IF NOT EXISTS invoices_ap (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES close_runs(id) ON DELETE CASCADE,
  row_ref TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  vendor TEXT NOT NULL,
  bill_date DATE NOT NULL,
  due_date DATE NOT NULL,
  subtotal NUMERIC(14,2) NOT NULL,
  tax_amount NUMERIC(14,2) NOT NULL,
  total NUMERIC(14,2) NOT NULL,
  tax_code TEXT NOT NULL,
  category TEXT NOT NULL,
  receipt_attached BOOLEAN NOT NULL DEFAULT FALSE,
  memo TEXT NOT NULL DEFAULT '',
  sanitized_vendor TEXT NOT NULL,
  sanitized_memo TEXT NOT NULL DEFAULT '',
  injection_detected BOOLEAN NOT NULL DEFAULT FALSE,
  matched_receipt_json JSONB,
  UNIQUE(run_id, row_ref)
);

CREATE TABLE IF NOT EXISTS invoices_ar (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES close_runs(id) ON DELETE CASCADE,
  row_ref TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  customer TEXT NOT NULL,
  issue_date DATE NOT NULL,
  due_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL,
  paid_date DATE,
  sanitized_customer TEXT NOT NULL,
  injection_detected BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE(run_id, row_ref)
);

CREATE TABLE IF NOT EXISTS reconciliation_matches (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES close_runs(id) ON DELETE CASCADE,
  stripe_payout_id TEXT REFERENCES stripe_payouts(id) ON DELETE SET NULL,
  stripe_row_ref TEXT,
  bank_tx_id TEXT REFERENCES bank_transactions(id) ON DELETE SET NULL,
  bank_row_ref TEXT,
  match_type TEXT NOT NULL,
  gross_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  fee_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  net_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  bank_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  lag_calendar_days INT,
  lag_business_days INT,
  confidence NUMERIC(5,2) NOT NULL DEFAULT 1.00,
  explanation TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exceptions (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES close_runs(id) ON DELETE CASCADE,
  exc_ref TEXT NOT NULL,
  rule_code TEXT NOT NULL,
  severity TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  dollar_exposure NUMERIC(14,2) NOT NULL DEFAULT 0,
  cited_row_ids JSONB NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending_review',
  reviewer_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(run_id, exc_ref)
);

CREATE TABLE IF NOT EXISTS client_briefs (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES close_runs(id) ON DELETE CASCADE,
  version INT NOT NULL DEFAULT 1,
  ai_provider TEXT NOT NULL,
  signals_json JSONB NOT NULL,
  email_subject TEXT NOT NULL,
  email_body TEXT NOT NULL,
  checklist_json JSONB NOT NULL,
  verification_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review',
  edited_by_human BOOLEAN NOT NULL DEFAULT FALSE,
  reviewer_note TEXT,
  approved_at TIMESTAMPTZ,
  dispatched_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  run_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'system',
  payload_json JSONB NOT NULL,
  payload_sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS eval_runs (
  id TEXT PRIMARY KEY,
  suite_version TEXT NOT NULL,
  total_cases INT NOT NULL,
  passed_cases INT NOT NULL,
  precision_score NUMERIC(6,4) NOT NULL,
  recall_score NUMERIC(6,4) NOT NULL,
  f1_score NUMERIC(6,4) NOT NULL,
  grounding_pass_rate NUMERIC(6,4) NOT NULL,
  injection_block_rate NUMERIC(6,4) NOT NULL,
  median_latency_ms NUMERIC(10,2) NOT NULL,
  estimated_cost_usd NUMERIC(10,6) NOT NULL,
  ai_provider TEXT NOT NULL,
  results_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  run_id TEXT,
  brief_id TEXT,
  target_url TEXT NOT NULL,
  direction TEXT NOT NULL,
  http_status INT,
  payload_json JSONB NOT NULL,
  payload_sha256 TEXT NOT NULL,
  response_preview TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bank_tx_run_id ON bank_transactions(run_id);
CREATE INDEX IF NOT EXISTS idx_stripe_payouts_run_id ON stripe_payouts(run_id);
CREATE INDEX IF NOT EXISTS idx_invoices_ap_run_id ON invoices_ap(run_id);
CREATE INDEX IF NOT EXISTS idx_invoices_ar_run_id ON invoices_ar(run_id);
CREATE INDEX IF NOT EXISTS idx_recon_matches_run_id ON reconciliation_matches(run_id);
CREATE INDEX IF NOT EXISTS idx_exceptions_run_id ON exceptions(run_id);
CREATE INDEX IF NOT EXISTS idx_client_briefs_run_id ON client_briefs(run_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_run_id ON audit_events(run_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_created_at ON audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_created_at ON webhook_deliveries(created_at DESC);
