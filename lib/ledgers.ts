import fs from "fs";
import path from "path";

export interface ClientWorkspaceMeta {
  key: "north_harbour_roasters" | "harbourside_court_club" | "atlantic_marine_supply";
  dirName: string;
  companyName: string;
  shortName: string;
  location: string;
  province: string;
  periodLabel: string;
  asOfDate: string;
  description: string;
  receiptFile: string;
}

export const CLIENT_WORKSPACES: ClientWorkspaceMeta[] = [
  {
    key: "north_harbour_roasters",
    dirName: "north-harbour-roasters",
    companyName: "North Harbour Roasters Inc.",
    shortName: "North Harbour Roasters",
    location: "St. John's, NL",
    province: "NL",
    periodLabel: "Q4 2025 Close (Oct–Dec)",
    asOfDate: "2025-12-31",
    description:
      "Specialty coffee roastery and wholesale supplier in St. John's with 3 months of bank activity, 20 Stripe payouts (2–3bd lag, 2.9%+$0.30 fees), NL 15% HST discrepancies, duplicate bills, unreceipted expenses, overdue AR, and prompt-injection checks.",
    receiptFile: "receipt_quidi_vidi_20251217.txt",
  },
  {
    key: "harbourside_court_club",
    dirName: "harbourside-court-club",
    companyName: "Harbourside Court Club",
    shortName: "Harbourside Court Club",
    location: "St. John's, NL",
    province: "NL",
    periodLabel: "Q4 2025 Close (Oct–Dec)",
    asOfDate: "2025-12-31",
    description:
      "4-court booking and membership venue in St. John's with Stripe settlements, wallet credit refunds, maintenance variance spike, near-duplicate billing, HST discrepancy, missing receipt, and overdue league AR.",
    receiptFile: "receipt_cabot_janitorial_20251218.txt",
  },
  {
    key: "atlantic_marine_supply",
    dirName: "atlantic-marine-supply",
    companyName: "Atlantic Marine & Industrial Supply Ltd.",
    shortName: "Atlantic Marine Supply",
    location: "St. John's, NL · Multi-Province",
    province: "NL",
    periodLabel: "Q4 2025 Close (Oct–Dec)",
    asOfDate: "2025-12-31",
    description:
      "Multi-province marine supply distributor covering NL 15% HST, NS 14% HST (effective April 2025), ON 13% HST, GST 5%, and exempt commercial coverage with freight spikes, near-duplicate billing, unmatched payout, and overdue charter AR.",
    receiptFile: "receipt_harbour_crane_20251218.txt",
  },
];

function resolveLedgerDir(dirName: string): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "ledgers", dirName);
}

export function getWorkspaceMeta(key: string): ClientWorkspaceMeta | undefined {
  return CLIENT_WORKSPACES.find((d) => d.key === key);
}

export function loadWorkspaceLedgerCsvs(key: ClientWorkspaceMeta["key"]): {
  meta: ClientWorkspaceMeta;
  bankCsv: string;
  stripeCsv: string;
  apCsv: string;
  arCsv: string;
  receiptText: string;
} {
  const meta = getWorkspaceMeta(key);
  if (!meta) throw new Error(`Unknown workspace key: ${key}`);
  const dir = resolveLedgerDir(meta.dirName);
  return {
    meta,
    bankCsv: fs.readFileSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, "bank_transactions.csv"), "utf8"),
    stripeCsv: fs.readFileSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, "stripe_payouts.csv"), "utf8"),
    apCsv: fs.readFileSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, "invoices_ap.csv"), "utf8"),
    arCsv: fs.readFileSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, "invoices_ar.csv"), "utf8"),
    receiptText: fs.readFileSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, meta.receiptFile), "utf8"),
  };
}

export function readWorkspaceFile(
  workspaceKey: string,
  file: "bank" | "stripe" | "ap" | "ar" | "receipt"
): { filename: string; contentType: string; content: string } | null {
  const meta = getWorkspaceMeta(workspaceKey);
  if (!meta) return null;
  const dir = resolveLedgerDir(meta.dirName);
  const mapping: Record<typeof file, { rel: string; filename: string; contentType: string }> = {
    bank: {
      rel: "bank_transactions.csv",
      filename: `${meta.dirName}-bank_transactions.csv`,
      contentType: "text/csv; charset=utf-8",
    },
    stripe: {
      rel: "stripe_payouts.csv",
      filename: `${meta.dirName}-stripe_payouts.csv`,
      contentType: "text/csv; charset=utf-8",
    },
    ap: {
      rel: "invoices_ap.csv",
      filename: `${meta.dirName}-invoices_ap.csv`,
      contentType: "text/csv; charset=utf-8",
    },
    ar: {
      rel: "invoices_ar.csv",
      filename: `${meta.dirName}-invoices_ar.csv`,
      contentType: "text/csv; charset=utf-8",
    },
    receipt: {
      rel: meta.receiptFile,
      filename: meta.receiptFile,
      contentType: "text/plain; charset=utf-8",
    },
  };
  const info = mapping[file];
  return {
    filename: info.filename,
    contentType: info.contentType,
    content: fs.readFileSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, info.rel), "utf8"),
  };
}
