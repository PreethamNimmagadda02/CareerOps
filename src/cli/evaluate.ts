#!/usr/bin/env node
/**
 * career-ops evaluate — automatically evaluate shortlisted N/A jobs.
 *
 * Reads pending rows from Postgres, takes the best fits for the CV first,
 * fetches each JD that isn't stored via Playwright, asks an
 * OpenAI-compatible provider to rate the job, and saves the score to its Postgres row.
 *
 * The scoring itself lives in `evaluatePending` (src/lib/evaluate-run.ts),
 * which the background refresh shares; this CLI reads its flags, prints the
 * header, resolves the owner and passes the flags on.
 *
 * Usage:
 *   npm run evaluate -- [--limit N] [--job N] [--dry-run] [--recheck]
 *                       [--provider zen|nvidia] [--model NAME]
 *                       [--concurrency N]
 *
 *   --recheck  also re-evaluate jobs that already have a score (e.g. after the
 *              prompt or model changes). Overwrites their score and verdict,
 *              takes off their report, and never changes their status.
 *              --recheck also refreshes eligibility.
 */
import { parseArgs } from "node:util";

import "dotenv/config";

import { numberOr, SWITCH, TEXT } from "../lib/args.js";
import { evaluatePending, resolveEvaluateProvider, SCORES_AT_ONCE } from "../lib/evaluate-run.js";
import { closeDb } from "../lib/db.js";
import { queueReports } from "../lib/jobs.js";
import { log } from "../lib/logger.js";
import { resolveOwnerUserId } from "../lib/owner.js";

async function main(): Promise<void> {
  // Not strict: a flag it doesn't know is skipped.
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: false,
    options: {
      limit: TEXT,
      job: TEXT,
      "dry-run": SWITCH,
      recheck: SWITCH,
      provider: TEXT,
      model: TEXT,
      concurrency: TEXT,
    },
  });
  const dryRun = values["dry-run"] === true;
  const limit = numberOr(values.limit, 5);
  const onlyRow = values.job === undefined ? null : String(values.job);
  const providerArg = String(values.provider ?? (process.env.CAREER_OPS_PROVIDER || "nvidia"));
  const modelArg =
    values.model === undefined ? (process.env.CAREER_OPS_MODEL ?? null) : String(values.model);
  const concurrency = numberOr(values.concurrency, SCORES_AT_ONCE);
  const recheck = values.recheck === true;

  const { provider, model, missingKeyWarning } = resolveEvaluateProvider({
    provider: providerArg,
    model: modelArg,
  });

  if (missingKeyWarning && !dryRun) {
    for (const line of missingKeyWarning) log.warn(line);
  }

  log.info(`🤖 evaluate-agent`);
  log.info(`   provider    : ${providerArg}  (${provider.baseURL})`);
  log.info(`   model       : ${model}`);
  log.info(`   limit       : ${limit}  dry-run=${dryRun}  recheck=${recheck}`);
  log.info(`   concurrency : ${concurrency}\n`);

  const userId = await resolveOwnerUserId();

  const result = await evaluatePending(userId, {
    limit,
    onlyRow,
    dryRun,
    recheck,
    concurrency,
    provider: providerArg,
    model: modelArg,
  });
  if (result.status === "not_ready" || result.status === "row_not_found") process.exit(1);

  // The scores are in, so the run is over for the user. Their best jobs get a report next.
  if (!dryRun && onlyRow === null) {
    await queueReports(userId).catch((err: unknown) =>
      log.warn(`⚠️  Couldn't queue the reports: ${(err as Error).message}`),
    );
  }
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
