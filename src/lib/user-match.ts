/**
 * Match the shared job-posting corpus against ONE user's preferences and
 * refresh their tracked shortlist. This is the body of the `scan` CLI, as a
 * function so the background refresh can run it too:
 *   1. read the active corpus,
 *   2. run the user's title / engineering / location matchers over it,
 *   3. add the high-signal shortlist to their Applications, and
 *   4. prune tracked rows whose postings are no longer active.
 *
 * It never scrapes job boards (the scheduled shared scan does that) and never
 * exits the process: a profile that isn't ready comes back as `not_ready`, and
 * the caller decides what that means.
 */
import { AppStatus } from "@prisma/client";

import { countryName } from "./geo/countries.js";
import { log } from "./logger.js";
import {
  engineeringMatch,
  isHighSignal,
  locationMatch,
  normalizeMatchingPrefs,
} from "./matching.js";
import { getActivePostings, postingCorpusStatus } from "./postings.js";
import { pruneableApplicationsWhere } from "./prune.js";
import { getProfile, type MatchingPrefs, type Profile } from "./profile-store.js";
import { validateMatchingReadiness } from "./profile-validation.js";
import { normalizeUrl, today } from "./text.js";
import { profileTimeZone } from "./user-locale.js";
import { validateJobUrls } from "./url-validator.js";
import { workRights } from "./work-rights.js";
import { db } from "./db.js";
import type { RelevantJob } from "../types.js";

export interface MatchOptions {
  /** Leave out postings whose trustLevel is "low" (background runs). Default false. */
  skipLowTrust?: boolean;
  /**
   * Background runs: don't prune when no postings are active (a failed or empty scan must not
   * delete a user's matches). Default false.
   */
  skipPruneWhenEmpty?: boolean;
  /** --fallback: browser-check untracked shortlisted jobs before adding them. Default false. */
  browserValidate?: boolean;
  /** --browser-concurrency. Default 3. */
  browserConcurrency?: number;
}

export type MatchResult =
  | { status: "not_ready"; missing: string[] }
  | { status: "ok"; shortlist: RelevantJob[]; added: number; pruned: number };

/**
 * The preferences one user's jobs are matched with: the saved ones, with the countries the profile
 * says they can work in added to the eligible locations. Those decide only whether a remote role's
 * country limit lets them in, so no on-site job starts matching. Nothing is stored, so a changed
 * visa or passport counts from the next scan. A profile that doesn't say where they can work adds
 * nothing.
 */
function matchingPrefsFor(profile: Profile | null): MatchingPrefs {
  const prefs = normalizeMatchingPrefs(profile?.matching);
  const rights = workRights(profile);
  if (!rights.known) return prefs;
  const countries = rights.countries.map(countryName);
  return { ...prefs, eligible_locations: [...(prefs.eligible_locations ?? []), ...countries] };
}

export async function matchNewPostingsForUser(
  userId: string,
  opts: MatchOptions = {},
): Promise<MatchResult> {
  const browserConcurrency = opts.browserConcurrency ?? 3;

  const profile = await getProfile(userId);
  const matchingReadiness = validateMatchingReadiness(profile);
  if (!matchingReadiness.ok) {
    log.error(
      "❌ Scan blocked — job matching preferences are missing:\n" +
        matchingReadiness.missing.map((m) => `   • ${m}`).join("\n") +
        "\n   Fill in the “Job Matching” section on your profile page, then try again.",
    );
    return { status: "not_ready", missing: matchingReadiness.missing };
  }
  const matchingPrefs = matchingPrefsFor(profile);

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

  const jobs = await getActivePostings({ excludeLowTrust: opts.skipLowTrust ?? false });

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

  // Some ATS platforms (e.g. Ashby) leave a filled/closed job in their API
  // feed while the page itself renders "no longer available" — the shared
  // corpus scan has no way to detect that (it only sees the feed). Validating
  // every corpus posting with a browser would be far too expensive globally,
  // so it happens here instead, scoped to this user's small high-signal
  // shortlist, right before those postings are added to their tracker.
  if (opts.browserValidate && shortlist.length > 0) {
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
  let added = 0;
  if (shortlist.length > 0) {
    const date = today(profileTimeZone(profile));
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
    added = addedCount;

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
  // A background run skips this when no postings are active: that means the
  // shared scan failed or found nothing, and pruning against an empty corpus
  // would delete every untouched row the user has.
  if (opts.skipPruneWhenEmpty && corpus.active === 0) {
    log.step("No active postings — keeping existing matches");
    return { status: "ok", shortlist, added, pruned: 0 };
  }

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
  // Which rows are safe to delete is decided in `pruneableApplicationsWhere`.
  let pruned = 0;
  const pruneWhere = pruneableApplicationsWhere(userId);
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
      pruned = count;
      log.step(`🗑️  Pruned ${count} application(s) whose postings are no longer active.`);
    } else {
      log.step("All tracked jobs are still active in the corpus.");
    }
  }

  return { status: "ok", shortlist, added, pruned };
}
