import fs from "fs";
import path from "path";
import type { DbClient } from "./client";

export interface ParsedSqlView {
  name: string;
  title: string;
  description: string;
  ddl: string;
}

const VIEW_METADATA: Record<string, { title: string; description: string }> = {
  v_monthly_pnl: {
    title: "Monthly P&L & MoM Deltas",
    description:
      "Combines Stripe gross revenue, non-void AR wholesale invoices, AP COGS, AP OpEx, and Stripe fees with LAG() window functions for MoM revenue and OpEx % deltas.",
  },
  v_cash_build_burn: {
    title: "Cash Build / Burn & Rolling Balance",
    description:
      "Aggregates monthly bank inflows, outflows, net cash flow, month-ending bank balance via ROW_NUMBER(), and cumulative rolling cash via window SUM().",
  },
  v_ar_aging_summary: {
    title: "AR Aging Summary",
    description:
      "Buckets unpaid customer invoices relative to close_runs.as_of_date into Current (0-30d), 31-45 days, 46-60 days, and 60+ days with high-risk (>45d) flagging.",
  },
  v_exception_summary: {
    title: "Exception Exposure Summary",
    description:
      "Rolls up deterministic exceptions by severity, category, and HITL status, separating total dollar exposure from non-dismissed open exposure.",
  },
};

function readMigrationFile(filename: string): string {
  const filePath = path.join(/*turbopackIgnore: true*/ process.cwd(), "migrations", filename);
  return fs.readFileSync(/*turbopackIgnore: true*/ filePath, "utf8");
}

export async function runMigrations(db: DbClient): Promise<void> {
  const initSql = readMigrationFile("001_init.sql");
  const viewsSql = readMigrationFile("002_analytics_views.sql");

  // Ensure schema_migrations exists before querying
  await db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW());`
  );

  const appliedRows = await db.query<{ version: string }>(
    `SELECT version FROM schema_migrations`
  );
  const applied = new Set(appliedRows.map((r) => r.version));

  if (!applied.has("001_init")) {
    await db.exec(initSql);
    await db.query(
      `INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`,
      ["001_init"]
    );
  }

  // Views are idempotent (CREATE OR REPLACE VIEW), track version cleanly
  if (!applied.has("002_analytics_views")) {
    await db.exec(viewsSql);
    await db.query(
      `INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`,
      ["002_analytics_views"]
    );
  }
}

export function getAnalyticsViewsSql(): string {
  return readMigrationFile("002_analytics_views.sql");
}

export function getParsedAnalyticsViews(): ParsedSqlView[] {
  const raw = getAnalyticsViewsSql();
  const matches = [...raw.matchAll(/CREATE OR REPLACE VIEW\s+(\w+)\s+AS[\s\S]*?;/gi)];
  return matches.map((m) => {
    const name = m[1];
    const meta = VIEW_METADATA[name] ?? {
      title: name,
      description: "Live PostgreSQL analytics view.",
    };
    return {
      name,
      title: meta.title,
      description: meta.description,
      ddl: m[0].trim(),
    };
  });
}
