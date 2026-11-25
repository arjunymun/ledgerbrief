import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { getCloseRunDetail } from "@/lib/db/repository";
import { resolveAiProvider } from "@/lib/ai/provider";
import { readWorkspaceFile } from "@/lib/ledgers";

export const dynamic = "force-dynamic";

function csvEscape(v: unknown): string {
  const s = String(v ?? "");
  return s.includes(",") || s.includes('"') || s.includes("\n")
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const type = searchParams.get("type") ?? "bi-json";

    if (type === "ledger-csv") {
      const dataset = searchParams.get("dataset") ?? "north_harbour_roasters";
      const file = (searchParams.get("file") ?? "bank") as
        | "bank"
        | "stripe"
        | "ap"
        | "ar"
        | "receipt";
      const ledger = readWorkspaceFile(dataset, file);
      if (!ledger) {
        return NextResponse.json({ error: "Ledger file not found" }, { status: 404 });
      }
      return new NextResponse(ledger.content, {
        headers: {
          "Content-Type": ledger.contentType,
          "Content-Disposition": `attachment; filename="${ledger.filename}"`,
        },
      });
    }

    const runId = searchParams.get("runId");
    if (!runId) {
      return NextResponse.json({ error: "runId is required" }, { status: 400 });
    }

    const db = await getDb();
    const detail = await getCloseRunDetail(db, runId, resolveAiProvider());
    if (!detail) {
      return NextResponse.json({ error: "Close run not found" }, { status: 404 });
    }

    const slug = detail.run.companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    if (type === "bi-json") {
      return new NextResponse(
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            company: detail.run.companyName,
            period: detail.run.periodLabel,
            asOfDate: detail.run.asOfDate,
            currency: detail.run.currency,
            dbEngine: detail.dbLabel,
            views: detail.views,
          },
          null,
          2
        ),
        {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="ledgerbrief-${slug}-bi-pack.json"`,
          },
        }
      );
    }

    if (type === "bi-csv") {
      const lines: string[] = [
        "section,key,metric_1,metric_2,metric_3,metric_4,metric_5",
      ];
      for (const p of detail.views.monthlyPnl) {
        lines.push(
          [
            "v_monthly_pnl",
            p.month,
            `revenue=${p.revenue}`,
            `cogs=${p.cogs}`,
            `opex=${p.opex}`,
            `net_income=${p.netIncome}`,
            `net_margin_pct=${p.netMarginPct}`,
          ]
            .map(csvEscape)
            .join(",")
        );
      }
      for (const c of detail.views.cashBuildBurn) {
        lines.push(
          [
            "v_cash_build_burn",
            c.month,
            `inflows=${c.inflows}`,
            `outflows=${c.outflows}`,
            `net_cash_flow=${c.netCashFlow}`,
            `ending_balance=${c.endingBalance}`,
            `rolling_net_cash=${c.rollingNetCash}`,
          ]
            .map(csvEscape)
            .join(",")
        );
      }
      for (const a of detail.views.arAging) {
        lines.push(
          [
            "v_ar_aging_summary",
            a.agingBucket,
            `invoice_count=${a.invoiceCount}`,
            `total_amount=${a.totalAmount}`,
            `is_high_risk=${a.isHighRisk}`,
            "",
            "",
          ]
            .map(csvEscape)
            .join(",")
        );
      }
      for (const e of detail.views.exceptionSummary) {
        lines.push(
          [
            "v_exception_summary",
            `${e.severity}:${e.category}`,
            `status=${e.status}`,
            `exception_count=${e.exceptionCount}`,
            `total_exposure=${e.totalDollarExposure}`,
            `open_exposure=${e.openExposure}`,
            "",
          ]
            .map(csvEscape)
            .join(",")
        );
      }

      return new NextResponse(lines.join("\n") + "\n", {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="ledgerbrief-${slug}-bi-pack.csv"`,
        },
      });
    }

    if (type === "close-json") {
      return new NextResponse(
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            run: detail.run,
            views: detail.views,
            reconciliationMatches: detail.matches,
            exceptions: detail.exceptions,
            clientBrief: detail.brief,
            auditEvents: detail.auditEvents,
          },
          null,
          2
        ),
        {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="ledgerbrief-${slug}-close-pack.json"`,
          },
        }
      );
    }

    // close-csv: exception register
    const excHeaders = [
      "exc_ref",
      "rule_code",
      "severity",
      "category",
      "status",
      "dollar_exposure_cad",
      "cited_row_ids",
      "title",
      "reviewer_note",
    ];
    const excLines = [
      excHeaders.join(","),
      ...detail.exceptions.map((e) =>
        [
          e.excRef,
          e.ruleCode,
          e.severity,
          e.category,
          e.status,
          e.dollarExposure.toFixed(2),
          e.citedRowIds.join("|"),
          e.title,
          e.reviewerNote ?? "",
        ]
          .map(csvEscape)
          .join(",")
      ),
    ];

    return new NextResponse(excLines.join("\n") + "\n", {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ledgerbrief-${slug}-exceptions.csv"`,
      },
    });
  } catch (err) {
    console.error("GET /api/export failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Export failed" },
      { status: 500 }
    );
  }
}
