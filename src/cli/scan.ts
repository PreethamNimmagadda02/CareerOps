#!/usr/bin/env node
/**
 * career-ops scan — match the shared job-posting corpus against ONE user's
 * preferences and refresh their tracked shortlist.
 *
 * This no longer scrapes job boards. The heavy portal fetching is done once,
 * system-wide, by the scheduled shared scan (`scan:portals`), which
 * fills the global `Posting` corpus. Here we just:
 *   1. read the active corpus,
 *   2. run the user's title / engineering / location matchers over it,
 *   3. upsert the high-signal shortlist into their Applications, and
 *   4. prune tracked rows whose postings are no longer active.
 * The result is a per-user operation that runs in milliseconds with zero
 * outbound scraping — instead of every user re-fetching all ~685 boards.
 *
 * The matching itself lives in `matchNewPostingsForUser` (src/lib/user-match.ts),
 * which the background refresh shares; this CLI resolves the owner, passes its
 * flags and prints the result.
 *
 * Usage: npm run scan -- [--compact] [--fallback] [--browser-concurrency N]   (others are ignored)
 */
import { parseArgs } from "node:util";

import { numberOr, SWITCH, TEXT } from "../lib/args.js";
import { log } from "../lib/logger.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { matchNewPostingsForUser } from "../lib/user-match.js";
import { closeDb } from "../lib/db.js";
import type { Job, RelevantJob } from "../types.js";

async function main(): Promise<void> {
  // Not strict: a flag it doesn't know is skipped.
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: false,
    options: {
      compact: SWITCH,
      fallback: SWITCH,
      "browser-concurrency": TEXT,
    },
  });

  const userId = await resolveOwnerUserId();

  // `--fallback` browser-checks the shortlist before it is added: some ATS
  // platforms leave a closed job in their feed, which only the page shows.
  const result = await matchNewPostingsForUser(userId, {
    browserValidate: values.fallback === true,
    browserConcurrency: numberOr(values["browser-concurrency"], 3),
  });
  if (result.status === "not_ready") process.exit(1);

  if (values.compact) printCompact(result.shortlist);
}

function printCompact(shortlist: RelevantJob[]): void {
  const byCompany = new Map<string, Job[]>();
  for (const job of shortlist) {
    const list = byCompany.get(job.company) ?? [];
    list.push(job);
    byCompany.set(job.company, list);
  }
  log.info(`Corpus match ${new Date().toISOString().slice(0, 10)}`);
  log.info(`High-signal shortlist: ${shortlist.length}`);
  log.info("");
  for (const [company, companyJobs] of byCompany) {
    log.info(company);
    for (const job of companyJobs.slice(0, 8)) {
      log.info(`- ${job.title} | ${job.location || "Location not listed"} | ${job.url}`);
    }
  }
  log.info("");
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
