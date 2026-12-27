/**
 * Background refresh for ONE user: the `refresh` command the worker runs after
 * the shared scan.
 *   1. match the shared corpus against the user's preferences (new postings
 *      are added to their Applications), then
 *   2. score the unscored jobs that fit the CV best, the newest first among
 *      equals, except ones marked Discarded, Rejected or SKIP, up to what is
 *      left of the day's cap.
 *
 * Scoring is capped at BACKGROUND_SCORE_DAILY_CAP a day per user, counted from
 * the rows scored in the last 24 hours (a user's own runs count too). A user
 * who has stopped visiting gets no refresh at all: `enqueueBackgroundRefresh`,
 * the queueing side, checks that, not `refreshUser`.
 */
import type { Prisma } from "@prisma/client";

import { db } from "./db.js";
import { evaluatePending, resolveEvaluateProvider } from "./evaluate-run.js";
import { latestActiveJobForUser } from "./jobs.js";
import { notifyJobQueued } from "./job-signal.js";
import { log } from "./logger.js";
import { TARGETED_COMMANDS } from "./pipeline-commands.js";
import { matchNewPostingsForUser } from "./user-match.js";
import { ensureWorkerRunning } from "./worker-scaling.js";

/** The most jobs background runs score for one user in a rolling 24 hours. */
export const BACKGROUND_SCORE_DAILY_CAP = 20;

export const DAY_MS = 86_400_000;

/** A user who hasn't opened the dashboard for this many days gets no background runs. */
export const ACTIVE_WINDOW_DAYS = 14;

/** How many more jobs a background run may score, given what was scored in the last 24 hours. */
export function backgroundScoreLimit(evaluatedLast24h: number): number {
  return Math.max(0, BACKGROUND_SCORE_DAILY_CAP - evaluatedLast24h);
}

/** How many of a user's jobs were scored since a time. */
export async function countEvaluatedSince(userId: string, since: Date): Promise<number> {
  return db.application.count({ where: { userId, evaluatedAt: { gte: since } } });
}

export interface RefreshResult {
  /**
   * "alerts_off": the user switched automatic matching off, so nothing ran.
   * "stepped_aside": the user has a run of their own going, so nothing ran.
   */
  status: "alerts_off" | "stepped_aside" | "done";
  /** Jobs the matching step added to the user's Applications. */
  added: number;
  /** How many jobs this run was allowed to score (0 once the day's cap is used). */
  scoreLimit: number;
  /** Jobs this run scored. */
  evaluated: number;
}

export async function refreshUser(
  userId: string,
  now: Date,
  opts: { concurrency?: number } = {},
): Promise<RefreshResult> {
  log.info("🔔 Background refresh for new matches");

  // The switch may have been turned off after this job was queued.
  const user = await db.user.findUnique({ where: { id: userId }, select: { alertsEnabled: true } });
  if (!user?.alertsEnabled) {
    log.info("🔕 Automatic matching is off for this account — nothing to do.");
    return { status: "alerts_off", added: 0, scoreLimit: 0, evaluated: 0 };
  }

  // This job may have waited in the queue while the user started a run of their
  // own. As the spec requires, a run the user starts goes first, so the refresh
  // gives way; the next shared scan queues a fresh one.
  if (await latestActiveJobForUser(userId)) {
    log.info("⏭️  A run the user started is in progress — skipping this background refresh.");
    return { status: "stepped_aside", added: 0, scoreLimit: 0, evaluated: 0 };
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

  const used = await countEvaluatedSince(userId, new Date(now.getTime() - DAY_MS));
  const scoreLimit = backgroundScoreLimit(used);
  if (scoreLimit === 0) {
    log.info(
      `⏸️  Daily scoring limit reached (${used} scored in the last 24 hours) — the rest wait for a later run.`,
    );
    return { status: "done", added, scoreLimit, evaluated: 0 };
  }

  // The model is left to CAREER_OPS_MODEL (null would force the provider's default).
  const { missingKeyWarning } = resolveEvaluateProvider();
  if (missingKeyWarning) {
    for (const line of missingKeyWarning) log.warn(line);
    log.warn(`   (background refresh for user ${userId})`);
  }

  log.info(
    `🎯 Scoring up to ${scoreLimit} new job(s) (daily limit ${BACKGROUND_SCORE_DAILY_CAP}).`,
  );
  const scored = await evaluatePending(userId, {
    limit: scoreLimit,
    newestFirst: true,
    skipUnreadable: true,
    skipClosedOut: true,
    concurrency: opts.concurrency,
  });
  let evaluated = 0;
  if (scored.status === "done") {
    evaluated = scored.evaluated;
  } else if (scored.status === "nothing_to_do") {
    log.info(`ℹ️  Scoring skipped for user ${userId}: ${describeStatus(scored)}`);
  } else {
    log.warn(`⚠️  Scoring skipped for user ${userId}: ${describeStatus(scored)}`);
  }

  return { status: "done", added, scoreLimit, evaluated };
}

/** A short reason for the log: the status, and the fields a profile is missing. Never profile data. */
function describeStatus(result: { status: string; missing?: string[] }): string {
  return result.missing?.length ? `${result.status} (${result.missing.join(", ")})` : result.status;
}

/**
 * Who gets a background refresh after the shared scan: onboarded users who have
 * automatic matching on, opened the dashboard in the last ACTIVE_WINDOW_DAYS,
 * and have no job queued or running (the refresh would only wait behind it). A
 * per-job command (`tailor`, `render-cv`) doesn't count: the worker claims it
 * first, and it would otherwise cost the user this round's refresh.
 */
export function refreshCandidateWhere(now: Date): Prisma.UserWhereInput {
  return {
    onboardedAt: { not: null },
    alertsEnabled: true,
    lastActiveAt: { gte: new Date(now.getTime() - ACTIVE_WINDOW_DAYS * DAY_MS) },
    jobs: {
      none: { status: { in: ["Queued", "Running"] }, command: { notIn: [...TARGETED_COMMANDS] } },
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
  // Neither throws: a job that isn't noticed now is found by the worker's next poll.
  await notifyJobQueued();
  await ensureWorkerRunning();
  return { queued: count };
}
