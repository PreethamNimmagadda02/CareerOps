#!/usr/bin/env node
/**
 * career-ops scan — match the shared job-posting corpus against ONE user's
 * preferences and refresh their tracked shortlist.
 *
 * This no longer scrapes job boards. The heavy portal fetching is done once,
 * system-wide, by the scheduled shared scan (`career-ops-scan-portals`), which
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
 * Usage: career-ops-scan [--compact] [--verbose]   (scan flags accepted, ignored)
 */
import { Args } from "../lib/args.js";
import { log } from "../lib/logger.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { matchNewPostingsForUser } from "../lib/user-match.js";
import { closeDb } from "../lib/db.js";
import type { Job, RelevantJob } from "../types.js";

async function main(): Promise<void> {
  const args = new Args();
  const compact = args.has("--compact");
  const verbose = args.has("--verbose");

  const userId = await resolveOwnerUserId();

  // `--fallback` browser-checks the shortlist before it is added: some ATS
  // platforms leave a closed job in their feed, which only the page shows.
  const result = await matchNewPostingsForUser(userId, {
    browserValidate: args.has("--fallback"),
    browserConcurrency: args.number("--browser-concurrency", 3),
  });
  if (result.status === "not_ready") process.exit(1);

  if (compact) printCompact(result.shortlist, verbose);
}

function printCompact(shortlist: RelevantJob[], _verbose: boolean): void {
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
