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
 * Usage: career-ops-scan [--compact] [--verbose]   (scan flags accepted, ignored)
 */
import { AppStatus } from "@prisma/client";

import { Args } from "../lib/args.js";
import { log } from "../lib/logger.js";
import {
  engineeringMatch,
  isHighSignal,
  locationMatch,
  normalizeMatchingPrefs,
} from "../lib/matching.js";
import { getActivePostings, postingCorpusStatus } from "../lib/postings.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { getProfile } from "../lib/profile-store.js";
import { validateMatchingReadiness } from "../lib/profile-validation.js";
import { normalizeUrl } from "../lib/text.js";
import { validateJobUrls } from "../lib/url-validator.js";
import { closeDb, db } from "../lib/db.js";
import type { Job, RelevantJob } from "../types.js";

async function main(): Promise<void> {
  const args = new Args();
  const compact = args.has("--compact");
  const verbose = args.has("--verbose");
  // Some ATS platforms (e.g. Ashby) leave a filled/closed job in their API
  // feed while the page itself renders "no longer available" — the shared
  // corpus scan has no way to detect that (it only sees the feed). Validating
  // every corpus posting with a browser would be far too expensive globally,
  // so it happens here instead, scoped to this user's small high-signal
  // shortlist, right before those postings are added to their tracker.
  const browserValidate = args.has("--fallback");
  const browserConcurrency = args.number("--browser-concurrency", 3);

  const userId = await resolveOwnerUserId();

  const profile = await getProfile(userId);
  const matchingReadiness = validateMatchingReadiness(profile);
  if (!matchingReadiness.ok) {
    log.error(
      "❌ Scan blocked — job matching preferences are missing:\n" +
        matchingReadiness.missing.map((m) => `   • ${m}`).join("\n") +
        "\n   Fill in the “Job Matching” section on your profile page, then try again.",
    );
    process.exit(1);
  }
  const matchingPrefs = normalizeMatchingPrefs(profile?.matching);

  // ── Read the shared corpus ───────────────────────────────────────────────
  const corpus = await postingCorpusStatus();
  if (corpus.active === 0) {
    log.warn(
      "⚠️  The shared job corpus is empty. The scheduled portal scan hasn't run yet —\n" +
        "   run `npm run scan:portals` (or wait for the schedule) to populate it.",
    );
  } else {
    const ageMin = corpus.lastSeenAt
      ? Math.round((Date.now() - corpus.lastSeenAt.getTime()) / 60000)
      : null;
    log.step(
      `📚 Matching against ${corpus.active} active postings` +
        (ageMin !== null ? ` (last refreshed ${ageMin} min ago)` : ""),
    );
  }

  const jobs = await getActivePostings();

  // ── Match (title → engineering → location), dedup by URL ─────────────────
  const relevant: RelevantJob[] = [];
  const skipped = { nonEngineering: 0, location: 0, duplicate: 0 };
  const seenInRun = new Set<string>();

  // Corpus matching itself is a fast in-memory sweep (well under a second even
  // at tens of thousands of postings), but the client still needs a genuine
  // "how much of the corpus have we compared against" signal rather than only
  // seeing the much smaller post-match shortlist. Log every ~1/50th of the
  // corpus (plus the final item) so the progress bar reflects real sweep
  // progress without writing one log line per posting.
  const total = jobs.length;
  const logEvery = Math.max(1, Math.ceil(total / 50));
  let scanned = 0;

  for (const job of jobs) {
    scanned++;
    if (scanned % logEvery === 0 || scanned === total) {
      log.info(`   📊 Progress: ${scanned}/${total} postings scanned`);
    }

    const eng = engineeringMatch(job.title || "", matchingPrefs);
    if (!eng.engineering) {
      skipped.nonEngineering += 1;
      continue;
    }
    const loc = locationMatch(job.location, matchingPrefs);
    if (!loc.eligible) {
      skipped.location += 1;
      continue;
    }
    const urlKey = normalizeUrl(job.url);
    if (seenInRun.has(urlKey)) {
      skipped.duplicate += 1;
      continue;
    }
    seenInRun.add(urlKey);
    relevant.push({ ...job, engineeringMatch: eng, locationMatch: loc });
  }

  let shortlist = relevant.filter((job) => isHighSignal(job, matchingPrefs));
  log.step(
    `📊 ${jobs.length} postings → ${relevant.length} relevant, ${shortlist.length} high-signal ` +
      `(skipped: ${skipped.nonEngineering} non-eng, ${skipped.location} location, ${skipped.duplicate} dup)`,
  );

  if (browserValidate && shortlist.length > 0) {
    // Only postings this user doesn't track yet can be added below
    // (Application is unique on userId + url, and the insert skips
    // duplicates), so only those are worth a browser visit. Checking a tracked
    // one changed nothing, but cost a page load plus a fixed wait every scan.
    const tracked = new Set(
      (
        await db.application.findMany({
          where: { userId, url: { in: shortlist.map((j) => j.url) } },
          select: { url: true },
        })
      ).map((a) => a.url),
    );
    const untracked = shortlist.filter((j) => !tracked.has(j.url));
    if (tracked.size > 0) {
      log.info(`   ⏭️  ${tracked.size} shortlisted job(s) already tracked — not re-checking them.`);
    }
    const stillOpen = new Set(
      (await validateJobUrls(untracked, browserConcurrency)).map((j) => j.url),
    );
    // Keep the shortlist's order (used for the summary below).
    shortlist = shortlist.filter((j) => tracked.has(j.url) || stillOpen.has(j.url));
  }

  // ── 1. Upsert the shortlist into the user's Applications (URL-deduped) ────
  if (shortlist.length > 0) {
    const date = new Date().toISOString().slice(0, 10);
    const { count: addedCount } = await db.application.createMany({
      data: shortlist.map((job) => ({
        userId,
        date,
        company: job.company,
        role: job.title,
        url: job.url,
        location: job.location || null,
        score: "N/A",
        status: AppStatus.Evaluated,
        pdf: "❌",
        reportName: "",
      })),
      skipDuplicates: true,
    });

    if (addedCount > 0) {
      log.step(`➕ Added ${addedCount} new shortlisted job(s) to Postgres:`);
      for (const j of shortlist.slice(0, 20)) {
        log.info(`   ${j.company} — ${j.title}`);
        log.info(`   🔗 ${j.url}`);
      }
    } else {
      log.step("No new jobs to add (all shortlisted URLs already tracked).");
    }
  }

  // ── 2. Prune tracked rows whose postings are no longer active ────────────
  // Only rows where the candidate hasn't actively engaged are pruned; Applied /
  // Responded / Interview / Offer / Rejected are always kept.
  //
  // Staleness is decided by the posting's OWN `active` flag (via its URL), not
  // by whether it happens to reappear in this run's `relevant` shortlist. The
  // shortlist is recomputed from the user's CURRENT keyword/location prefs —
  // if those prefs are ever narrowed (or a source's postings just don't come
  // back within this run for an unrelated reason), a role that's already been
  // delivered to the user must not vanish out from under them. It should only
  // ever be removed once the underlying posting is genuinely gone.
  const ACTIVE_STATUSES: AppStatus[] = [
    AppStatus.Applied,
    AppStatus.Responded,
    AppStatus.Interview,
    AppStatus.Offer,
    AppStatus.Rejected,
  ];
  // Jobs the candidate added by hand (or rows with no URL) weren't sourced
  // from the corpus — there's no posting to check them against, so leave them
  // alone entirely rather than treating "nothing to compare" as "stale."
  // Rows holding the candidate's own notes or pasted description are kept too:
  // deleting the row would delete what they wrote.
  const pruneWhere = {
    userId,
    status: { notIn: ACTIVE_STATUSES },
    manual: false,
    notes: null,
    jdText: null,
  };
  const pruneable = (
    await db.application.findMany({ where: pruneWhere, select: { id: true, url: true } })
  ).filter((a): a is { id: string; url: string } => a.url !== null && a.url !== "");
  if (pruneable.length > 0) {
    const activePostings = await db.posting.findMany({
      where: { url: { in: pruneable.map((a) => a.url) }, active: true },
      select: { url: true },
    });
    const activeUrls = new Set(activePostings.map((p) => p.url));
    const stale = pruneable.filter((a) => !activeUrls.has(a.url));
    if (stale.length > 0) {
      // Re-check the conditions: the candidate may have written a note since.
      const { count } = await db.application.deleteMany({
        where: { ...pruneWhere, id: { in: stale.map((a) => a.id) } },
      });
      log.step(`🗑️  Pruned ${count} application(s) whose postings are no longer active.`);
    } else {
      log.step("All tracked jobs are still active in the corpus.");
    }
  }

  if (compact) printCompact(shortlist, verbose);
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
