/**
 * Store for the global `Posting` corpus — the shared set of discovered job
 * postings that the scheduled scan fills once and every user's match reads.
 *
 * Bulk upsert uses a single `INSERT … ON CONFLICT (url) DO UPDATE` per chunk so
 * refreshing thousands of postings is a handful of round-trips, not one query
 * per row. After a full scan, `deactivatePostingsNotSeenSince` counts a miss
 * against each posting its board no longer listed, and closes it
 * (`active = false`, `closedAt` stamped) only once it has been missed on
 * `CLOSE_AFTER_MISSED_SCANS` successful scans in a row. Listing it again
 * reopens it and resets the count.
 *
 * `refreshPostingTrust` is the trust pass that runs once after each shared scan:
 * it rates every active posting high, medium or low from SQL group stats and
 * writes back only the ratings that changed.
 */
import { Prisma } from "@prisma/client";

import { db } from "./db.js";
import { type EligibilityFacts, readEligibilityFacts } from "./eligibility.js";
import { type JobFacts, readJobFacts } from "./job-facts.js";
import { sharedTexts } from "./job-copies.js";
import { looksLikeJob } from "./sources/browser-links.js";
import {
  COMPANY_STALE_AGE_DAYS,
  OPEN_ENDED_JD_PATTERN,
  OPEN_ENDED_JD_WORLD_PATTERN,
  OPEN_ENDED_TITLE_PATTERN,
  OPEN_ENDED_TITLE_WORLD_PATTERN,
  REPOST_MIN_GAP_DAYS,
  REPOST_RUN_GAP_DAYS,
  SQL_FOLDED_LETTER,
  SQL_FOLD_FROM,
  SQL_FOLD_TO,
  groupKeyFor,
  isTrustLevel,
  planTrustUpdates,
  type TrustLevel,
  type TrustRow,
} from "./trust.js";
import type { Job } from "../types.js";

/**
 * A posting closes after this many consecutive successful scans of its board
 * that didn't list it, so a board that briefly returns a short list doesn't
 * close open jobs.
 */
export const CLOSE_AFTER_MISSED_SCANS = 2;

/**
 * Insert-or-refresh a batch of scanned postings. Returns rows written. A posting
 * the board lists again is reopened: `active` back on, miss count and
 * `closedAt` cleared.
 */
export async function upsertPostings(jobs: Job[], seenAt: Date): Promise<number> {
  // Collapse repeats within the batch — url is the posting's identity.
  const byUrl = new Map<string, Job>();
  for (const j of jobs) {
    if (j.url) byUrl.set(j.url, j);
  }
  const rows = [...byUrl.values()];
  if (rows.length === 0) return 0;

  const CHUNK = 500;
  let written = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const values = chunk.map(
      (j) =>
        Prisma.sql`(gen_random_uuid(), ${j.url}, ${j.company ?? ""}, ${j.title ?? ""}, ${
          j.location ?? ""
        }, ${j.source ?? ""}, true, ${seenAt}, ${seenAt}, now(), ${j.postedAt ?? null}, ${groupKeyFor(j)})`,
    );
    written += await db.$executeRaw`
      INSERT INTO "Posting" (id, url, company, title, location, source, active, "lastSeenAt", "firstSeenAt", "updatedAt", "postedAt", "groupKey")
      VALUES ${Prisma.join(values)}
      ON CONFLICT (url) DO UPDATE SET
        company = EXCLUDED.company,
        title = EXCLUDED.title,
        location = EXCLUDED.location,
        source = EXCLUDED.source,
        active = true,
        "missedScans" = 0,
        "closedAt" = NULL,
        "lastSeenAt" = EXCLUDED."lastSeenAt",
        "updatedAt" = now(),
        "groupKey" = EXCLUDED."groupKey",
        "postedAt" = LEAST(EXCLUDED."postedAt", "Posting"."postedAt")
    `;
  }
  return written;
}

/**
 * Count a miss against every active posting the latest scan didn't refresh
 * (its `lastSeenAt` predates the scan's start), then close the ones that have
 * now been missed on `CLOSE_AFTER_MISSED_SCANS` scans in a row: `active` goes
 * false and `closedAt` is stamped. Returns the number closed this run, not the
 * number that merely missed.
 *
 * `companies` scopes both steps to boards that were SUCCESSFULLY scanned this
 * run, so a transient fetch failure for a board neither counts a miss against,
 * nor closes, any of that company's still-open postings. An empty array means
 * no board scanned successfully: nothing is counted or closed and 0 is returned
 * without touching the database. Only `undefined` means "all boards".
 */
export async function deactivatePostingsNotSeenSince(
  scanStartedAt: Date,
  companies?: string[],
): Promise<number> {
  if (companies && companies.length === 0) return 0;
  const scope = companies ? { company: { in: companies } } : {};

  await db.posting.updateMany({
    where: { active: true, lastSeenAt: { lt: scanStartedAt }, ...scope },
    data: { missedScans: { increment: 1 } },
  });

  const { count } = await db.posting.updateMany({
    where: { active: true, missedScans: { gte: CLOSE_AFTER_MISSED_SCANS }, ...scope },
    data: { active: false, closedAt: new Date() },
  });
  return count;
}

/** Which of these companies have an active posting that is plainly a job, not a menu link. */
export async function companiesWithJobs(companies: string[]): Promise<Set<string>> {
  if (companies.length === 0) return new Set();
  const rows = await db.posting.findMany({
    where: { active: true, company: { in: companies } },
    select: { company: true, title: true, url: true },
  });
  return new Set(rows.filter(looksLikeJob).map((row) => row.company));
}

/**
 * All currently-active postings, shaped for the matchers (`Job`).
 *
 * `excludeLowTrust` leaves out postings rated "low" trust. Ones not rated yet
 * (`trustLevel` null) stay in: they haven't been judged, not judged bad.
 */
export async function getActivePostings(opts: { excludeLowTrust?: boolean } = {}): Promise<Job[]> {
  const rows = await db.posting.findMany({
    where: {
      active: true,
      ...(opts.excludeLowTrust
        ? { OR: [{ trustLevel: null }, { trustLevel: { not: "low" } }] }
        : {}),
    },
    select: { company: true, title: true, url: true, location: true, source: true },
    // Always one order: of two links to one job, the scan keeps the first.
    orderBy: [{ firstSeenAt: "asc" }, { url: "asc" }],
  });
  return rows.map((r) => ({
    company: r.company,
    title: r.title,
    url: r.url,
    location: r.location,
    source: r.source,
  }));
}

/** Count + freshness of the active corpus, for staleness guards / diagnostics. */
export async function postingCorpusStatus(): Promise<{ active: number; lastSeenAt: Date | null }> {
  const [active, latest] = await Promise.all([
    db.posting.count({ where: { active: true } }),
    db.posting.findFirst({ orderBy: { lastSeenAt: "desc" }, select: { lastSeenAt: true } }),
  ]);
  return { active, lastSeenAt: latest?.lastSeenAt ?? null };
}

/**
 * Active postings still missing a cached JD: the ones never tried first, oldest-discovered first,
 * then the ones tried, the longest ago first (`markPostingJDTried`). So a scan that reads the first
 * few works through the backlog across runs, and a page that can't be read goes to the back of the
 * queue instead of holding its place in every run. With `triedBefore`, without the ones tried since
 * then.
 */
export async function getPostingsNeedingJD(
  triedBefore?: Date,
): Promise<{ url: string; source: string }[]> {
  return db.posting.findMany({
    where: {
      active: true,
      jd: null,
      ...(triedBefore && {
        OR: [{ jdFetchedAt: null }, { jdFetchedAt: { lt: triedBefore } }],
      }),
    },
    orderBy: [{ jdFetchedAt: { sort: "asc", nulls: "first" } }, { firstSeenAt: "asc" }],
    select: { url: true, source: true },
  });
}

/** Note that a posting's description was looked for just now and couldn't be read. */
export async function markPostingJDTried(url: string): Promise<void> {
  await db.posting.updateMany({ where: { url, jd: null }, data: { jdFetchedAt: new Date() } });
}

/** The board address each of `urls` was found on, by URL; a link no posting has isn't in it. */
export async function getPostingSources(urls: string[]): Promise<Map<string, string>> {
  if (urls.length === 0) return new Map();
  const rows = await db.posting.findMany({
    where: { url: { in: urls } },
    select: { url: true, source: true },
  });
  return new Map(rows.map(({ url, source }) => [url, source]));
}

/**
 * What was read from a description goes with it: the job facts, when they were read, and the
 * eligibility facts. Spread into any write that forgets or replaces a posting's description.
 */
const NO_FACTS = {
  facts: Prisma.DbNull,
  factsAt: null,
  eligibility: Prisma.DbNull,
} as const;

/**
 * Forget the cached JD of the active postings where it is shorter than `maxChars` and `keep` says
 * it isn't a description: a robot check, an error page or a cookie banner cached before the check
 * knew them. They are then read again, with the postings never tried. Returns how many were
 * forgotten.
 */
export async function dropCachedJDs(
  maxChars: number,
  keep: (jd: string) => boolean,
): Promise<number> {
  const short = await db.$queryRaw<{ url: string; jd: string }[]>`
    SELECT url, jd FROM "Posting" WHERE active AND jd IS NOT NULL AND length(jd) < ${maxChars}`;
  const urls = short.filter((row) => !keep(row.jd)).map((row) => row.url);
  if (urls.length === 0) return 0;
  const { count } = await db.posting.updateMany({
    where: { url: { in: urls } },
    data: { jd: null, jdFetchedAt: null, ...NO_FACTS },
  });
  return count;
}

/**
 * Forget the cached JDs that several different jobs of one employer share word for word: a careers
 * page or a cookie notice, not a description (`sharedTexts`). They count as tried just now, so a
 * page that shows the same text again doesn't take the place of postings never read. Returns how
 * many were forgotten.
 */
export async function dropSharedJDs(): Promise<number> {
  const rows = await db.$queryRaw<
    { url: string; company: string; title: string; location: string | null; jd: string }[]
  >`
    SELECT url, company, title, location, jd FROM (
      SELECT url, company, title, location, jd,
             count(*) OVER (PARTITION BY company, md5(jd)) AS copies
      FROM "Posting" WHERE active AND jd IS NOT NULL
    ) stored WHERE copies >= 3`;
  const shared = sharedTexts(rows.map(({ jd, ...job }) => ({ ...job, text: jd })));
  const urls = rows.filter(({ jd }) => shared.has(jd)).map(({ url }) => url);
  if (urls.length === 0) return 0;
  const { count } = await db.posting.updateMany({
    where: { url: { in: urls } },
    data: { jd: null, jdFetchedAt: new Date(), ...NO_FACTS },
  });
  return count;
}

/**
 * Cache a successfully-extracted JD for a posting. Callers should only pass a
 * real extraction (never a failure sentinel) — leaving `jd` null on failure
 * lets the next scan or evaluate's live-fetch fallback simply retry.
 */
export async function setPostingJD(url: string, jd: string): Promise<void> {
  // One statement, so the facts are judged against the text this very write replaces: what was
  // read from another text goes, and storing the same text again keeps it.
  const stored = await db.$executeRaw`
    UPDATE "Posting" SET
      facts = CASE WHEN jd IS DISTINCT FROM ${jd} THEN NULL ELSE facts END,
      "factsAt" = CASE WHEN jd IS DISTINCT FROM ${jd} THEN NULL ELSE "factsAt" END,
      eligibility = CASE WHEN jd IS DISTINCT FROM ${jd} THEN NULL ELSE eligibility END,
      jd = ${jd}, "jdFetchedAt" = ${new Date()}, "updatedAt" = now()
    WHERE url = ${url}
  `;
  if (stored === 0) throw new Error("No posting has this link.");
}

/** Like `setPostingJD`, for a posting that has none yet: one that is stored stays. */
export async function fillPostingJD(url: string, jd: string): Promise<void> {
  await db.posting.updateMany({
    where: { url, jd: null },
    data: { jd, jdFetchedAt: new Date() },
  });
}

const JD_WRITE_CHUNK = 200;

/**
 * `fillPostingJD` for many postings, by URL, in a few statements. Returns how many were stored: a
 * posting that has a description already, or a link no posting has, isn't counted.
 */
export async function fillPostingJDs(texts: ReadonlyMap<string, string>): Promise<number> {
  const rows = [...texts];
  let stored = 0;
  for (let i = 0; i < rows.length; i += JD_WRITE_CHUNK) {
    const values = rows
      .slice(i, i + JD_WRITE_CHUNK)
      .map(([url, jd]) => Prisma.sql`(${url}, ${jd})`);
    stored += await db.$executeRaw`
      UPDATE "Posting" AS p SET jd = v.jd, "jdFetchedAt" = ${new Date()}, "updatedAt" = now()
      FROM (VALUES ${Prisma.join(values)}) AS v(url, jd)
      WHERE p.url = v.url AND p.jd IS NULL
    `;
  }
  return stored;
}

/** Cached JD text for a posting, or null if not yet fetched. */
export async function getPostingJD(url: string): Promise<string | null> {
  const row = await db.posting.findUnique({ where: { url }, select: { jd: true } });
  return row?.jd ?? null;
}

/** The cached JD text of each of `urls` that has one, by URL. */
export async function getPostingJDs(urls: string[]): Promise<Map<string, string>> {
  if (urls.length === 0) return new Map();
  const rows = await db.posting.findMany({
    where: { url: { in: urls }, jd: { not: null } },
    select: { url: true, jd: true },
  });
  return new Map(rows.flatMap(({ url, jd }) => (jd === null ? [] : [[url, jd] as const])));
}

// ─── Job facts ───────────────────────────────────────────────────────────────

/** A posting whose facts are still to be read, with what the prompt needs. */
export interface PostingToRead {
  url: string;
  company: string;
  title: string;
  location: string;
  jd: string;
}

/** An open posting that has a description and no facts yet. */
const NEEDS_FACTS = {
  active: true,
  jd: { not: null },
  facts: { equals: Prisma.DbNull },
} as const;

/** How many open postings have a description and no facts yet. */
export async function countPostingsNeedingFacts(): Promise<number> {
  return db.posting.count({ where: NEEDS_FACTS });
}

/**
 * Open postings with a description and no facts: never tried first, oldest-discovered first, then
 * the ones tried, the longest ago first (`markPostingFactsTried`). At most `limit`. With
 * `triedBefore`, without the ones tried since then.
 */
export async function getPostingsNeedingFacts(
  limit: number,
  triedBefore?: Date,
): Promise<PostingToRead[]> {
  if (limit <= 0) return [];
  const rows = await db.posting.findMany({
    where: {
      ...NEEDS_FACTS,
      ...(triedBefore && {
        OR: [{ factsAt: null }, { factsAt: { lt: triedBefore } }],
      }),
    },
    orderBy: [{ factsAt: { sort: "asc", nulls: "first" } }, { firstSeenAt: "asc" }],
    take: limit,
    select: { url: true, company: true, title: true, location: true, jd: true },
  });
  return rows.map(({ jd, ...row }) => ({ ...row, jd: jd ?? "" }));
}

/**
 * Store what was read from `jd`. False when the posting's description is no longer `jd` (it changed
 * while the answer was on its way) or no posting has the link: nothing is stored then. Without
 * `eligibility`, the stored one stays.
 */
export async function setPostingFacts(
  url: string,
  jd: string,
  facts: JobFacts,
  eligibility: EligibilityFacts | null,
): Promise<boolean> {
  const { count } = await db.posting.updateMany({
    where: { url, jd },
    data: {
      facts: facts as unknown as Prisma.InputJsonValue,
      factsAt: new Date(),
      ...(eligibility && { eligibility: eligibility as unknown as Prisma.InputJsonValue }),
    },
  });
  return count > 0;
}

/** Note that a posting's facts were asked for just now and couldn't be read. */
export async function markPostingFactsTried(url: string): Promise<void> {
  await db.posting.updateMany({
    where: { url, facts: { equals: Prisma.DbNull } },
    data: { factsAt: new Date() },
  });
}

/** What the chooser goes by for one posting. */
export interface StoredFacts {
  facts: JobFacts | null;
  /** The fewest years the posting requires, as the score reads it; null for none or not read. */
  minYears: number | null;
}

const FACTS_READ_CHUNK = 500;

/** What is stored for each of `urls` that has a posting, by URL. */
export async function getPostingFacts(urls: readonly string[]): Promise<Map<string, StoredFacts>> {
  const found = new Map<string, StoredFacts>();
  for (let i = 0; i < urls.length; i += FACTS_READ_CHUNK) {
    const rows = await db.posting.findMany({
      where: { url: { in: urls.slice(i, i + FACTS_READ_CHUNK) } },
      select: { url: true, facts: true, eligibility: true },
    });
    for (const { url, facts, eligibility } of rows) {
      found.set(url, {
        facts: readJobFacts(facts),
        minYears: readEligibilityFacts(eligibility)?.minYears.value ?? null,
      });
    }
  }
  return found;
}

const BACKFILL_PAGE = 1000;
const ZERO_UUID = "00000000-0000-0000-0000-000000000000";
const TRUST_WRITE_CHUNK = 500;
const DAY_MS = 86_400_000;
/** Postgres `\s` may not match a non-breaking space, which cached JDs and titles often contain. */
const NBSP = "\u00a0";

/**
 * Gives a repost group key to postings saved before group keys existed, which
 * matters most for closed ones: they're what reposts count. Pages by id, so
 * titles that normalise to nothing are passed over, not revisited. Returns the
 * number of rows given a non-empty key.
 */
export async function backfillGroupKeys(): Promise<number> {
  let filled = 0;
  let after = ZERO_UUID;
  for (;;) {
    const page = await db.$queryRaw<
      { id: string; company: string; title: string; location: string }[]
    >`SELECT id, company, title, location FROM "Posting" WHERE "groupKey" = '' AND id > ${after}::uuid ORDER BY id LIMIT 1000`;

    const keyed = page
      .map((row) => ({ id: row.id, key: groupKeyFor(row) }))
      .filter((row) => row.key !== "");
    if (keyed.length > 0) {
      const values = keyed.map((row) => Prisma.sql`(${row.id}::uuid, ${row.key})`);
      await db.$executeRaw`
        UPDATE "Posting" AS p SET "groupKey" = v.key
        FROM (VALUES ${Prisma.join(values)}) AS v(id, key)
        WHERE p.id = v.id
      `;
      filled += keyed.length;
    }

    if (page.length < BACKFILL_PAGE) return filled;
    after = page[page.length - 1].id;
  }
}

/** What one trust pass did, for the scan log. */
export interface TrustPassResult {
  /** Active postings rated. */
  assessed: number;
  /** Ratings that changed and were written back. */
  changed: number;
  /** Postings given a repost group key for the first time. */
  backfilled: number;
  /** Active postings at each level once the changes are written. */
  levels: Record<TrustLevel, number>;
}

/**
 * Rates every active posting high, medium or low and stores the result. Group
 * keys are backfilled first; then one query counts each company's old listings,
 * one pass reads each active posting with its repost run's stats and wording flag,
 * and only the rows whose rating changed are written back (`updatedAt` is left
 * alone). Wording is matched in Postgres, so JD text never leaves the database.
 * Last, one query counts active postings by level, so the scan log shows the spread.
 */
export async function refreshPostingTrust(now: Date): Promise<TrustPassResult> {
  const backfilled = await backfillGroupKeys();

  const staleBefore = new Date(now.getTime() - COMPANY_STALE_AGE_DAYS * DAY_MS);
  const companies = await db.$queryRaw<{ company: string; active: number; old: number }[]>`
    SELECT company, COUNT(*)::int AS active,
           COUNT(*) FILTER (WHERE LEAST("postedAt", "firstSeenAt") < ${staleBefore})::int AS old
    FROM "Posting" WHERE active GROUP BY company
  `;
  const staleShare = new Map(
    companies.map((c) => [c.company, c.active > 0 ? c.old / c.active : 0]),
  );

  // A posting's date is the earlier of its employer date and our first sighting: a
  // first-publish date can't be later than that, so a later one was re-stamped.
  // Groups cover closed postings too: a repost replaces a link that has since closed.
  // Each group splits into runs: a listing more than REPOST_RUN_GAP_DAYS after every
  // earlier one was last seen is a re-hire and starts a new run. Within a run, a listing
  // inside the gap is another opening of the same job, and the earliest never counts.
  // A listing dated only by first sighting counts only if that sighting is also past the
  // gap, so links first crawled together aren't reposts of an older employer date.
  const rows = await db.$queryRaw<TrustRow[]>`
    WITH dated AS (
      SELECT id, "groupKey", "postedAt", "firstSeenAt",
             LEAST("postedAt", "firstSeenAt") AS listed,
             MAX("lastSeenAt") OVER (
               PARTITION BY "groupKey" ORDER BY LEAST("postedAt", "firstSeenAt"), id
               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
             ) AS "earlierLastSeen"
      FROM "Posting" WHERE "groupKey" <> ''
    ),
    runs AS (
      SELECT id, "groupKey", "postedAt", "firstSeenAt", listed,
             SUM(CASE WHEN "earlierLastSeen" IS NULL
                        OR listed > "earlierLastSeen" + make_interval(days => ${REPOST_RUN_GAP_DAYS}::int)
                      THEN 1 ELSE 0 END)
               OVER (PARTITION BY "groupKey" ORDER BY listed, id ROWS UNBOUNDED PRECEDING) AS run
      FROM dated
    ),
    stats AS (
      SELECT "groupKey", run, MIN(listed) AS "listedSince",
             COUNT(*) FILTER (
               WHERE listed >= "runFirst" + make_interval(days => ${REPOST_MIN_GAP_DAYS}::int)
                 AND ("postedAt" < "firstSeenAt"
                      OR "firstSeenAt" >= "runFirstSeen" + make_interval(days => ${REPOST_MIN_GAP_DAYS}::int))
             )::int AS reposts
      FROM (
        SELECT "groupKey", run, "postedAt", "firstSeenAt", listed,
               MIN(listed) OVER r AS "runFirst", MIN("firstSeenAt") OVER r AS "runFirstSeen"
        FROM runs WINDOW r AS (PARTITION BY "groupKey", run)
      ) ranged
      GROUP BY "groupKey", run
    )
    SELECT p.id, p.company, p."trustLevel", p."trustReasons",
           COALESCE(s.reposts, 0) AS reposts,
           COALESCE(s."listedSince", LEAST(p."postedAt", p."firstSeenAt")) AS "listedSince",
           (translate(p.title, ${NBSP}, ' ') ~* ${OPEN_ENDED_TITLE_PATTERN}
            OR COALESCE(translate(p.jd, ${NBSP}, ' ') ~* ${OPEN_ENDED_JD_PATTERN}, false)
            OR translate(p.title, ${NBSP + SQL_FOLD_FROM}, ${" " + SQL_FOLD_TO}) ~* ${OPEN_ENDED_TITLE_WORLD_PATTERN}
            OR COALESCE(
                 CASE WHEN p.jd ~ ${SQL_FOLDED_LETTER}
                      THEN translate(p.jd, ${NBSP + SQL_FOLD_FROM}, ${" " + SQL_FOLD_TO})
                      ELSE translate(p.jd, ${NBSP}, ' ') END ~* ${OPEN_ENDED_JD_WORLD_PATTERN},
                 false)) AS "openEnded"
    FROM "Posting" p
    LEFT JOIN runs r ON r.id = p.id
    LEFT JOIN stats s ON s."groupKey" = r."groupKey" AND s.run = r.run
    WHERE p.active
  `;

  const updates = planTrustUpdates(rows, staleShare, now);
  for (let i = 0; i < updates.length; i += TRUST_WRITE_CHUNK) {
    const values = updates
      .slice(i, i + TRUST_WRITE_CHUNK)
      .map((u) => Prisma.sql`(${u.id}::uuid, ${u.level}, ${JSON.stringify(u.reasons)})`);
    await db.$executeRaw`
      UPDATE "Posting" AS p SET "trustLevel" = v.level, "trustReasons" = v.reasons::jsonb
      FROM (VALUES ${Prisma.join(values)}) AS v(id, level, reasons)
      WHERE p.id = v.id
    `;
  }

  const counts = await db.$queryRaw<{ level: string | null; count: number }[]>`
    SELECT "trustLevel" AS level, COUNT(*)::int AS count
    FROM "Posting" WHERE active GROUP BY "trustLevel"
  `;
  const levels: Record<TrustLevel, number> = { high: 0, medium: 0, low: 0 };
  for (const { level, count } of counts) {
    if (isTrustLevel(level)) levels[level] = count;
  }
  return { assessed: rows.length, changed: updates.length, backfilled, levels };
}
