/**
 * Background refresh for ONE user: the `refresh` command the worker runs after
 * the shared scan.
 *   1. match the shared corpus against the user's preferences (new postings
 *      are added to their Applications), then
 *   2. score the unscored jobs that fit the CV best, the newest first among
 *      equals, except ones marked Discarded, Rejected or SKIP, then
 *   3. write the reports of the best jobs that have none yet.
 *
 * Each refresh scores at most REFRESH_SCORES jobs and writes at most
 * REFRESH_REPORTS reports, so many new matches can't hold up the worker for
 * long: the next refresh goes on where this one stopped. A user
 * who has stopped visiting gets no refresh at all: `enqueueBackgroundRefresh`,
 * the queueing side, checks that, not `refreshUser`.
 */
import type { Prisma } from "@prisma/client";

import { db } from "./db.js";
import { evaluatePending, resolveEvaluateProvider } from "./evaluate-run.js";
import { latestActiveJobForUser } from "./jobs.js";
import { log } from "./logger.js";
import { TARGETED_COMMANDS } from "./pipeline-commands.js";
import { writeBestReports } from "./report-run.js";
import { matchNewPostingsForUser } from "./user-match.js";
import { ensureWorkerRunning } from "./worker-scaling.js";

/** The most jobs one refresh scores. */
const REFRESH_SCORES = 50;

/** The most reports one refresh writes. The others are written when they are opened. */
const REFRESH_REPORTS = 10;

const DAY_MS = 86_400_000;

/** A user who hasn't opened the dashboard for this many days gets no background runs. */
export const ACTIVE_WINDOW_DAYS = 14;

export interface RefreshResult {
  /**
   * "alerts_off": the user switched automatic matching off, so nothing ran.
   * "stepped_aside": the user has a run of their own going, so nothing ran.
   */
  status: "alerts_off" | "stepped_aside" | "done";
  /** Jobs the matching step added to the user's Applications. */
  added: number;
  /** Jobs this run scored. */
  evaluated: number;
  /** Reports this run wrote. */
  reports: number;
}

export async function refreshUser(userId: string): Promise<RefreshResult> {
  log.info("🔔 Background refresh for new matches");

  // The switch may have been turned off after this job was queued.
  const user = await db.user.findUnique({ where: { id: userId }, select: { alertsEnabled: true } });
  if (!user?.alertsEnabled) {
    log.info("🔕 Automatic matching is off for this account — nothing to do.");
    return { status: "alerts_off", added: 0, evaluated: 0, reports: 0 };
  }

  // This job may have waited in the queue while the user started a run of their
  // own. As the spec requires, a run the user starts goes first, so the refresh
  // gives way; the next shared scan queues a fresh one.
  if (await latestActiveJobForUser(userId)) {
    log.info("⏭️  A run the user started is in progress — skipping this background refresh.");
    return { status: "stepped_aside", added: 0, evaluated: 0, reports: 0 };
  }

  // Low-trust postings are left out, and a scan that found nothing active must
  // not delete the user's existing matches.
  const match = await matchNewPostingsForUser(userId, {
    skipLowTrust: true,
    skipPruneWhenEmpty: true,
  });
  let added = 0;
  if (match.status === "ok") {
    added = match.added;
  } else {
    // Missing matching preferences don't stop scoring the jobs the user already has.
    log.warn(`⚠️  Matching skipped for user ${userId}: ${describeStatus(match)}`);
  }

  // The model is left to CAREER_OPS_MODEL (null would force the provider's default).
  const { missingKeyWarning } = resolveEvaluateProvider();
  if (missingKeyWarning) {
    for (const line of missingKeyWarning) log.warn(line);
    log.warn(`   (background refresh for user ${userId})`);
  }

  log.info(`🎯 Scoring up to ${REFRESH_SCORES} new job(s).`);
  const scored = await evaluatePending(userId, {
    limit: REFRESH_SCORES,
    newestFirst: true,
    skipUnreadable: true,
    skipClosedOut: true,
  });
  let evaluated = 0;
  if (scored.status === "done") {
    evaluated = scored.evaluated;
  } else if (scored.status === "nothing_to_do") {
    log.info(`ℹ️  Scoring skipped for user ${userId}: ${describeStatus(scored)}`);
  } else {
    log.warn(`⚠️  Scoring skipped for user ${userId}: ${describeStatus(scored)}`);
  }

  // A report needs the same details of the user as a score.
  let reports = 0;
  if (scored.status !== "not_ready") {
    try {
      reports = (await writeBestReports(userId, { limit: REFRESH_REPORTS })).written;
    } catch (err) {
      // The scores are saved, and a report that is missing is written when it is opened.
      log.warn(`⚠️  Reports skipped for user ${userId}: ${(err as Error).message}`);
    }
  }

  return { status: "done", added, evaluated, reports };
}

/** A short reason for the log: the status, and the fields a profile is missing. Never profile data. */
function describeStatus(result: { status: string; missing?: string[] }): string {
  return result.missing?.length ? `${result.status} (${result.missing.join(", ")})` : result.status;
}

/**
 * Who gets a background refresh after the shared scan: onboarded users who have
 * automatic matching on, opened the dashboard in the last ACTIVE_WINDOW_DAYS,
 * and have no job queued or running (the refresh would only wait behind it). A
 * per-job command (`tailor`, `render-cv`, `report`) doesn't count, nor does
 * `reports`: either would otherwise cost the user this round's refresh.
 */
export function refreshCandidateWhere(now: Date): Prisma.UserWhereInput {
  return {
    onboardedAt: { not: null },
    alertsEnabled: true,
    lastActiveAt: { gte: new Date(now.getTime() - ACTIVE_WINDOW_DAYS * DAY_MS) },
    jobs: {
      none: {
        status: { in: ["Queued", "Running"] },
        command: { notIn: [...TARGETED_COMMANDS, "reports"] },
      },
    },
  };
}

/**
 * Queue one `refresh` per candidate in a single INSERT, so every row is added or
 * none is, then start the worker once. Throws if the lookup or insert fails;
 * no worker is started then, because nothing was queued.
 */
export async function enqueueBackgroundRefresh(now: Date): Promise<{ queued: number }> {
  const users = await db.user.findMany({ where: refreshCandidateWhere(now), select: { id: true } });
  if (users.length === 0) return { queued: 0 };

  const { count } = await db.job.createMany({
    data: users.map((user) => ({ userId: user.id, command: "refresh" })),
  });
  // Never throws: a job that isn't noticed now is found by the worker's next poll.
  await ensureWorkerRunning();
  return { queued: count };
}
