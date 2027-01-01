/**
 * Match the shared job-posting corpus against ONE user's preferences and
 * refresh their tracked shortlist. This is the body of the `scan` CLI, as a
 * function so the background refresh can run it too:
 *   1. read the active corpus,
 *   2. run the user's title / engineering / location matchers over it,
 *   3. add the high-signal shortlist to their Applications, one row per job
 *      however many places it is posted in,
 *   4. prune tracked rows whose postings are no longer active, and
 *   5. delete the untouched rows that no longer fit the preferences (preference-fit.ts).
 *
 * It never scrapes job boards (the scheduled shared scan does that) and never
 * exits the process: a profile that isn't ready comes back as `not_ready`, and
 * the caller decides what that means.
 */
import { AppStatus, Prisma } from "@prisma/client";

import { placeInfo } from "./geo/places.js";
import {
  jobAndPlace,
  planCards,
  readOtherPlaces,
  sameDescription,
  type CardPlan,
  type CopyPosting,
  type OtherPlace,
  type TrackedJob,
} from "./job-copies.js";
import { refitJobs } from "./fit-store.js";
import { normalizeJobUrl } from "./job-url.js";
import { log } from "./logger.js";
import { engineeringMatch, isHighSignal, locationMatch } from "./matching.js";
import { getActivePostings, postingCorpusStatus } from "./postings.js";
import { matchingPrefsFor, removeMisfits, RULED_OUT_WHY, ruledOutUrls } from "./preference-fit.js";
import { pruneableApplicationsWhere } from "./prune.js";
import { getProfile, type MatchingPrefs, type Profile } from "./profile-store.js";
import { validateMatchingReadiness } from "./profile-validation.js";
import { today } from "./text.js";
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
  | {
      status: "ok";
      shortlist: RelevantJob[];
      added: number;
      /** Rows deleted because their posting closed. */
      pruned: number;
      /** Rows deleted because they no longer fit the preferences. */
      misfits: number;
    };

/**
 * The same for two links to one job: they differ only in click tracking or a trailing slash. The
 * rest of the query stays, because many employers have one address for all their jobs and tell
 * them apart by it ("/jobs/search?gh_jid=1").
 */
function linkKey(url: string): string {
  const link = normalizeJobUrl(url);
  return (link.ok ? link.url : url).toLowerCase();
}

/** The user's cards, oldest first, as the planner reads them, with the links that are still open. */
async function trackedCards(
  userId: string,
  postings: readonly RelevantJob[],
): Promise<{ tracked: TrackedJob[]; open: Map<string, RelevantJob | CopyPosting> }> {
  const [rows, untouched] = await Promise.all([
    db.application.findMany({
      where: { userId, url: { not: null } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        url: true,
        company: true,
        role: true,
        location: true,
        status: true,
        manual: true,
        scoreNumeric: true,
        otherPlaces: true,
      },
    }),
    db.application.findMany({ where: pruneableApplicationsWhere(userId), select: { id: true } }),
  ]);
  const removable = new Set(untouched.map((row) => row.id));
  const others = new Map(rows.map((row) => [row.id, readOtherPlaces(row.otherPlaces)]));
  const links = rows.flatMap((row) => [
    row.url as string,
    ...(others.get(row.id) ?? []).map((other) => other.url),
  ]);

  const open = new Map<string, RelevantJob | CopyPosting>(postings.map((job) => [job.url, job]));
  const stillOpen = links.filter((url) => !open.has(url));
  if (stillOpen.length > 0) {
    const found = await db.posting.findMany({
      where: { url: { in: stillOpen }, active: true },
      select: { url: true, company: true, title: true, location: true },
    });
    for (const posting of found) open.set(posting.url, posting);
  }

  // A posting's title or place can be corrected after the job was added, so the card follows it.
  let corrected = 0;
  for (const row of rows) {
    const posting = open.get(row.url as string);
    if (row.manual || row.status !== AppStatus.Evaluated || !posting?.title) continue;
    const now = { role: posting.title, location: posting.location || null };
    if (now.role === row.role && now.location === row.location) continue;
    Object.assign(row, now);
    const { count } = await db.application.updateMany({
      where: { id: row.id, userId, manual: false, status: AppStatus.Evaluated },
      data: now,
    });
    corrected += count;
  }
  if (corrected > 0) log.step(`✏️  Corrected the title or place of ${corrected} job(s).`);

  const tracked = rows.map((row): TrackedJob => {
    const considering = row.status === AppStatus.Evaluated;
    return {
      id: row.id,
      url: row.url as string,
      company: row.company,
      title: row.role,
      location: row.location,
      considering,
      removable: considering && removable.has(row.id),
      scored: row.scoreNumeric !== null,
      // A job added by hand may have no posting at all, which doesn't mean it closed.
      gone: !row.manual && !open.has(row.url as string),
      others: others.get(row.id) ?? [],
    };
  });
  return { tracked, open };
}

/** The stored descriptions of the jobs that share a title and an employer: the only ones compared. */
async function descriptionsToCompare(jobs: readonly CopyPosting[]): Promise<Map<string, string>> {
  const byJob = new Map<string, string[]>();
  for (const job of jobs) {
    const key = jobAndPlace(job)?.job;
    if (key !== undefined) byJob.set(key, [...(byJob.get(key) ?? []), job.url]);
  }
  const urls = [...byJob.values()].filter((links) => links.length > 1).flat();
  if (urls.length === 0) return new Map();
  const rows = await db.posting.findMany({
    where: { url: { in: urls }, jd: { not: null } },
    select: { url: true, jd: true },
  });
  return new Map(rows.map((row) => [row.url, row.jd ?? ""]));
}

/**
 * How well a place suits the user, best first: one they listed, then one they can work from
 * (anywhere, or a country they have the right to work in), then the rest. It picks which posting
 * stands for a job that is open in several places.
 */
function placeRank(prefs: MatchingPrefs, profile: Profile | null): (place: string) => number {
  const canWorkIn = new Set(workRights(profile).countries);
  const ranks = new Map<string, number>();
  return (place) => {
    let rank = ranks.get(place);
    if (rank === undefined) {
      const info = placeInfo(place);
      const reachable =
        info.countries.length === 0
          ? info.remoteCountries === "anywhere"
          : info.countries.some((country) => canWorkIn.has(country));
      rank = locationMatch(place, prefs).preferred ? 0 : reachable ? 1 : 2;
      ranks.set(place, rank);
    }
    return rank;
  };
}

/** Store what the plan changes on the cards the user already has. */
async function applyToCards(userId: string, plan: CardPlan<RelevantJob>): Promise<void> {
  // The lists first: if the run stops here, a folded row is still there and the next scan folds it.
  for (const { id, moveTo, others } of plan.update) {
    await db.application.updateMany({
      where: {
        id,
        userId,
        // A card is moved to another link only while the candidate still hasn't touched it.
        ...(moveTo ? pruneableApplicationsWhere(userId) : {}),
      },
      data: {
        otherPlaces: others.length > 0 ? jsonPlaces(others) : Prisma.DbNull,
        ...(moveTo
          ? { url: moveTo.url, role: moveTo.title, location: moveTo.location || null }
          : {}),
      },
    });
  }
  if (plan.remove.length > 0) {
    // Re-check the conditions: the candidate may have written a note since.
    const { count } = await db.application.deleteMany({
      where: {
        ...pruneableApplicationsWhere(userId),
        status: AppStatus.Evaluated,
        id: { in: plan.remove },
      },
    });
    log.step(`🧩 Merged ${count} card(s) into another one for the same job.`);
  }
}

function jsonPlaces(others: readonly OtherPlace[]): Prisma.InputJsonValue {
  return others.map(({ url, place }) => ({ url, place }));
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
      "❌ Scan blocked — job preferences are missing:\n" +
        matchingReadiness.missing.map((m) => `   • ${m}`).join("\n") +
        "\n   Fill in the “Job preferences” section on your profile page, then try again.",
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
    const link = linkKey(job.url);
    if (seenInRun.has(link)) {
      skipped.duplicate += 1;
      continue;
    }
    seenInRun.add(link);
    relevant.push({ ...job, engineeringMatch: eng, locationMatch: loc });
  }

  let shortlist = relevant.filter((job) => isHighSignal(job, matchingPrefs));
  log.step(
    `📊 ${jobs.length} postings → ${relevant.length} relevant, ${shortlist.length} high-signal ` +
      `(skipped: ${skipped.nonEngineering} non-eng, ${skipped.location} location, ${skipped.duplicate} dup)`,
  );

  // The description says what the title and place don't: that no visa is sponsored, that the pay is
  // below what this user wants, or that "Remote" means one country (step 3 below kept that fact).
  // Such a job is left out, not added to be scored and deleted again.
  const ruledOut = await ruledOutUrls(shortlist, matchingPrefs, profile);
  if (ruledOut.size > 0) {
    shortlist = shortlist.filter((job) => !ruledOut.has(job.url));
    log.info(
      `   ⏭️  Left out ${ruledOut.size} job(s) whose description rules you out: ${RULED_OUT_WHY}.`,
    );
  }

  // Some ATS platforms (e.g. Ashby) leave a filled/closed job in their API
  // feed while the page itself renders "no longer available" — the shared
  // corpus scan has no way to detect that (it only sees the feed). Validating
  // every corpus posting with a browser would be far too expensive globally,
  // so it happens here instead, scoped to this user's small high-signal
  // shortlist, right before those postings are added to their tracker.
  if (opts.browserValidate && shortlist.length > 0) {
    // Only postings this user doesn't track yet can be added below, as a row or
    // as one of a row's other places, so only those are worth a browser visit.
    // Checking a tracked one changed nothing, but cost a page load plus a fixed
    // wait every scan.
    const tracked = new Set(
      (
        await db.application.findMany({
          where: { userId },
          select: { url: true, otherPlaces: true },
        })
      ).flatMap((a) => [a.url, ...readOtherPlaces(a.otherPlaces).map((other) => other.url)]),
    );
    const untracked = shortlist.filter((j) => !tracked.has(j.url));
    const known = shortlist.length - untracked.length;
    if (known > 0) {
      log.info(`   ⏭️  ${known} shortlisted job(s) already tracked — not re-checking them.`);
    }
    const stillOpen = new Set(
      (await validateJobUrls(untracked, browserConcurrency)).map((j) => j.url),
    );
    // Keep the shortlist's order (used for the summary below).
    shortlist = shortlist.filter((j) => tracked.has(j.url) || stillOpen.has(j.url));
  }

  // A background run changes nothing when no postings are active: that means the
  // shared scan failed or found nothing, and pruning against an empty corpus
  // would delete every untouched row the user has.
  if (opts.skipPruneWhenEmpty && corpus.active === 0) {
    log.step("No active postings — keeping existing matches");
    return { status: "ok", shortlist, added: 0, pruned: 0, misfits: 0 };
  }

  // ── 1. Add the shortlist to the user's Applications, one row per job ──────
  const { tracked, open } = await trackedCards(userId, shortlist);
  const texts = await descriptionsToCompare([...tracked, ...shortlist]);
  const plan = planCards({
    tracked,
    postings: shortlist,
    open,
    rank: placeRank(matchingPrefs, profile),
    sameText: (a, b) => sameDescription(texts.get(a), texts.get(b)),
  });
  await applyToCards(userId, plan);

  let added = 0;
  if (plan.create.length > 0) {
    const date = today(profileTimeZone(profile));
    const { count: addedCount } = await db.application.createMany({
      data: plan.create.map(({ posting: job, others }) => ({
        userId,
        date,
        company: job.company,
        role: job.title,
        url: job.url,
        location: job.location || null,
        ...(others.length > 0 ? { otherPlaces: jsonPlaces(others) } : {}),
        score: "N/A",
        status: AppStatus.Evaluated,
        reportName: "",
      })),
      skipDuplicates: true,
    });
    added = addedCount;

    if (addedCount > 0) {
      log.step(`➕ Added ${addedCount} new shortlisted job(s) to Postgres:`);
      for (const { posting: j } of plan.create.slice(0, 20)) {
        log.info(`   ${j.company} — ${j.title}`);
        log.info(`   🔗 ${j.url}`);
      }
    }
  }
  if (shortlist.length > 0 && added === 0) {
    log.step("No new jobs to add (all shortlisted URLs already tracked).");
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
  // delivered to the user must not vanish for that. Here it is only removed
  // once the underlying posting is genuinely gone. A row that no longer fits
  // the preferences is another matter, judged on its own title and places in
  // step 3 below.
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

  // ── 3. Delete what no longer fits the preferences ───────────────────────
  // The list holds only jobs that fit: one found under older preferences goes,
  // and so does a remote one whose description, read at scoring, rules the
  // candidate out, unless they have touched it. Last, so each row is judged as
  // the steps above left it: a row that took over another place of its job
  // fits if that place does.
  const fit = await removeMisfits(userId, profile);
  const misfits = fit.status === "ok" ? fit.removed : 0;
  if (misfits > 0) {
    log.step(`🧹 Removed ${misfits} job(s) that no longer fit your job preferences.`);
  }

  // ── 4. Work out which jobs fit best ──────────────────────────────────────
  // Last, over the list as the steps above left it. This is also how the facts
  // the shared scan read since the last match reach the list. The match has
  // done its work by now: a failure here is logged and doesn't fail it.
  try {
    await refitJobs(userId);
  } catch (err) {
    log.warn(`⚠️  Couldn't work out which jobs fit best: ${(err as Error).message}`);
  }

  return { status: "ok", shortlist, added, pruned, misfits };
}
