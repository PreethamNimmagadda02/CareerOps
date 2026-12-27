#!/usr/bin/env node
/**
 * career-ops evaluate — automatically evaluate shortlisted N/A jobs.
 *
 * Reads pending rows from Postgres, takes the best fits for the CV first,
 * fetches each JD that isn't stored via Playwright, runs a structured A–F evaluation through an OpenAI-compatible provider,
 * uploads the report to MinIO, and updates the Postgres row with a real score.
 *
 * The scoring itself lives in `evaluatePending` (src/lib/evaluate-run.ts),
 * which the background refresh shares; this CLI reads its flags, prints the
 * header, resolves the owner and passes the flags on.
 *
 * Usage:
 *   career-ops-evaluate [--limit N] [--job N] [--dry-run] [--recheck]
 *                       [--provider zen|nvidia|<custom>] [--model NAME]
 *                       [--concurrency N]
 *
 *   --recheck  also re-evaluate jobs that already have a score and report
 *              (e.g. after the prompt or model changes). Overwrites their
 *              score, verdict and report link; never changes their status.
 *              --recheck also refreshes eligibility.
 */
import "dotenv/config";

import { Args } from "../lib/args.js";
import { loadEnv } from "../lib/env.js";
import { evaluatePending, resolveEvaluateProvider } from "../lib/evaluate-run.js";
import { closeDb } from "../lib/db.js";
import { log } from "../lib/logger.js";
import { resolveOwnerUserId } from "../lib/owner.js";

async function main(): Promise<void> {
  const args = new Args();
  const dryRun = args.has("--dry-run");
  const limit = args.number("--limit", 5);
  const onlyRow = args.get("--job") ?? null;
  // Read before loadEnv(), as they always have been; the API key is read after it.
  const providerArg = args.string("--provider", process.env.CAREER_OPS_PROVIDER || "nvidia");
  const modelArg = args.get("--model") ?? process.env.CAREER_OPS_MODEL ?? null;
  const concurrency = args.number("--concurrency", 8);
  const recheck = args.has("--recheck");

  loadEnv();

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
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
