/**
 * Pure eligibility helpers the dashboard sorts and filters with. Type-only
 * imports, so a client component can import this without pulling in the
 * database or the AWS SDK (`eligibility-view.ts` does).
 */

import type { Application } from "./types";

type HasEligibility = Pick<Application, "eligibility">;

/** True when the posting rules the candidate out: a verified quote and a need it can't meet. */
export function isBlocked(app: HasEligibility): boolean {
  return app.eligibility?.status === "blocked";
}

/** Sort comparator: blocked jobs after the rest. 0 unless exactly one of the two is blocked. */
export function blockedLast(a: HasEligibility, b: HasEligibility): number {
  return Number(isBlocked(a)) - Number(isBlocked(b));
}
