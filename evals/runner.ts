import { getDb } from "@/lib/db/client";
import { runEvalSuite } from "./lib";

async function main() {
  console.log("==============================================================");
  console.log("LedgerBrief — 25-Case Automated Eval & Security Regression");
  console.log("==============================================================\n");

  const db = await getDb();
  const report = await runEvalSuite(db);

  for (const r of report.results) {
    const icon = r.passed ? "PASS" : "FAIL";
    console.log(
      `[${icon}] ${r.id} (${r.category.padEnd(21)}) ${r.latencyMs.toFixed(1).padStart(6)}ms  ${r.name}`
    );
    if (!r.passed) {
      console.log(`       ↳ ${r.notes}`);
    }
  }

  console.log("\n--------------------------------------------------------------");
  console.log(`Suite Version:           ${report.suiteVersion}`);
  console.log(`DB Mode:                 ${db.label}`);
  console.log(`AI Provider:             ${report.aiProvider}`);
  console.log(`Cases Passed:            ${report.passedCases} / ${report.totalCases}`);
  console.log(`Anomaly Precision:       ${(report.precisionScore * 100).toFixed(1)}%`);
  console.log(`Anomaly Recall:          ${(report.recallScore * 100).toFixed(1)}%`);
  console.log(`Anomaly F1:              ${(report.f1Score * 100).toFixed(1)}%`);
  console.log(`Numeric Grounding Rate:  ${(report.groundingPassRate * 100).toFixed(1)}%`);
  console.log(`Injection Block Rate:    ${(report.injectionBlockRate * 100).toFixed(1)}%`);
  console.log(`Median Latency:          ${report.medianLatencyMs.toFixed(1)} ms`);
  console.log(`Estimated Cost / Run:    $${report.estimatedCostUsd.toFixed(4)} USD`);
  console.log(`Persisted Eval Run ID:   ${report.id}`);
  console.log("--------------------------------------------------------------\n");

  await db.close();

  if (
    report.passedCases < report.totalCases ||
    report.groundingPassRate < 1 ||
    report.injectionBlockRate < 1
  ) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Eval runner fatal error:", err);
  process.exit(1);
});
