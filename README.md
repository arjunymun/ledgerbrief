# LedgerBrief

Pre-close financial intake, deterministic reconciliation, and client exception workflows for Canadian small and mid-sized businesses and accounting practices.

LedgerBrief ingests monthly bank statements, Stripe payouts, accounts payable bills, accounts receivable invoices, and supporting receipts. All arithmetic, settlement matching, tax validation, and variance checks execute deterministically in integer-cent TypeScript and PostgreSQL SQL views; language models are used strictly for structured narrative drafting behind a sign-aware numeric verification gate and human approval workflow.

---

## Application Preview

### Overview & SQL Analytics
![LedgerBrief Overview & SQL Analytics](docs/screenshots/overview.png)

### Reconciliation & Exceptions
![LedgerBrief Reconciliation & Exceptions](docs/screenshots/reconciliation.png)

### Grounded Client Brief & Dispatch
![LedgerBrief Client Brief & Grounding Verification](docs/screenshots/client-brief.png)

### Intake & Receipt Matching
![LedgerBrief CSV Intake & Receipt Extractor](docs/screenshots/intake.png)

### Regression Suite & Live SQL Views
![LedgerBrief 25-Case Regression & Security Suite](docs/screenshots/evals.png)
![LedgerBrief Live SQL View Inspector](docs/screenshots/sql-views.png)

### Multi-Province Tax & Exception Screening
![LedgerBrief Atlantic Marine Exceptions](docs/screenshots/atlantic-marine.png)

---

## Architecture

```mermaid
flowchart LR
  A["Intake & Validation\n4 CSV exports + PDF/TXT/JSON receipts\nZod v4 · Prompt-Injection Guard"] --> B["Deterministic Engine\nInteger-cent matching & tax rules\nPostgreSQL / PGlite SQL views"]
  B --> C["Brief Composer & Verifier\nOpenAI / Gemini / Deterministic\nSign-aware FactRegistry check"]
  C --> D["Approval & Dispatch\nHITL gate (HTTP 409 enforced)\nSHA-256 webhook · Append-only audit"]
  B --> E["Regression Suite\n25 automated edge & security cases\nPrecision · Recall · Grounding"]
```

---

## Core Components

### 1. Relational Schema & SQL Analytics Views
- Supports **PostgreSQL 16** via `DATABASE_URL` (`DB: PostgreSQL`) with an automatic **embedded PGlite** fallback (`DB: PGlite (Local)`) persisted locally to `.ledgerbrief-data/pglite` and running in-memory on serverless platforms (`VERCEL=1`).
- Executes identical versioned SQL migrations on both engines:
  - `migrations/001_init.sql` — `close_runs`, `bank_transactions`, `stripe_payouts`, `invoices_ap`, `invoices_ar`, `reconciliation_matches`, `exceptions`, `client_briefs`, `audit_events`, `eval_runs`, `webhook_deliveries`.
  - `migrations/002_analytics_views.sql` — Four SQL views using CTEs and window functions (`LAG()`, `ROW_NUMBER()`, `SUM() OVER`):
    - `v_monthly_pnl`: Combined Stripe gross and non-void AR revenue, COGS, OpEx (AP OpEx plus Stripe fees), gross profit, net income, net margin %, and month-over-month deltas.
    - `v_cash_build_burn`: Monthly bank inflows, outflows, net cash flow, month-ending bank balance, and rolling cumulative net cash.
    - `v_ar_aging_summary`: Unpaid customer invoices bucketed against `close_runs.as_of_date` (`Current (0-30d)`, `31-45 days`, `46-60 days`, `60+ days`).
    - `v_exception_summary`: Grouped counts, total dollar exposure, and non-dismissed open exposure by severity, category, and review status.

### 2. Deterministic Reconciliation & Canadian Tax Engine
- **Stripe Settlement Matcher (`lib/reconcile/stripe-matcher.ts`)**: 1-to-1 integer-cent matching across a configurable business-day settlement window (default 0–4 business days, skipping weekends). Explains `Gross − Fee = Net` splits and flags unmatched payouts, fee-split mismatches, and unexplained bank flows.
- **Exception Rules (`lib/reconcile/anomaly-rules.ts`)**:
  - AR aging risk (`31–45d` medium, `46–60d` high, `60+d` critical)
  - Exact duplicate (`bill_id` or vendor + date + total) and near-duplicate AP bills (configurable day window, default 3 days)
  - Missing supplier receipts above configurable CAD threshold (default `$150.00`)
  - Canadian HST/GST validation (`NL_HST_15`, `NS_HST_14`, `NB_HST_15`, `PE_HST_15`, `ON_HST_13`, `GST_5`, `EXEMPT_0`)
  - Month-over-month OpEx category spikes and revenue drops (default `>= 20%`)
  - Round-dollar uncategorized contractor charges (`>= $1,000`, multiples of `$500`)
  - Row-level schema isolation (`MALFORMED_CSV_ROW`) so invalid CSV lines do not interrupt valid rows
- **Receipt Extractor (`lib/reconcile/receipt-extractor.ts`)**: Extracts vendor, date, subtotal, tax, and total from `.pdf` (`unpdf`), `.txt`, pasted text, or `.json` with Zod v4 validation and matches against unreceipted AP and bank records.

### 3. Input Hardening & Sign-Aware Numeric Verification
- **Prompt-Injection Guard (`lib/ai/prompt-guard.ts`)**: Detects and quarantines instruction overrides, role spoofing, delimiter breakouts (`</untrusted_ledger_text>`), and status-tampering phrases before prompt assembly, wrapping all untrusted ledger strings in `<untrusted_ledger_text>` delimiters.
- **Numeric Grounding Verifier (`lib/verifier.ts`)**: Extracts every currency amount (preserving explicit `+`/`−` sign), percentage (preserving explicit sign), date, count, and cited row reference from executive signals, email drafts, and action checklists, verifying each token against a deterministic `FactRegistry`. Sign flips (for example `+$2,219.20` when net cash flow is `-$2,219.20`), ungrounded amounts, and nonexistent row IDs are blocked.
- **Provider Adapter (`lib/ai/provider.ts`)**: Supports `openai` (`OPENAI_API_KEY`, default `gpt-4o-mini`), `gemini` (`GEMINI_API_KEY`, default `gemini-2.5-flash`), and `deterministic` modes. Live LLM drafts that fail numeric verification retry once with violation feedback and fall back to the verified deterministic composer if still ungrounded.

### 4. Approval Gate, Signed Webhooks & Audit Trail
- Outbound webhook dispatch (`POST /api/dispatch`) enforces both approval status (`approved`/`dispatched`) and passing numeric verification (`verification.passed === true`) server-side, returning HTTP `409 Conflict` if either check fails.
- Payloads are signed with SHA-256 (`X-LedgerBrief-Signature`) and support public `https://` destinations (Slack, HubSpot, Zapier, n8n) or the built-in `/api/webhook-sink` receiver with full payload inspection.
- `audit_events` is append-only and logs every pipeline run, approval, dismissal, edit, checklist update, receipt match, grounding guard check, evaluation run, and webhook dispatch with canonical SHA-256 payload digests.

---

## Included Client Workspaces (`data/ledgers/`)

Three pre-loaded Canadian Q4 2025 client workbooks (`as_of 2025-12-31`) are included under `data/ledgers/`:

| Workspace | Rows | Close Coverage |
| :--- | :---: | :--- |
| **North Harbour Roasters Inc.** (`St. John's, NL · Q4 2025`) | 125 (49 bank, 20 Stripe, 34 AP, 22 AR) | 2–3bd Stripe settlement lags (`2.9% + $0.30`), unmatched Dec 29 payout, fee-split discrepancy, exact and near-duplicate bills, NL 15% HST mismatches, unreceipted bills over `$150`, Marketing & Maintenance MoM spikes, `$4,500` uncategorized contractor charge, overdue wholesale AR, unexplained `$1,850` inflow, and embedded prompt-injection strings |
| **Harbourside Court Club** (`St. John's, NL · Q4 2025`) | 94 (36 bank, 16 Stripe, 26 AP, 16 AR) | Court booking & membership payouts, wallet credit refund, maintenance MoM spike, near-duplicate vendor bill, HST mismatch, missing receipt, `$2,000` uncategorized contractor fee, unmatched payout, and overdue league AR |
| **Atlantic Marine & Industrial Supply Ltd.** (`St. John's, NL · Multi-Province Q4 2025`) | 96 (36 bank, 14 Stripe, 30 AP, 16 AR) | Multi-province HST compliance (`NL_HST_15`, `NS_HST_14` effective April 1, 2025 under SOR/2025-77, `ON_HST_13`, `GST_5`, `EXEMPT_0`), Halifax supplier NS 14% vs 15% mismatch, near-duplicate freight bills, missing crane rental receipt (`$1,288`), Freight MoM spike, unmatched Dec 29 payout, and overdue marine AR |

---

## Verification & Benchmarks

Verified on Node 22 across both embedded PGlite and PostgreSQL 16 (`postgres:16-alpine`):

| Check | PGlite (Local) | PostgreSQL 16 |
| :--- | :--- | :--- |
| `npm run typecheck` (`tsc --noEmit`) | 0 errors | — |
| `npm run lint` (`eslint`) | 0 errors, 0 warnings | — |
| `npm run test` (Vitest) | 8 / 8 files · 19 / 19 tests passed | `db-views.test.ts` + `api-routes.test.ts` passed (2 / 2) |
| `npm run eval` (25 cases) | **25 / 25 passed** | **25 / 25 passed** |
| Anomaly Precision / Recall / F1 | **100.0% / 100.0% / 100.0%** | **100.0% / 100.0% / 100.0%** |
| Numeric Grounding Pass Rate | **100.0%** | **100.0%** |
| Prompt-Injection Block Rate | **100.0%** | **100.0%** |
| Median Latency / Case | 15.6 ms | 14.3 ms |
| `npm run build` | Compiled cleanly, 0 warnings | — |

GitHub Actions (`.github/workflows/ci.yml`) runs both verification jobs automatically on pushes and pull requests to `main`.

---

## Getting Started

### Local Development (Embedded PGlite)
```bash
npm install
npm run dev
```
Open `http://localhost:3000`. The first request automatically runs migrations and seeds North Harbour Roasters Inc.

### PostgreSQL 16 via Docker Compose
```bash
cp .env.example .env.local
docker compose up -d postgres
# Enable DATABASE_URL in .env.local:
# DATABASE_URL=postgresql://ledgerbrief:ledgerbrief_dev_password@localhost:5432/ledgerbrief
npm run dev
```

### Live LLM Providers (Optional)
Configure in `.env.local`:
```bash
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
# or
LLM_PROVIDER=gemini
GEMINI_API_KEY=AIza...
```
When no API key is configured, `AI: Deterministic Mode` drafts client summaries using strictly verified `FactRegistry` templates (`$0.00` token cost).

### Vercel Deployment
`next.config.ts` declares `@electric-sql/pglite`, `pg`, and `unpdf` under `serverExternalPackages` and traces `migrations/`, `data/ledgers/`, `evals/`, and `@electric-sql/pglite/dist/` via `outputFileTracingIncludes`. Configure `DATABASE_URL` (Supabase or Neon) for durable multi-instance persistence.

---

## Commands

```bash
npm run typecheck   # Strict TypeScript check
npm run lint        # ESLint
npm run test        # Vitest unit, provider retry/fallback, SQL view, and API tests
npm run eval        # 25-case automated regression & security suite
npm run build       # Production Next.js build
```

---

## Operational Notes
- Included Q4 2025 CAD workbooks under `data/ledgers/` are anchored to `2025-12-31` for local onboarding and regression checks.
- Receipt extraction uses deterministic text, JSON, and PDF text-layer parsing (`unpdf`); scanned image-only PDFs require external OCR.
- Without `DATABASE_URL`, serverless deployments run PGlite in memory per instance rather than sharing durable state across cold starts.
- Time-saved figures displayed in the header estimator are calculated strictly from screened row count, flagged exception count, and user-adjusted rate assumptions.
- No authentication layer is included in this repository; add SSO/RBAC (and row-level tenant isolation) before multi-firm production hosting.

## License
[MIT](LICENSE)
