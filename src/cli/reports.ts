#!/usr/bin/env node
/**
 * career-ops reports — write the reports of the user's best scored jobs that
 * have none yet. A scoring run queues it when it ends. The work lives in
 * `writeBestReports` (src/lib/report-run.ts); a job it doesn't get to has its
 * report written when it is opened (`report`).
 *
 * Usage: npm run reports
 */
import "dotenv/config";

import { closeDb } from "../lib/db.js";
import { resolveEvaluateProvider } from "../lib/evaluate-run.js";
import { log } from "../lib/logger.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { writeBestReports } from "../lib/report-run.js";

/** More than anyone reads in one sitting. The rest are written when they are opened. */
const MOST_REPORTS = 50;

async function main(): Promise<void> {
  for (const line of resolveEvaluateProvider().missingKeyWarning ?? []) log.warn(line);
  const { written, failed } = await writeBestReports(await resolveOwnerUserId(), {
    limit: MOST_REPORTS,
  });
  log.info(`📊 ${written} report(s) written, ${failed} failed`);
  if (written === 0 && failed > 0) process.exitCode = 1;
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
