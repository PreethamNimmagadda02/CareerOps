/**
 * Pure eligibility helpers the dashboard sorts and filters with. Type-only
 * imports, so a client component can import this without pulling in the
 * database or the AWS SDK (`eligibility-view.ts` does).
 */

import type { Application } from "./types";

type HasEligibility = Pick<Application, "eligibility">;
type HasEligibilityAndStatus = Pick<Application, "eligibility" | "normStatus">;

/**
 * Statuses that mean the candidate has applied: Applied and everything after it
 * in the dashboard's status groups. Mirrors `APPLIED_OR_LATER` in `tracker.ts`,
 * which is server-only.
 */
const APPLIED_OR_LATER: readonly string[] = ["applied", "responded", "interview", "offer"];

/** True when the posting rules the candidate out: a verified quote and a need it can't meet. */
export function isBlocked(app: HasEligibility): boolean {
  return app.eligibility?.status === "blocked";
}

/** True once the candidate has applied (Applied, Responded, Interview or Offer). */
export function isAppliedOrLater(app: Pick<Application, "normStatus">): boolean {
  return APPLIED_OR_LATER.includes(app.normStatus);
}

/**
 * Blocked and not yet applied to: the only jobs "Hide jobs I can't get" hides
 * and the sort moves down. A job already applied to stays where it is.
 */
export function isBlockedUnapplied(app: HasEligibilityAndStatus): boolean {
  return isBlocked(app) && !isAppliedOrLater(app);
}

/**
 * Sort comparator: blocked jobs not yet applied to after the rest. 0 unless
 * exactly one of the two is such a job.
 */
export function blockedLast(a: HasEligibilityAndStatus, b: HasEligibilityAndStatus): number {
  return Number(isBlockedUnapplied(a)) - Number(isBlockedUnapplied(b));
}
