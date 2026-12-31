/**
 * Durable pipeline job queue backed by Postgres.
 *
 * The web tier enqueues a job and returns immediately; one or more worker
 * processes claim queued jobs with `SELECT … FOR UPDATE SKIP LOCKED`, so any
 * number of workers can pull concurrently without ever handing the same job to
 * two of them. State (status, rolling log, heartbeat) lives on the row, which
 * the dashboard polls instead of holding a long-lived HTTP stream.
 *
 * The claim + heartbeat model gives at-least-once delivery with crash recovery:
 * a worker that dies mid-job stops heart-beating, and `reclaimStaleJobs()`
 * returns the row to the queue. Swapping Postgres for SQS later means replacing
 * `enqueueJob`/`claimNextJob` with SQS send/receive — the rest is unchanged.
 */
import type { Job, JobStatus } from "@prisma/client";

import { db } from "./db.js";
import {
  BACKGROUND_COMMANDS,
  isUuid,
  type PipelineCommand,
  TARGETED_COMMANDS,
  type TargetedCommand,
  type UserCommand,
} from "./pipeline-commands.js";
import { ensureWorkerRunning } from "./worker-scaling.js";

/**
 * Job ids are Postgres `uuid` columns — a non-UUID string thrown at a query
 * makes Prisma raise "invalid input syntax for type uuid" rather than return
 * an empty result. Routes should check this and return a clean 404 instead of
 * letting that throw surface as an unhandled 500.
 */
export function isValidJobId(id: string): boolean {
  return isUuid(id);
}

/** Keep the stored log bounded so a chatty run can't bloat the row. */
export const JOB_LOG_MAX_BYTES = 64 * 1024;

/** Trim a log to the last JOB_LOG_MAX_BYTES, prefixed with an elision marker. */
export function capLog(log: string): string {
  if (log.length <= JOB_LOG_MAX_BYTES) return log;
  let start = log.length - JOB_LOG_MAX_BYTES;
  // Don't split a surrogate pair: if the cut lands on a low surrogate, its
  // high surrogate (at start-1) is being dropped, so drop this half too.
  const code = log.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff) start += 1;
  return "…[earlier output trimmed]\n" + log.slice(start);
}

/**
 * Enqueue a pipeline run for a user. Returns the created (Queued) job. A per-job
 * command also names the job it acts on (`target`); every other job leaves the
 * column null.
 */
export async function enqueueJob(
  userId: string,
  command: PipelineCommand,
  target?: string,
): Promise<Job> {
  const job = await db.job.create({ data: { userId, command, ...(target ? { target } : {}) } });
  // No-op unless the worker is scaled to zero when idle (see worker-scaling.ts).
  await ensureWorkerRunning();
  return job;
}

/**
 * Start a run the user asked for. A user has one run at a time, so a click while
 * their own run is queued or running reattaches to it (`reused: true`). Their
 * background refresh doesn't count: it gives way. As the spec requires, a run the
 * user starts cancels it first, and then the run is queued. Their command may do
 * less (`scan` only matches, and `evaluate` scores the oldest rows): the next
 * shared scan queues a fresh refresh.
 */
export async function startUserJob(
  userId: string,
  command: UserCommand,
): Promise<{ job: Job; reused: boolean }> {
  const active = await latestActiveJobForUser(userId);
  if (active) return { job: active, reused: true };

  await cancelBackgroundJobs(userId);
  return { job: await enqueueJob(userId, command), reused: false };
}

/**
 * How many jobs still need a worker: Queued, or Running anywhere — including a
 * Running row whose worker died and which is waiting to be reclaimed.
 */
export async function countPendingJobs(): Promise<number> {
  return db.job.count({ where: { status: { in: ["Queued", "Running"] } } });
}

/**
 * Atomically claim the oldest queued job and mark it Running. Uses
 * `FOR UPDATE SKIP LOCKED` so concurrent workers never collide. Returns null
 * when the queue is empty.
 *
 * Per-job commands go first: they are short, at most one per application and
 * rate-limited. At the front of the queue they wait only for a free worker
 * slot, never behind queued scan or score runs, whoever started them (a run
 * already holding a slot still finishes first). Background jobs come last, so a
 * click never waits behind other users' queued refreshes. Within each group the
 * oldest job goes first. With `background: false` they aren't claimed at all: a
 * worker slot that never takes one is free when a user clicks.
 */
export async function claimNextJob({ background = true } = {}): Promise<Job | null> {
  const rows = await db.$queryRaw<Job[]>`
    UPDATE "Job"
    SET status = 'Running',
        "startedAt" = COALESCE("startedAt", now()),
        "heartbeatAt" = now(),
        attempts = attempts + 1,
        "updatedAt" = now()
    WHERE id = (
      SELECT id FROM "Job"
      WHERE status = 'Queued'
        AND (${background}::boolean OR command <> ALL(${[...BACKGROUND_COMMANDS]}::text[]))
      ORDER BY (command = ANY(${[...TARGETED_COMMANDS]}::text[])) DESC,
               (command = ANY(${[...BACKGROUND_COMMANDS]}::text[])) ASC,
               "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING *
  `;
  return rows[0] ?? null;
}

/**
 * Persist the current log and bump the heartbeat. Returns whether a cancel has
 * been requested, so the worker can stop the child promptly.
 *
 * `attempts` fences the write: it's the value `claimNextJob` bumped to when
 * *this* worker claimed the row. If the job was since reclaimed (its
 * heartbeat went stale and another worker claimed it, bumping `attempts`
 * again), this write matches zero rows and returns null — signaling a caller
 * whose claim is no longer valid (e.g. a revived "dead" worker) to stop
 * instead of clobbering the new owner's progress.
 */
export async function heartbeatJob(
  id: string,
  attempts: number,
  log: string,
): Promise<{ cancelRequested: boolean } | null> {
  const rows = await db.$queryRaw<Array<{ cancelRequested: boolean }>>`
    UPDATE "Job"
    SET log = ${capLog(log)}, "heartbeatAt" = now(), "updatedAt" = now()
    WHERE id = ${id}::uuid AND status = 'Running' AND attempts = ${attempts}
    RETURNING "cancelRequested"
  `;
  if (rows.length === 0) return null;
  return { cancelRequested: rows[0].cancelRequested };
}

/**
 * Mark a job terminal (Succeeded / Failed / Canceled) with its final log.
 * Fenced the same way as `heartbeatJob` — returns false (no-op) if the row
 * was reclaimed out from under this caller.
 */
export async function finishJob(
  id: string,
  attempts: number,
  status: Extract<JobStatus, "Succeeded" | "Failed" | "Canceled">,
  opts: { exitCode?: number | null; error?: string | null; log: string },
): Promise<boolean> {
  const result = await db.job.updateMany({
    where: { id, attempts, status: "Running" },
    data: {
      status,
      exitCode: opts.exitCode ?? null,
      error: opts.error ?? null,
      log: capLog(opts.log),
      finishedAt: new Date(),
    },
  });
  return result.count > 0;
}

/**
 * Return jobs stuck in Running with a stale heartbeat to the queue (or fail
 * them once they exhaust their attempt budget). Called periodically by workers
 * so a crashed worker's job doesn't hang forever.
 */
export async function reclaimStaleJobs(staleMs: number, maxAttempts = 3): Promise<number> {
  const cutoff = new Date(Date.now() - staleMs);
  // Exhausted attempts → Failed; otherwise back to Queued for another worker.
  const failed = await db.job.updateMany({
    where: { status: "Running", heartbeatAt: { lt: cutoff }, attempts: { gte: maxAttempts } },
    data: { status: "Failed", error: "Worker died; attempts exhausted", finishedAt: new Date() },
  });
  const requeued = await db.job.updateMany({
    where: { status: "Running", heartbeatAt: { lt: cutoff }, attempts: { lt: maxAttempts } },
    data: { status: "Queued", heartbeatAt: null },
  });
  return failed.count + requeued.count;
}

/** Fetch one job scoped to its owner (dashboard polling). */
export async function getJobForUser(userId: string, id: string): Promise<Job | null> {
  return db.job.findFirst({ where: { id, userId } });
}

/**
 * The user's most recent non-terminal (Queued/Running) job that they started.
 * Background jobs and per-job commands are left out: the app never shows them as
 * "a run in progress", and neither stops the user starting a scan or score run.
 */
export async function latestActiveJobForUser(userId: string): Promise<Job | null> {
  return db.job.findFirst({
    where: {
      userId,
      status: { in: ["Queued", "Running"] },
      command: { notIn: [...BACKGROUND_COMMANDS, ...TARGETED_COMMANDS] },
    },
    orderBy: { createdAt: "desc" },
  });
}

/** The newest of these per-job commands, by default a résumé's, for one of the user's applications. */
export async function latestJobForTarget(
  userId: string,
  target: string,
  commands: readonly TargetedCommand[] = ["tailor", "render-cv"],
): Promise<Job | null> {
  return db.job.findFirst({
    where: { userId, target, command: { in: [...commands] } },
    orderBy: { createdAt: "desc" },
  });
}

/** How many of the user's jobs with this command are waiting or going on. */
export async function countActiveJobs(userId: string, command: PipelineCommand): Promise<number> {
  return db.job.count({ where: { userId, command, status: { in: ["Queued", "Running"] } } });
}

/** Queue the reports of the user's best jobs, unless that is waiting or going on already. */
export async function queueReports(userId: string): Promise<void> {
  const active = await db.job.findFirst({
    where: { userId, command: "reports", status: { in: ["Queued", "Running"] } },
    select: { id: true },
  });
  if (!active) await enqueueJob(userId, "reports");
}

/**
 * Cancel the user's background jobs so their own run goes first. A Queued one is
 * canceled now; a Running one is flagged, and its worker stops it at its next
 * heartbeat. Returns how many jobs were canceled or flagged.
 */
export async function cancelBackgroundJobs(userId: string): Promise<number> {
  const background = [...BACKGROUND_COMMANDS];
  const canceledQueued = await db.job.updateMany({
    where: { userId, command: { in: background }, status: "Queued" },
    data: { status: "Canceled", finishedAt: new Date() },
  });
  const flaggedRunning = await db.job.updateMany({
    where: { userId, command: { in: background }, status: "Running" },
    data: { cancelRequested: true },
  });
  return canceledQueued.count + flaggedRunning.count;
}

/**
 * A running job whose worker checked in this recently can still write. Workers check
 * in every 2 s (`HEARTBEAT_MS` in the worker), so a run quiet this long has lost its worker.
 */
export const LIVE_HEARTBEAT_MS = 30_000;

/**
 * Stop every job the user has, whatever the command, as `cancelBackgroundJobs` does
 * for background ones: a Queued job is canceled now, a Running one is flagged and its
 * worker stops it at its next heartbeat. Returns how many jobs were canceled or flagged.
 */
export async function stopUserJobs(userId: string, now: Date = new Date()): Promise<number> {
  const canceledQueued = await db.job.updateMany({
    where: { userId, status: "Queued" },
    data: { status: "Canceled", finishedAt: now },
  });
  const flaggedRunning = await db.job.updateMany({
    where: { userId, status: "Running" },
    data: { cancelRequested: true },
  });
  return canceledQueued.count + flaggedRunning.count;
}

/**
 * Whether the user has a Running job whose worker checked in within
 * LIVE_HEARTBEAT_MS of `now`, so it may still write files or rows.
 */
export async function hasLiveJob(userId: string, now: Date): Promise<boolean> {
  const live = await db.job.findFirst({
    where: {
      userId,
      status: "Running",
      heartbeatAt: { gt: new Date(now.getTime() - LIVE_HEARTBEAT_MS) },
    },
    select: { id: true },
  });
  return live !== null;
}

/**
 * Request cancellation of a user's job. A Queued job is canceled immediately; a
 * Running job is flagged so the owning worker kills the child at its next
 * heartbeat. Returns false when there's no matching non-terminal job.
 */
export async function requestCancelJob(userId: string, id: string): Promise<boolean> {
  const canceledQueued = await db.job.updateMany({
    where: { id, userId, status: "Queued" },
    data: { status: "Canceled", finishedAt: new Date() },
  });
  if (canceledQueued.count > 0) return true;

  const flaggedRunning = await db.job.updateMany({
    where: { id, userId, status: "Running" },
    data: { cancelRequested: true },
  });
  return flaggedRunning.count > 0;
}
