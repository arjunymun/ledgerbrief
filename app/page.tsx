import { getDb } from "@/lib/db/client";
import { ensureInitialSeed } from "@/lib/db/seed";
import { getCloseRunDetail, listCloseRuns, listEvalRuns } from "@/lib/db/repository";
import { resolveAiProvider } from "@/lib/ai/provider";
import { CLIENT_WORKSPACES } from "@/lib/ledgers";
import { LedgerBriefApp, type TabId } from "@/components/LedgerBriefApp";

export const dynamic = "force-dynamic";

const VALID_TABS = new Set<TabId>(["overview", "reconcile", "brief", "intake", "evals"]);

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; run?: string }>;
}) {
  const params = await searchParams;
  const db = await getDb();
  const seededId = await ensureInitialSeed(db);
  const runs = await listCloseRuns(db);
  const aiProvider = resolveAiProvider();

  const requestedRun = params.run && runs.some((r) => r.id === params.run) ? params.run : null;
  const targetId = requestedRun ?? runs[0]?.id ?? seededId;
  const initialTab: TabId =
    params.tab && VALID_TABS.has(params.tab as TabId) ? (params.tab as TabId) : "overview";

  const [initialDetail, initialEvalRuns] = await Promise.all([
    getCloseRunDetail(db, targetId, aiProvider),
    listEvalRuns(db),
  ]);

  if (!initialDetail) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-24 text-center">
        <h1 className="text-xl font-semibold text-slate-900">LedgerBrief failed to initialize</h1>
        <p className="mt-2 text-sm text-slate-600">
          No active close run could be loaded from the database. Check server logs for details.
        </p>
      </main>
    );
  }

  return (
    <LedgerBriefApp
      initialRuns={runs}
      initialDetail={initialDetail}
      initialEvalRuns={initialEvalRuns}
      datasets={CLIENT_WORKSPACES}
      initialTab={initialTab}
    />
  );
}
