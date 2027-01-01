#!/usr/bin/env node
/**
 * career-ops facts — read the job facts of open postings that have a description and no facts
 * yet, one short AI call each. The shared scan does this for a capped number every run
 * (`--facts-limit`); this works through a backlog, such as the postings that had their
 * description before job facts existed. Run it again to go on: a posting it couldn't read is left
 * for a day.
 *
 * Usage: npm run facts -- [--limit N]     (N postings at most; default 5000)
 */
import "dotenv/config";

import { numberOr, strictArgs, TEXT } from "../lib/args.js";
import { closeDb } from "../lib/db.js";
import { resolveEvaluateProvider } from "../lib/evaluate-run.js";
import { readFactsFor } from "../lib/facts-run.js";
import { log } from "../lib/logger.js";
import { countPostingsNeedingFacts, getPostingsNeedingFacts } from "../lib/postings.js";

const DEFAULT_LIMIT = 5000;
/** Postings taken from the queue at a time, so a run that is stopped has stored what it read. */
const LOT = 500;

async function main(): Promise<void> {
  const { values } = strictArgs(process.argv.slice(2), { limit: TEXT });
  const limit = Math.max(0, Math.floor(numberOr(values.limit, DEFAULT_LIMIT)));

  const ai = resolveEvaluateProvider();
  for (const line of ai.missingKeyWarning ?? []) log.warn(line);
  log.info(`🧾 Reading job facts with ${ai.providerLabel}: ${limit} posting(s) at most.`);

  // Every lot leaves out what was tried since the run began, so a failure isn't asked again.
  const startedAt = new Date();
  let read = 0;
  let failed = 0;
  let stopped = false;
  for (let left = limit; left > 0 && !stopped; ) {
    const lot = await getPostingsNeedingFacts(Math.min(LOT, left), startedAt);
    if (lot.length === 0) break;
    const run = await readFactsFor(lot);
    read += run.read;
    failed += run.failed;
    stopped = run.stopped;
    left -= lot.length;
    log.info(`   ${read} read, ${failed} failed so far`);
  }

  if (stopped) log.warn("⚠️  The AI service stopped answering. Run this again later to go on.");
  log.info(`📊 ${read} read, ${failed} failed, ${await countPostingsNeedingFacts()} left`);
  if (read === 0 && (failed > 0 || stopped)) process.exitCode = 1;
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
