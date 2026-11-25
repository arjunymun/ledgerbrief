import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, toIsoDate, toNum } from "@/lib/db/client";
import { recordAuditEvent } from "@/lib/db/audit";
import {
  extractTextFromReceiptFile,
  matchReceiptToApRows,
  matchReceiptToBankRows,
  parseReceiptContent,
} from "@/lib/reconcile/receipt-extractor";

export const dynamic = "force-dynamic";

const ReceiptJsonBodySchema = z.object({
  runId: z.string().min(1),
  filename: z.string().optional().default("pasted_receipt.txt"),
  text: z.string().min(5),
});

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") ?? "";
    let runId = "";
    let filename = "receipt.txt";
    let rawText = "";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      runId = String(form.get("runId") ?? "").trim();
      const file = form.get("file");
      const textOverride = form.get("text");

      if (file && typeof file !== "string") {
        filename = file.name || "uploaded_receipt";
        const buf = new Uint8Array(await file.arrayBuffer());
        rawText = await extractTextFromReceiptFile(filename, buf);
      } else if (typeof textOverride === "string") {
        filename = String(form.get("filename") ?? "pasted_receipt.txt");
        rawText = textOverride;
      }
    } else {
      const body = await req.json();
      const parsed = ReceiptJsonBodySchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid receipt payload", issues: parsed.error.issues },
          { status: 400 }
        );
      }
      runId = parsed.data.runId;
      filename = parsed.data.filename;
      rawText = parsed.data.text;
    }

    if (!runId || !rawText.trim()) {
      return NextResponse.json(
        { error: "runId and receipt file or text are required" },
        { status: 400 }
      );
    }

    const db = await getDb();
    const runRows = await db.query<Record<string, unknown>>(
      `SELECT as_of_date FROM close_runs WHERE id = $1`,
      [runId]
    );
    if (runRows.length === 0) {
      return NextResponse.json({ error: "Close run not found" }, { status: 404 });
    }
    const asOfDate = toIsoDate(runRows[0].as_of_date);

    const extracted = parseReceiptContent(rawText, asOfDate);

    const [apRows, bankRows] = await Promise.all([
      db.query<Record<string, unknown>>(
        `SELECT id, row_ref, bill_id, sanitized_vendor, bill_date, total, receipt_attached
         FROM invoices_ap WHERE run_id = $1`,
        [runId]
      ),
      db.query<Record<string, unknown>>(
        `SELECT id, row_ref, sanitized_description, tx_date, amount
         FROM bank_transactions WHERE run_id = $1`,
        [runId]
      ),
    ]);

    const matchedAp = matchReceiptToApRows(
      extracted,
      apRows.map((a) => ({
        id: String(a.id),
        rowRef: String(a.row_ref),
        billId: String(a.bill_id),
        vendor: String(a.sanitized_vendor),
        billDate: toIsoDate(a.bill_date),
        total: toNum(a.total),
        receiptAttached: Boolean(a.receipt_attached),
      }))
    );

    const matchedBank = matchReceiptToBankRows(
      extracted,
      bankRows.map((b) => ({
        id: String(b.id),
        rowRef: String(b.row_ref),
        description: String(b.sanitized_description),
        txDate: toIsoDate(b.tx_date),
        amount: toNum(b.amount),
      }))
    );

    let resolvedExceptionRef: string | null = null;

    if (matchedAp) {
      await db.query(
        `UPDATE invoices_ap SET receipt_attached = TRUE, matched_receipt_json = $1::jsonb WHERE id = $2`,
        [JSON.stringify({ filename, ...extracted }), matchedAp.id]
      );

      // Mark corresponding MISSING_RECEIPT exception approved/resolved automatically
      const excRows = await db.query<Record<string, unknown>>(
        `SELECT id, exc_ref, cited_row_ids FROM exceptions
         WHERE run_id = $1 AND rule_code = 'MISSING_RECEIPT' AND status = 'pending_review'`,
        [runId]
      );
      for (const ex of excRows) {
        const cited = Array.isArray(ex.cited_row_ids)
          ? (ex.cited_row_ids as string[])
          : JSON.parse(String(ex.cited_row_ids ?? "[]")) as string[];
        if (cited.includes(matchedAp.rowRef)) {
          await db.query(
            `UPDATE exceptions
             SET status = 'approved',
                 reviewer_note = $1,
                 reviewed_at = NOW()
             WHERE id = $2`,
            [`Receipt ${filename} uploaded & auto-matched to ${matchedAp.rowRef}.`, String(ex.id)]
          );
          resolvedExceptionRef = String(ex.exc_ref);
        }
      }
    }

    if (matchedBank) {
      await db.query(
        `UPDATE bank_transactions SET receipt_matched_id = $1 WHERE id = $2`,
        [filename, matchedBank.id]
      );
    }

    await recordAuditEvent(db, {
      runId,
      action: matchedAp || matchedBank ? "RECEIPT_MATCHED" : "RECEIPT_EXTRACTED_UNMATCHED",
      entityType: "receipt",
      entityId: extracted.receipt_number || filename,
      actor: "receipt-extractor",
      payload: {
        filename,
        extracted,
        matchedApRow: matchedAp?.rowRef ?? null,
        matchedBankRow: matchedBank?.rowRef ?? null,
        resolvedExceptionRef,
      },
    });

    return NextResponse.json({
      extracted,
      matchedApRow: matchedAp,
      matchedBankRow: matchedBank,
      resolvedExceptionRef,
    });
  } catch (err) {
    console.error("POST /api/intake/receipt failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to extract receipt" },
      { status: 400 }
    );
  }
}
