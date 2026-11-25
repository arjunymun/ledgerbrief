import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { getCloseRunDetail, listCloseRuns } from "@/lib/db/repository";
import { resolveAiProvider } from "@/lib/ai/provider";
import { runPreClosePipeline } from "@/lib/pipeline";
import { RunConfigSchema } from "@/lib/reconcile/schemas";
import { isValidIsoDate } from "@/lib/reconcile/dates";

export const dynamic = "force-dynamic";

const IntakeJsonSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  periodLabel: z.string().trim().min(2).max(80).default("Custom Close"),
  asOfDate: z
    .string()
    .trim()
    .refine((v) => isValidIsoDate(v), "Expected YYYY-MM-DD")
    .default(new Date().toISOString().slice(0, 10)),
  province: z.string().trim().min(2).max(10).default("NL"),
  bankCsv: z.string().default(""),
  stripeCsv: z.string().default(""),
  apCsv: z.string().default(""),
  arCsv: z.string().default(""),
  config: RunConfigSchema.partial().optional(),
});

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") ?? "";
    let payload: z.infer<typeof IntakeJsonSchema>;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const readField = async (name: string): Promise<string> => {
        const val = form.get(name);
        if (!val) return "";
        if (typeof val === "string") return val;
        return await val.text();
      };

      const parsed = IntakeJsonSchema.safeParse({
        companyName: String(form.get("companyName") ?? "Uploaded Company"),
        periodLabel: String(form.get("periodLabel") ?? "Uploaded Close"),
        asOfDate: String(form.get("asOfDate") || new Date().toISOString().slice(0, 10)),
        province: String(form.get("province") || "NL"),
        bankCsv: await readField("bankCsv"),
        stripeCsv: await readField("stripeCsv"),
        apCsv: await readField("apCsv"),
        arCsv: await readField("arCsv"),
      });
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid intake form data", issues: parsed.error.issues },
          { status: 400 }
        );
      }
      payload = parsed.data;
    } else {
      const body = await req.json();
      const parsed = IntakeJsonSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid intake JSON payload", issues: parsed.error.issues },
          { status: 400 }
        );
      }
      payload = parsed.data;
    }

    if (
      !payload.bankCsv.trim() &&
      !payload.stripeCsv.trim() &&
      !payload.apCsv.trim() &&
      !payload.arCsv.trim()
    ) {
      return NextResponse.json(
        { error: "Provide at least one CSV dataset (Bank, Stripe, AP, or AR)." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const result = await runPreClosePipeline(db, {
      companyName: payload.companyName,
      datasetKey: "custom_upload",
      periodLabel: payload.periodLabel,
      asOfDate: payload.asOfDate,
      province: payload.province,
      bankCsv: payload.bankCsv,
      stripeCsv: payload.stripeCsv,
      apCsv: payload.apCsv,
      arCsv: payload.arCsv,
      config: payload.config,
      actor: "upload-intake",
    });

    const detail = await getCloseRunDetail(db, result.runId, resolveAiProvider());
    const runs = await listCloseRuns(db);

    return NextResponse.json(
      {
        runId: result.runId,
        stats: result.stats,
        malformedCount: result.malformedCount,
        detail,
        runs,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/intake failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Intake pipeline failed" },
      { status: 500 }
    );
  }
}
