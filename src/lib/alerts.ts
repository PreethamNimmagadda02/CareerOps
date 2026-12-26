/**
 * Server-only. In-app alerts: the jobs that became a good match for a user since
 * they last looked, plus the two timestamps that decide what "since" means. It
 * imports Prisma, so a client component must reach it through `/api/alerts`.
 */

import { db } from "./db.js";

/** How many jobs the dashboard's "New for you" strip shows. */
export const ALERT_STRIP_LIMIT = 10;
/** `lastActiveAt` moves at most this often (one hour), however often the dashboard loads. */
export const LAST_ACTIVE_BUMP_MS = 3_600_000;

/** The most jobs one request can ask for. */
const MAX_PAGE = 50;

export interface AlertItem {
  id: string;
  company: string;
  role: string;
  url: string;
  score: number | null;
  recommendation: "APPLY_NOW" | "APPLY_WITH_TWEAKS";
  /** When the job was found, for "found 5 hours ago". */
  foundAt: Date;
}

export interface NewMatches {
  /** Every new match, not just the ones in `items`. */
  count: number;
  items: AlertItem[];
}

interface Row extends AlertItem {
  total: bigint;
}

/**
 * Jobs that became a good match after the user last looked, newest found first.
 *
 * "New" is decided by `evaluatedAt` (when the job became a good match); the age
 * shown and the sort order use `createdAt` (when it was found). A user who never
 * onboarded has no starting point, so they get nothing, and so does a row that was
 * never scored. A posting or row with no trust level or eligibility verdict yet
 * counts as not low and not blocked. Jobs the user added by hand are never new.
 *
 * `count` is the full total; `limit` (kept between 1 and 50, or the strip's size if it
 * isn't a number) only trims `items`.
 */
export async function newMatchesForUser(userId: string, limit: number): Promise<NewMatches> {
  // A NaN would reach Postgres as the bound LIMIT, so it gets the strip's size.
  const take = Number.isFinite(limit)
    ? Math.min(MAX_PAGE, Math.max(1, Math.floor(limit)))
    : ALERT_STRIP_LIMIT;
  const rows = await db.$queryRaw<Row[]>`
    SELECT a.id, a.company, a.role, a.url,
           a."scoreNumeric" AS score, a.recommendation, a."createdAt" AS "foundAt",
           count(*) OVER () AS total
    FROM "Application" a
    JOIN "User" u ON u.id = a."userId"
    JOIN "Posting" p ON p.url = a.url
    WHERE a."userId" = ${userId}
      AND a."evaluatedAt" > COALESCE(u."alertsSeenAt", u."onboardedAt")
      AND a.recommendation IN ('APPLY_NOW', 'APPLY_WITH_TWEAKS')
      AND a.status = 'Evaluated'::"AppStatus"
      AND a."eligibilityStatus" IS DISTINCT FROM 'blocked'
      AND NOT a.manual
      AND p.active
      AND p."trustLevel" IS DISTINCT FROM 'low'
    ORDER BY a."createdAt" DESC, a.id DESC
    LIMIT ${take}`;

  return {
    count: rows.length > 0 ? Number(rows[0].total) : 0,
    items: rows.map(({ total: _total, ...item }) => item),
  };
}

/** "Mark all as seen": jobs scored before `now` stop counting as new. */
export async function markAlertsSeen(userId: string, now: Date): Promise<void> {
  // updateMany, so a user who no longer exists is a no-op, not a thrown error.
  await db.user.updateMany({ where: { id: userId }, data: { alertsSeenAt: now } });
}

/**
 * Record that the user is using the app, at most once an hour (the condition is
 * in the update itself, so concurrent loads write once). Background refreshes
 * stop for a user who hasn't been active for 14 days. True when it wrote.
 */
export async function touchLastActive(userId: string, now: Date): Promise<boolean> {
  const staleBefore = new Date(now.getTime() - LAST_ACTIVE_BUMP_MS);
  const { count } = await db.user.updateMany({
    where: { id: userId, OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: staleBefore } }] },
    data: { lastActiveAt: now },
  });
  return count > 0;
}

/**
 * The profile switch, "Find and score new matches for me automatically". Off
 * stops background refreshes for this user; their own runs are not affected.
 */
export async function setAlertsEnabled(userId: string, enabled: boolean): Promise<void> {
  // updateMany, so a user who no longer exists is a no-op, not a thrown error.
  await db.user.updateMany({ where: { id: userId }, data: { alertsEnabled: enabled } });
}
