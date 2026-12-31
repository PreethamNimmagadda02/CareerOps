#!/usr/bin/env node
/**
 * career-ops report — write the report of one scored job.
 *
 * The worker runs this for a queued `report` job, with CAREER_OPS_TARGET set to
 * the application's id: the user opened a report that isn't written yet. The
 * work lives in `writeReportFor` (src/lib/report-run.ts).
 *
 * Usage: npm run report -- --application <id>   (or CAREER_OPS_TARGET=<id>)
 */
import "dotenv/config";

import { closeDb } from "../lib/db.js";
import { resolveEvaluateProvider } from "../lib/evaluate-run.js";
import { log } from "../lib/logger.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { readTarget } from "../lib/pipeline-commands.js";
import { writeReportFor } from "../lib/report-run.js";

async function main(): Promise<void> {
  const applicationId = readTarget(process.argv.slice(2), process.env);
  if (!applicationId) {
    log.error("❌ Needs an application id: --application <id> or CAREER_OPS_TARGET");
    process.exitCode = 1;
    return;
  }
  for (const line of resolveEvaluateProvider().missingKeyWarning ?? []) log.warn(line);

  const outcome = await writeReportFor(await resolveOwnerUserId(), applicationId);
  if (outcome !== "written" && outcome !== "already") process.exitCode = 1;
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
