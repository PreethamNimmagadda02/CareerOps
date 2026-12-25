import { Prisma, type JobStatus, type TailoredResume } from "@prisma/client";

import { db } from "./db.js";
import { latestJobForTarget } from "./jobs.js";
import { TAILOR_ERRORS, type TailoredCv, type TailorStatus } from "./tailor.js";

/**
 * Where a tailored résumé stands, and how it moves between states:
 *
 *   (none) ─start─→ drafting ─tailor job─→ draft ─approve─→ rendering ─render job─→ ready
 *                      │                                        │
 *                      └───── job failed, or stuck ─→ failed ←──┘
 *
 *   From draft, ready or failed (`EDITABLE`: no job is working on the row):
 *     start again → drafting   (`startTailoring`; the draft is cleared)
 *     save edits  → draft      (`saveUserDraft` without approval)
 *     approve     → rendering  (`saveUserDraft` with approval)
 *
 * `pdfKey` is written only by `markTailorReady`, in the same transaction that
 * sets `Application.pdf` to ✅, and neither is ever cleared. So once a PDF is
 * stored it stays the user's to download in every state, as the last PDF until
 * the next render replaces it at the same key (P5-FW-I1).
 *
 * Every write is one `updateMany` whose `where` holds the user, the application
 * and the state the caller expects the row to be in. Two tabs, or a worker and a
 * browser, can race: the loser's write matches nothing and says so.
 *
 * The store saves what it's given. Client text reaches a stored draft only
 * through `mergeUserEdits` (src/lib/tailor.ts), which the route calls first.
 */

/** A row still drafting or rendering after this long, with no job to blame, is stuck. */
export const TAILOR_STUCK_MS = 600_000;

/** States a user can save a draft from: no job is working on the row. */
const EDITABLE: TailorStatus[] = ["draft", "ready", "failed"];

/** The columns the worker and the routes need from an application. */
export type OwnedApplication = {
  id: string;
  company: string;
  role: string;
  score: string;
  scoreNumeric: number | null;
  url: string | null;
  jdText: string | null;
  reportName: string;
};

/** The user's application, or null if it isn't theirs or doesn't exist. */
export async function getOwnedApplication(
  userId: string,
  applicationId: string,
): Promise<OwnedApplication | null> {
  return db.application.findFirst({
    where: { id: applicationId, userId },
    select: {
      id: true,
      company: true,
      role: true,
      score: true,
      scoreNumeric: true,
      url: true,
      jdText: true,
      reportName: true,
    },
  });
}

/** The application's location, trimmed, or null when unknown or not the user's. */
export async function getApplicationLocation(
  userId: string,
  applicationId: string,
): Promise<string | null> {
  const row = await db.application.findFirst({
    where: { id: applicationId, userId },
    select: { location: true },
  });
  return row?.location?.trim() || null;
}

export async function getTailoredResume(
  userId: string,
  applicationId: string,
): Promise<TailoredResume | null> {
  return db.tailoredResume.findFirst({ where: { userId, applicationId } });
}

/**
 * Begin tailoring: create a `drafting` row, or restart a finished one. Returns
 * "busy" if a draft or PDF is already being made. Resets `createdAt`, which means
 * "this draft was started at".
 *
 * Call `getOwnedApplication` first: this doesn't check the application is the
 * user's.
 */
export async function startTailoring(
  userId: string,
  applicationId: string,
  now: Date = new Date(),
): Promise<"started" | "busy"> {
  try {
    await db.tailoredResume.create({
      data: { userId, applicationId, status: "drafting", createdAt: now },
    });
    return "started";
  } catch (err) {
    // A row already exists. Anything else is a real failure.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }
  const { count } = await db.tailoredResume.updateMany({
    where: { userId, applicationId, status: { in: EDITABLE } },
    data: {
      status: "drafting",
      draft: Prisma.DbNull,
      error: null,
      approvedAt: null,
      createdAt: now,
    },
  });
  return count > 0 ? "started" : "busy";
}

/** The worker's verified draft: `drafting` → `draft`. False if the row had moved on. */
export async function saveTailorDraft(
  userId: string,
  applicationId: string,
  draft: TailoredCv,
): Promise<boolean> {
  const { count } = await db.tailoredResume.updateMany({
    where: { userId, applicationId, status: "drafting" },
    data: { draft: draft as unknown as Prisma.InputJsonValue, status: "draft", error: null },
  });
  return count > 0;
}

/**
 * The user's edits. With `approve`, the row goes to `rendering` and `approvedAt`
 * is stamped; without, it goes back to `draft`. "busy" if a job is working on the
 * row, or there's no row.
 */
export async function saveUserDraft(
  userId: string,
  applicationId: string,
  draft: TailoredCv,
  approve: boolean,
  now: Date = new Date(),
): Promise<"saved" | "busy"> {
  const json = draft as unknown as Prisma.InputJsonValue;
  const { count } = await db.tailoredResume.updateMany({
    where: { userId, applicationId, status: { in: EDITABLE } },
    data: approve
      ? { draft: json, status: "rendering", error: null, approvedAt: now }
      : { draft: json, status: "draft", error: null },
  });
  return count > 0 ? "saved" : "busy";
}

/** Fail the row, but only if it is still in `from`, the state the caller last saw. */
export async function markTailorFailed(
  userId: string,
  applicationId: string,
  error: string,
  from: TailorStatus,
): Promise<void> {
  await db.tailoredResume.updateMany({
    where: { userId, applicationId, status: from },
    data: { status: "failed", error },
  });
}

/**
 * The PDF is stored: `rendering` → `ready`, and the application's PDF column
 * becomes ✅, in one transaction. Returns whether the row was still `rendering`.
 *
 * The application is touched only when the row moved. A row leaves `rendering`
 * before its job ends only when `reconcileTailoredResume` failed it as stuck (the
 * user may then have edited it or tried again: `rendering` itself isn't
 * editable). This run's key isn't saved then, so on a row with no PDF yet a ✅
 * would count one the row doesn't offer. Setting both together keeps "With PDF"
 * and the row's download in step.
 */
export async function markTailorReady(
  userId: string,
  applicationId: string,
  pdfKey: string,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const { count } = await tx.tailoredResume.updateMany({
      where: { userId, applicationId, status: "rendering" },
      data: { status: "ready", pdfKey, error: null },
    });
    if (count === 0) return false;
    await tx.application.updateMany({
      where: { id: applicationId, userId },
      data: { pdf: "✅" },
    });
    return true;
  });
}

/**
 * The message to fail a row with, or null to leave it alone.
 *
 * Only `drafting` and `rendering` rows can be stuck. A job that's queued or
 * running isn't. One that failed or was canceled counts only if it finished after
 * the row last changed: `latestJobForTarget` can hand back a job from before a
 * "Try again", and that one says nothing about the fresh row. With no such job,
 * a row untouched for `TAILOR_STUCK_MS` is stuck.
 */
export function stuckMessage(
  row: { status: string; updatedAt: Date },
  job: { status: JobStatus; finishedAt: Date | null } | null,
  now: Date,
): string | null {
  if (!inProgress(row.status)) return null;
  if (job?.status === "Queued" || job?.status === "Running") return null;
  const finishedSinceRowChanged =
    job !== null &&
    (job.status === "Failed" || job.status === "Canceled") &&
    job.finishedAt !== null &&
    job.finishedAt > row.updatedAt;
  if (finishedSinceRowChanged) return TAILOR_ERRORS.stuck;
  return now.getTime() - row.updatedAt.getTime() > TAILOR_STUCK_MS ? TAILOR_ERRORS.stuck : null;
}

/**
 * The row, after failing it if it's stuck. Run when the row is read, so a job
 * that died without telling the row doesn't leave the screen spinning.
 */
export async function reconcileTailoredResume(
  userId: string,
  applicationId: string,
  now: Date = new Date(),
): Promise<TailoredResume | null> {
  const row = await getTailoredResume(userId, applicationId);
  if (!row || !inProgress(row.status)) return row;
  const job = await latestJobForTarget(userId, applicationId);
  const message = stuckMessage(row, job, now);
  if (message === null) return row;
  await markTailorFailed(userId, applicationId, message, row.status);
  return getTailoredResume(userId, applicationId);
}

function inProgress(status: string): status is "drafting" | "rendering" {
  return status === "drafting" || status === "rendering";
}
