-- LedgerBrief SQL Analytics Views (PostgreSQL 16 & PGlite compatible)
-- Version: 002_analytics_views

-- 1. Monthly P&L Summary with MoM % deltas computed via window functions
CREATE OR REPLACE VIEW v_monthly_pnl AS
WITH all_months AS (
  SELECT run_id, TO_CHAR(created_date, 'YYYY-MM') AS month FROM stripe_payouts
  UNION
  SELECT run_id, TO_CHAR(issue_date, 'YYYY-MM') AS month FROM invoices_ar
  UNION
  SELECT run_id, TO_CHAR(bill_date, 'YYYY-MM') AS month FROM invoices_ap
),
stripe_monthly AS (
  SELECT
    run_id,
    TO_CHAR(created_date, 'YYYY-MM') AS month,
    COALESCE(SUM(CASE WHEN LOWER(status) <> 'failed' THEN gross_amount ELSE 0 END), 0)::NUMERIC(14,2) AS stripe_revenue,
    COALESCE(SUM(CASE WHEN LOWER(status) <> 'failed' THEN fee_amount ELSE 0 END), 0)::NUMERIC(14,2) AS stripe_fees
  FROM stripe_payouts
  GROUP BY run_id, TO_CHAR(created_date, 'YYYY-MM')
),
ar_monthly AS (
  SELECT
    run_id,
    TO_CHAR(issue_date, 'YYYY-MM') AS month,
    COALESCE(SUM(CASE WHEN LOWER(status) <> 'void' THEN amount ELSE 0 END), 0)::NUMERIC(14,2) AS ar_revenue
  FROM invoices_ar
  GROUP BY run_id, TO_CHAR(issue_date, 'YYYY-MM')
),
ap_monthly AS (
  SELECT
    run_id,
    TO_CHAR(bill_date, 'YYYY-MM') AS month,
    COALESCE(SUM(CASE WHEN LOWER(category) = 'cogs' THEN subtotal ELSE 0 END), 0)::NUMERIC(14,2) AS cogs,
    COALESCE(SUM(CASE WHEN LOWER(category) <> 'cogs' THEN subtotal ELSE 0 END), 0)::NUMERIC(14,2) AS ap_opex
  FROM invoices_ap
  GROUP BY run_id, TO_CHAR(bill_date, 'YYYY-MM')
),
combined AS (
  SELECT
    m.run_id,
    m.month,
    (COALESCE(s.stripe_revenue, 0) + COALESCE(ar.ar_revenue, 0))::NUMERIC(14,2) AS revenue,
    COALESCE(ap.cogs, 0)::NUMERIC(14,2) AS cogs,
    (COALESCE(ap.ap_opex, 0) + COALESCE(s.stripe_fees, 0))::NUMERIC(14,2) AS opex
  FROM all_months m
  LEFT JOIN stripe_monthly s ON s.run_id = m.run_id AND s.month = m.month
  LEFT JOIN ar_monthly ar ON ar.run_id = m.run_id AND ar.month = m.month
  LEFT JOIN ap_monthly ap ON ap.run_id = m.run_id AND ap.month = m.month
)
SELECT
  c.run_id,
  c.month,
  c.revenue,
  c.cogs,
  c.opex,
  (c.revenue - c.cogs)::NUMERIC(14,2) AS gross_profit,
  (c.revenue - c.cogs - c.opex)::NUMERIC(14,2) AS net_income,
  CASE
    WHEN c.revenue = 0 THEN 0::NUMERIC(8,2)
    ELSE ROUND(((c.revenue - c.cogs - c.opex) / c.revenue) * 100.0, 2)::NUMERIC(8,2)
  END AS net_margin_pct,
  CASE
    WHEN LAG(c.revenue) OVER (PARTITION BY c.run_id ORDER BY c.month) IS NULL
      OR LAG(c.revenue) OVER (PARTITION BY c.run_id ORDER BY c.month) = 0
    THEN NULL::NUMERIC(8,2)
    ELSE ROUND(
      ((c.revenue - LAG(c.revenue) OVER (PARTITION BY c.run_id ORDER BY c.month))
        / LAG(c.revenue) OVER (PARTITION BY c.run_id ORDER BY c.month)) * 100.0,
      2
    )::NUMERIC(8,2)
  END AS revenue_mom_pct,
  CASE
    WHEN LAG(c.opex) OVER (PARTITION BY c.run_id ORDER BY c.month) IS NULL
      OR LAG(c.opex) OVER (PARTITION BY c.run_id ORDER BY c.month) = 0
    THEN NULL::NUMERIC(8,2)
    ELSE ROUND(
      ((c.opex - LAG(c.opex) OVER (PARTITION BY c.run_id ORDER BY c.month))
        / LAG(c.opex) OVER (PARTITION BY c.run_id ORDER BY c.month)) * 100.0,
      2
    )::NUMERIC(8,2)
  END AS opex_mom_pct
FROM combined c;

-- 2. Monthly Cash Build / Burn with ending bank balance and rolling cumulative net flow
CREATE OR REPLACE VIEW v_cash_build_burn AS
WITH monthly_flows AS (
  SELECT
    run_id,
    TO_CHAR(tx_date, 'YYYY-MM') AS month,
    COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0)::NUMERIC(14,2) AS inflows,
    COALESCE(SUM(CASE WHEN amount < 0 THEN ABS(amount) ELSE 0 END), 0)::NUMERIC(14,2) AS outflows,
    COALESCE(SUM(amount), 0)::NUMERIC(14,2) AS net_cash_flow
  FROM bank_transactions
  GROUP BY run_id, TO_CHAR(tx_date, 'YYYY-MM')
),
ranked_balances AS (
  SELECT
    run_id,
    TO_CHAR(tx_date, 'YYYY-MM') AS month,
    balance,
    ROW_NUMBER() OVER (
      PARTITION BY run_id, TO_CHAR(tx_date, 'YYYY-MM')
      ORDER BY tx_date DESC, row_ref DESC
    ) AS rn
  FROM bank_transactions
)
SELECT
  mf.run_id,
  mf.month,
  mf.inflows,
  mf.outflows,
  mf.net_cash_flow,
  COALESCE(rb.balance, 0)::NUMERIC(14,2) AS ending_balance,
  SUM(mf.net_cash_flow) OVER (
    PARTITION BY mf.run_id
    ORDER BY mf.month
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
  )::NUMERIC(14,2) AS rolling_net_cash
FROM monthly_flows mf
LEFT JOIN ranked_balances rb
  ON rb.run_id = mf.run_id AND rb.month = mf.month AND rb.rn = 1;

-- 3. Accounts Receivable Aging Buckets anchored to close_runs.as_of_date
CREATE OR REPLACE VIEW v_ar_aging_summary AS
WITH unpaid AS (
  SELECT
    ar.run_id,
    ar.amount,
    GREATEST(0, (cr.as_of_date - ar.due_date))::INT AS days_overdue
  FROM invoices_ar ar
  INNER JOIN close_runs cr ON cr.id = ar.run_id
  WHERE LOWER(ar.status) NOT IN ('paid', 'void')
    AND ar.paid_date IS NULL
),
bucketed AS (
  SELECT
    run_id,
    amount,
    CASE
      WHEN days_overdue <= 30 THEN 'Current (0-30d)'
      WHEN days_overdue <= 45 THEN '31-45 days'
      WHEN days_overdue <= 60 THEN '46-60 days'
      ELSE '60+ days'
    END AS aging_bucket,
    CASE
      WHEN days_overdue <= 30 THEN 1
      WHEN days_overdue <= 45 THEN 2
      WHEN days_overdue <= 60 THEN 3
      ELSE 4
    END AS bucket_order
  FROM unpaid
)
SELECT
  run_id,
  aging_bucket,
  bucket_order,
  COUNT(*)::INT AS invoice_count,
  COALESCE(SUM(amount), 0)::NUMERIC(14,2) AS total_amount,
  (bucket_order >= 3) AS is_high_risk
FROM bucketed
GROUP BY run_id, aging_bucket, bucket_order;

-- 4. Exception Summary by severity, category, and HITL resolution status
CREATE OR REPLACE VIEW v_exception_summary AS
SELECT
  run_id,
  severity,
  category,
  status,
  COUNT(*)::INT AS exception_count,
  COALESCE(SUM(dollar_exposure), 0)::NUMERIC(14,2) AS total_dollar_exposure,
  COALESCE(SUM(CASE WHEN status <> 'dismissed' THEN dollar_exposure ELSE 0 END), 0)::NUMERIC(14,2) AS open_exposure
FROM exceptions
GROUP BY run_id, severity, category, status;
