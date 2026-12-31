/**
 * One user's whole account: delete it, or export it as one JSON file.
 *
 * Deleting runs fixed steps one after another, and every step is safe to repeat.
 * The `User` row goes last because the session depends on it: if a step fails, the
 * user is still signed in and can press "Delete my account" again, and the retry
 * repeats every step (the finished ones are no-ops). Removing the row cascades to
 * the user's profile, CV, `Account`, `Application` (with its events and tailored
 * résumés) and `Job` rows. Shared tables (`Posting`, `Portal`, `EmployerSponsorship`) are never
 * touched.
 *
 * Imports Prisma and the AWS SDK: server code only.
 */
import type { Application, ApplicationEvent, Job, TailoredResume, User } from "@prisma/client";

import { setAlertsEnabled } from "./alerts.js";
import { BRAND } from "./brand.js";
import { type CV, getCV } from "./cv-store.js";
import { db } from "./db.js";
import { hasLiveJob, stopUserJobs } from "./jobs.js";
import { deleteUserObjects, listUserObjects } from "./minio.js";
import { getStoredProfile, type Profile } from "./profile-store.js";

/** How long a delete waits for the user's running jobs to stop. */
export const DELETE_WAIT_MS = 15_000;
/** How often it checks on them while it waits. */
export const DELETE_POLL_MS = 1_000;

/** What the account routes say when something stops them. */
export const ACCOUNT_ERRORS = {
  confirm: "Type DELETE to confirm.",
  busy: "A run is still stopping. Try again in a minute.",
  deleteFailed: "Deleting stopped part-way. Try again: it picks up where it stopped.",
  exportFailed: "Couldn't put your data together. Try again.",
  tooMany: "Please wait a few seconds and try again.",
  notFound: "Account not found",
} as const;

export interface DeleteAccountOptions {
  waitMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Refuse a missing or odd user id before touching anything. Prisma drops a filter
 * whose value is undefined, so `{ id: undefined }` would match every user, and
 * `RegExp.test(undefined)` tests the string "undefined", hence the type check.
 */
function assertSafeUserId(userId: unknown): asserts userId is string {
  if (typeof userId !== "string" || !/^[A-Za-z0-9_-]+$/.test(userId)) {
    throw new Error("Unsafe user id");
  }
}

/**
 * Delete everything CareerOps keeps about one user, in this order:
 *
 * 1. turn automatic matching off, so the shared scan queues no new refresh for them;
 * 2. stop their jobs, and wait up to `waitMs` for every running one with a live
 *    heartbeat to stop. A run still going could write files after they are deleted,
 *    so if one is still going after the wait, nothing is deleted and this returns
 *    `"busy"`. A run whose worker crashed can't write and doesn't block. After the
 *    wait, stop their jobs again, which cancels one queued from another tab meanwhile;
 * 3. delete every stored file, old versions included;
 * 4. delete the `User` row, and with it everything the database holds about them
 *    (`deleteMany`, so a row that is already gone is not an error).
 *
 * Throws `Error("Unsafe user id")` before any step unless the id is only letters,
 * digits, `_` and `-`. Throws if a step fails, leaving the `User` row in place so the
 * call can be retried. A failed attempt leaves automatic matching off.
 */
export async function deleteAccount(
  userId: string,
  opts: DeleteAccountOptions = {},
): Promise<"deleted" | "busy"> {
  assertSafeUserId(userId);
  const {
    waitMs = DELETE_WAIT_MS,
    pollMs = DELETE_POLL_MS,
    sleep = wait,
    now = () => new Date(),
  } = opts;

  await setAlertsEnabled(userId, false);
  await stopUserJobs(userId, now());

  // A fixed number of checks rather than reading the clock, so a fake `sleep`
  // that returns at once still ends the wait.
  const checks = pollMs > 0 ? 1 + Math.floor(waitMs / pollMs) : 1;
  for (let i = 1; await hasLiveJob(userId, now()); i++) {
    if (i >= checks) return "busy";
    await sleep(pollMs);
  }
  await stopUserJobs(userId, now());

  await deleteUserObjects(userId);
  await db.user.deleteMany({ where: { id: userId } });
  return "deleted";
}

/** The export's `about` line: what is in the file and what is left out. */
export const EXPORT_ABOUT = `Everything ${BRAND.name} keeps about you. Your résumé, AI reports and tailored résumé PDFs are listed under storedFiles by name, not included: download them in ${BRAND.name}. Sign-in tokens, run logs and the job text kept for a report still to be written are left out.`;

export interface AccountExport {
  format: "careerops-export";
  version: 1;
  exportedAt: string;
  about: string;
  account: User;
  signInMethods: { provider: string; type: string; providerAccountId: string }[];
  profile: Profile | null;
  cv: CV | null;
  applications: Omit<Application, "scoredText">[];
  applicationEvents: ApplicationEvent[];
  tailoredResumes: TailoredResume[];
  jobs: Omit<Job, "log">[];
  storedFiles: string[];
}

/**
 * Everything CareerOps keeps about one user, or null when there is no such account.
 * Sign-in tokens and job logs are never read, and stored files are listed by key,
 * not included. Throws `Error("Unsafe user id")` before reading anything for an id
 * `deleteAccount` would refuse.
 */
export async function exportAccount(userId: string, now: Date): Promise<AccountExport | null> {
  assertSafeUserId(userId);
  const account = await db.user.findUnique({ where: { id: userId } });
  if (!account) return null;

  // Events and tailored résumés carry their own userId, and are also checked
  // through their application, so a row can only come from this user's applications.
  const [
    signInMethods,
    profile,
    cv,
    applications,
    applicationEvents,
    tailoredResumes,
    jobs,
    storedFiles,
  ] = await Promise.all([
    db.account.findMany({
      where: { userId },
      select: { provider: true, type: true, providerAccountId: true },
    }),
    getStoredProfile(userId),
    getCV(userId),
    db.application.findMany({
      where: { userId },
      // The employer's text, kept only until the report is written from it.
      omit: { scoredText: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db.applicationEvent.findMany({
      where: { userId, application: { userId } },
      orderBy: [{ at: "asc" }, { id: "asc" }],
    }),
    db.tailoredResume.findMany({
      where: { userId, application: { userId } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    db.job.findMany({
      where: { userId },
      omit: { log: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    listUserObjects(userId),
  ]);

  return {
    format: "careerops-export",
    version: 1,
    exportedAt: now.toISOString(),
    about: EXPORT_ABOUT,
    account,
    signInMethods,
    profile,
    cv,
    applications,
    applicationEvents,
    tailoredResumes,
    jobs,
    storedFiles,
  };
}

/** "careerops-data-2026-12-23.json": the product's name and the UTC date of `now`. */
export function exportFilename(now: Date): string {
  return `${BRAND.slug}-data-${now.toISOString().slice(0, 10)}.json`;
}
