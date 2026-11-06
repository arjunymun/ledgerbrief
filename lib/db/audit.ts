import crypto from "crypto";
import type { DbClient } from "./client";
import { createId } from "@/lib/types";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function sha256Payload(payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalize(payload));
  return crypto.createHash("sha256").update(canonicalJson).digest("hex");
}

export interface AuditEventInput {
  runId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  actor?: string;
  payload: Record<string, unknown>;
}

/**
 * Append-only audit writer. Never updates or deletes audit_events rows.
 */
export async function recordAuditEvent(
  db: DbClient,
  input: AuditEventInput
): Promise<{ id: string; sha256: string }> {
  const id = createId("aud");
  const sha256 = sha256Payload({
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    actor: input.actor ?? "system",
    payload: input.payload,
  });

  await db.query(
    `INSERT INTO audit_events (id, run_id, action, entity_type, entity_id, actor, payload_json, payload_sha256)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      id,
      input.runId,
      input.action,
      input.entityType,
      input.entityId,
      input.actor ?? "system",
      JSON.stringify(input.payload),
      sha256,
    ]
  );

  return { id, sha256 };
}
