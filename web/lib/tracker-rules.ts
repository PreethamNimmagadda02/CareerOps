import type { Application } from "./types";

/** Statuses past the point where a taken-down posting is worth flagging. */
const NO_CLOSED_NOTICE = ["responded", "interview", "offer", "discarded", "rejected"];

/** Statuses where an applied date would read as wrong: the job is back to not applied. */
const NO_APPLIED_LINE = ["evaluated", "skip"];

/** Verdicts strong enough to be worth asking someone for a referral. */
const REFERRAL_VERDICTS = ["APPLY_NOW", "APPLY_WITH_TWEAKS"];

/** Statuses past the point of asking for a referral: they've replied, or it's settled. */
const NO_REFERRAL = ["responded", "interview", "offer", "rejected", "discarded", "skip"];

/**
 * Whether to tell the candidate the employer took the posting down. Not once
 * they've heard back or are in a live process (responded, interview, offer),
 * or the job is already settled (discarded, rejected). Shared by the row line
 * and the panel so they agree.
 */
export function showsClosedNotice<T extends Pick<Application, "normStatus" | "postingClosedAt">>(
  app: T,
): app is T & { postingClosedAt: string } {
  return Boolean(app.postingClosedAt) && !NO_CLOSED_NOTICE.includes(app.normStatus);
}

/**
 * Whether to show "Applied {date}" on a row. Not on a job moved back to
 * Evaluated or SKIP. Display only: the stored date is left as it is.
 */
export function showsAppliedLine<T extends Pick<Application, "normStatus" | "appliedAt">>(
  app: T,
): app is T & { appliedAt: string } {
  return Boolean(app.appliedAt) && !NO_APPLIED_LINE.includes(app.normStatus);
}

/**
 * Whether to offer "Ask for a referral": a job graded high enough to be worth
 * it, and not yet past the point of asking.
 */
export function canAskForReferral(
  app: Pick<Application, "normStatus" | "recommendation">,
): boolean {
  return (
    Boolean(app.recommendation) &&
    REFERRAL_VERDICTS.includes(app.recommendation as string) &&
    !NO_REFERRAL.includes(app.normStatus)
  );
}
