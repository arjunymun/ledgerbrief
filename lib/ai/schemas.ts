import { z } from "zod";

export const ExecutiveSignalSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["watch", "risk", "opportunity", "client_action"]),
  title: z.string().min(3),
  summary: z.string().min(10),
  cited_row_ids: z.array(z.string().min(1)).min(1),
});

export const ActionChecklistItemSchema = z.object({
  id: z.string().min(1),
  priority: z.enum(["high", "medium", "low"]),
  owner: z.enum(["Client", "Bookkeeper", "Controller"]),
  item: z.string().min(5),
  due_window: z.string().min(2),
  cited_row_ids: z.array(z.string().min(1)).min(1),
});

export const ClientBriefDraftSchema = z.object({
  executive_signals: z.array(ExecutiveSignalSchema).min(1),
  email_subject: z.string().min(5),
  email_body: z.string().min(20),
  action_checklist: z.array(ActionChecklistItemSchema).min(1),
});

export type ClientBriefDraft = z.infer<typeof ClientBriefDraftSchema>;
