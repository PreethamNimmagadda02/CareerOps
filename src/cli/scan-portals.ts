#!/usr/bin/env node
/**
 * career-ops scan-portals — the SHARED, scheduled scan.
 *
 * Fetches every enabled portal once and upserts the results into the global
 * `Posting` corpus. Run this on a schedule (EventBridge / cron), NOT per user —
 * each user's `scan` then just matches this corpus against their preferences.
 *
 * Afterwards it queues a background `refresh` for each active user (see
 * enqueueBackgroundRefresh). A `--limit` test scan covers only some portals, so
 * it queues none; `--no-refresh` skips it too.
 *
 * Usage:
 *   npm run scan:portals -- [--fallback] [--concurrency N]
 *                           [--browser-concurrency N] [--limit N]
 *                           [--no-jd] [--jd-board-limit N] [--jd-limit N]
 *                           [--jd-concurrency N] [--facts-limit N] [--no-refresh]
 *
 * `--facts-limit` is the most postings whose job facts are read, one short AI call each
 * (default 2000; 0 reads none).
 */
import { parseArgs } from "node:util";

import { numberOr, SWITCH, TEXT } from "../lib/args.js";
import { enqueueBackgroundRefresh } from "../lib/background-refresh.js";
import { FACTS_PER_SCAN } from "../lib/facts-run.js";
import { runGlobalScan } from "../lib/global-scan.js";
import { closeDb } from "../lib/db.js";
import { log } from "../lib/logger.js";

async function main(): Promise<void> {
  // Not strict: a flag it doesn't know is skipped.
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: false,
    options: {
      fallback: SWITCH,
      concurrency: TEXT,
      "browser-concurrency": TEXT,
      limit: TEXT,
      "no-jd": SWITCH,
      "jd-concurrency": TEXT,
      "jd-board-limit": TEXT,
      "jd-limit": TEXT,
      "facts-limit": TEXT,
      "no-refresh": SWITCH,
    },
  });
  const stats = await runGlobalScan({
    concurrency: numberOr(values.concurrency, 12),
    browserConcurrency: numberOr(values["browser-concurrency"], 6),
    useFallback: values.fallback === true,
    limitPortals: values.limit === undefined ? undefined : numberOr(values.limit, 0),
    fetchJD: values["no-jd"] === undefined,
    jdConcurrency: numberOr(values["jd-concurrency"], 6),
    jdBoardLimit: numberOr(values["jd-board-limit"], 1000),
    jdLimit: numberOr(values["jd-limit"], 100),
    factsLimit: numberOr(values["facts-limit"], FACTS_PER_SCAN),
  });

  // Trust levels are current once the scan returns, so the refreshes see them.
  // A failure here must not fail a scan that worked: the next scan queues again.
  if (values.limit === undefined && values["no-refresh"] === undefined) {
    try {
      const { queued } = await enqueueBackgroundRefresh(new Date());
      log.info(`🔔 Queued a background refresh for ${queued} user(s).`);
    } catch (err) {
      log.warn(
        `⚠️  Couldn't queue background refreshes: ${(err as Error).message} — the next scan will try again.`,
      );
    }
  }

  log.info(
    `📊 portals=${stats.portals} fetched=${stats.fetched} upserted=${stats.upserted} ` +
      `retired=${stats.deactivated} failed=${stats.failed} ` +
      `jdCached=${stats.jdFetched} jdFailed=${stats.jdFailed} ` +
      `facts=${stats.factsRead} factsFailed=${stats.factsFailed} trust=${stats.trustAssessed} ` +
      `in ${stats.seconds}s`,
  );
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
