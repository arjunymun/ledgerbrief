import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, toIsoTimestamp, toJson, toNum } from "@/lib/db/client";
import { recordAuditEvent } from "@/lib/db/audit";
import { loadFactRegistryForRun } from "@/lib/fact-registry-loader";
import { verifyBriefGrounding } from "@/lib/verifier";
import type { ActionChecklistItem, ExecutiveSignal } from "@/lib/types";

export const dynamic = "force-dynamic";

const BriefPatchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("edit"),
    emailSubject: z.string().trim().min(5).max(200),
    emailBody: z.string().trim().min(20).max(8000),
    checklist: z
      .array(
        z.object({
          id: z.string().min(1),
          priority: z.enum(["high", "medium", "low"]),
          owner: z.enum(["Client", "Bookkeeper", "Controller"]),
          item: z.string().min(5),
          due_window: z.string().min(2),
          cited_row_ids: z.array(z.string().min(1)).min(1),
          done: z.boolean().optional(),
        })
      )
      .optional(),
    reviewerNote: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal("approve"),
    reviewerNote: z.string().trim().max(500).optional().default("Approved for client delivery"),
  }),
  z.object({
    action: z.literal("toggle_checklist"),
    itemId: z.string().min(1),
    done: z.boolean(),
  }),
]);

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const parsed = BriefPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid brief update", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const db = await getDb();
    const existingRows = await db.query<Record<string, unknown>>(
      `SELECT * FROM client_briefs WHERE id = $1`,
      [id]
    );
    if (existingRows.length === 0) {
      return NextResponse.json({ error: "Client brief not found" }, { status: 404 });
    }
    const existing = existingRows[0];
    const runId = String(existing.run_id);

    if (parsed.data.action === "edit") {
      const signals = toJson<ExecutiveSignal[]>(existing.signals_json, []);
      const checklist =
        parsed.data.checklist ?? toJson<ActionChecklistItem[]>(existing.checklist_json, []);

      // Re-run numeric grounding verifier live on edited content!
      const registry = await loadFactRegistryForRun(db, runId);
      const verification = registry
        ? verifyBriefGrounding(
            {
              executive_signals: signals,
              email_subject: parsed.data.emailSubject,
              email_body: parsed.data.emailBody,
              action_checklist: checklist,
            },
            registry
          )
        : toJson(existing.verification_json, {});

      await db.query(
        `UPDATE client_briefs
         SET email_subject = $1,
             email_body = $2,
             checklist_json = $3::jsonb,
             verification_json = $4::jsonb,
             edited_by_human = TRUE,
             reviewer_note = COALESCE($5, reviewer_note)
         WHERE id = $6`,
        [
          parsed.data.emailSubject,
          parsed.data.emailBody,
          JSON.stringify(checklist),
          JSON.stringify(verification),
          parsed.data.reviewerNote ?? null,
          id,
        ]
      );

      await recordAuditEvent(db, {
        runId,
        action: "BRIEF_EDITED",
        entityType: "client_brief",
        entityId: id,
        actor: "reviewer",
        payload: {
          emailSubject: parsed.data.emailSubject,
          checklistCount: checklist.length,
          verificationPassed:
            typeof verification === "object" && verification !== null && "passed" in verification
              ? Boolean((verification as { passed: boolean }).passed)
              : false,
        },
      });
    } else if (parsed.data.action === "approve") {
      const now = new Date().toISOString();
      await db.query(
        `UPDATE client_briefs SET status = 'approved', reviewer_note = $1, approved_at = $2 WHERE id = $3`,
        [parsed.data.reviewerNote, now, id]
      );
      await db.query(
        `UPDATE close_runs SET status = 'approved', updated_at = NOW() WHERE id = $1`,
        [runId]
      );
      await recordAuditEvent(db, {
        runId,
        action: "BRIEF_APPROVED",
        entityType: "client_brief",
        entityId: id,
        actor: "reviewer",
        payload: {
          reviewerNote: parsed.data.reviewerNote,
          approvedAt: now,
        },
      });
    } else {
      const { itemId, done } = parsed.data;
      const existingChecklist = toJson<ActionChecklistItem[]>(existing.checklist_json, []);
      const updatedChecklist = existingChecklist.map((item) =>
        item.id === itemId ? { ...item, done } : item
      );
      await db.query(
        `UPDATE client_briefs SET checklist_json = $1::jsonb WHERE id = $2`,
        [JSON.stringify(updatedChecklist), id]
      );
      await recordAuditEvent(db, {
        runId,
        action: "CHECKLIST_ITEM_UPDATED",
        entityType: "client_brief",
        entityId: id,
        actor: "reviewer",
        payload: { itemId, done },
      });
    }

    const updated = (
      await db.query<Record<string, unknown>>(`SELECT * FROM client_briefs WHERE id = $1`, [id])
    )[0];

    return NextResponse.json({
      brief: {
        id: String(updated.id),
        runId: String(updated.run_id),
        version: toNum(updated.version, 1),
        aiProvider: String(updated.ai_provider),
        signals: toJson(updated.signals_json, []),
        emailSubject: String(updated.email_subject),
        emailBody: String(updated.email_body),
        checklist: toJson(updated.checklist_json, []),
        verification: toJson(updated.verification_json, {}),
        status: String(updated.status),
        editedByHuman: Boolean(updated.edited_by_human),
        reviewerNote: updated.reviewer_note ? String(updated.reviewer_note) : null,
        approvedAt: updated.approved_at ? toIsoTimestamp(updated.approved_at) : null,
        dispatchedAt: updated.dispatched_at ? toIsoTimestamp(updated.dispatched_at) : null,
        createdAt: toIsoTimestamp(updated.created_at),
      },
    });
  } catch (err) {
    console.error("PATCH /api/briefs/[id] failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update brief" },
      { status: 500 }
    );
  }
}
