import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { updateExceptionStatus } from "@/lib/db/repository";

export const dynamic = "force-dynamic";

const ExceptionPatchSchema = z
  .object({
    action: z.enum(["approve", "dismiss"]),
    note: z.string().trim().max(500).optional().default(""),
  })
  .refine((d) => d.action === "approve" || d.note.length >= 2, {
    message: "A brief reason is required when dismissing an exception.",
    path: ["note"],
  });

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const parsed = ExceptionPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid request", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const db = await getDb();
    const result = await updateExceptionStatus(
      db,
      id,
      parsed.data.action,
      parsed.data.note || (parsed.data.action === "approve" ? "Approved by reviewer" : "")
    );
    if (!result) {
      return NextResponse.json({ error: "Exception not found" }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error("PATCH /api/exceptions/[id] failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update exception" },
      { status: 500 }
    );
  }
}
