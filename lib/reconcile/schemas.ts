import { z } from "zod";
import { isValidIsoDate } from "./dates";

const isoDateField = z
  .string()
  .trim()
  .refine((v) => isValidIsoDate(v), { message: "Expected YYYY-MM-DD date" });

const numericField = z.preprocess((val) => {
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const cleaned = val.replace(/[$,\s]/g, "").trim();
    if (cleaned === "") return NaN;
    return Number(cleaned);
  }
  return NaN;
}, z.number().finite());

const booleanField = z.preprocess((val) => {
  if (typeof val === "boolean") return val;
  const s = String(val ?? "").trim().toLowerCase();
  if (["true", "1", "yes", "y"].includes(s)) return true;
  if (["false", "0", "no", "n", ""].includes(s)) return false;
  return val;
}, z.boolean());

export const BankRowSchema = z.object({
  date: isoDateField,
  description: z.string().trim().min(1, "description is required"),
  amount: numericField,
  balance: numericField,
  memo: z.string().trim().optional().default(""),
  category: z.string().trim().optional().default("Uncategorized"),
});

export const StripeRowSchema = z.object({
  payout_id: z.string().trim().min(1, "payout_id is required"),
  created_date: isoDateField,
  arrival_date: isoDateField,
  gross_amount: numericField,
  fee_amount: numericField.refine((n) => n >= 0, "fee_amount must be non-negative"),
  net_amount: numericField,
  status: z.string().trim().min(1).default("paid"),
});

export const ApRowSchema = z.object({
  bill_id: z.string().trim().min(1, "bill_id is required"),
  vendor: z.string().trim().min(1, "vendor is required"),
  bill_date: isoDateField,
  due_date: isoDateField,
  subtotal: numericField.refine((n) => n >= 0, "subtotal must be non-negative"),
  tax_amount: numericField.refine((n) => n >= 0, "tax_amount must be non-negative"),
  total: numericField.refine((n) => n >= 0, "total must be non-negative"),
  tax_code: z.string().trim().min(1, "tax_code is required"),
  category: z.string().trim().min(1, "category is required"),
  receipt_attached: booleanField,
  memo: z.string().trim().optional().default(""),
});

export const ArRowSchema = z.object({
  invoice_id: z.string().trim().min(1, "invoice_id is required"),
  customer: z.string().trim().min(1, "customer is required"),
  issue_date: isoDateField,
  due_date: isoDateField,
  amount: numericField.refine((n) => n >= 0, "amount must be non-negative"),
  status: z.string().trim().min(1, "status is required"),
  paid_date: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => v === "" || isValidIsoDate(v), {
      message: "paid_date must be empty or YYYY-MM-DD",
    }),
});

export const ReceiptSchema = z.object({
  vendor: z.string().trim().min(1),
  date: isoDateField,
  subtotal: z.number().finite().nonnegative(),
  tax_amount: z.number().finite().nonnegative(),
  total: z.number().finite().nonnegative(),
  tax_code: z.string().trim().optional().default("UNKNOWN"),
  receipt_number: z.string().trim().optional().default(""),
  currency: z.string().trim().optional().default("CAD"),
  raw_excerpt: z.string().optional().default(""),
  injection_detected: z.boolean().optional().default(false),
});

export const RunConfigSchema = z.object({
  minLagBusinessDays: z.number().int().min(0).max(10).default(0),
  maxLagBusinessDays: z.number().int().min(1).max(15).default(4),
  missingReceiptThreshold: z.number().min(0).max(10000).default(150),
  momVarianceThresholdPct: z.number().min(1).max(200).default(20),
  nearDuplicateWindowDays: z.number().int().min(1).max(30).default(3),
  unexplainedBankThreshold: z.number().min(0).max(50000).default(250),
});

export type BankCsvRow = z.infer<typeof BankRowSchema>;
export type StripeCsvRow = z.infer<typeof StripeRowSchema>;
export type ApCsvRow = z.infer<typeof ApRowSchema>;
export type ArCsvRow = z.infer<typeof ArRowSchema>;
export type ValidatedReceipt = z.infer<typeof ReceiptSchema>;
