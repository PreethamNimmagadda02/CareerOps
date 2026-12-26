// When to nudge the user to follow up on an application. Pure on purpose (no
// imports), so client components can use it without pulling in the database.

export const FOLLOW_UP_FIRST_DAYS = 7;
export const FOLLOW_UP_REPEAT_DAYS = 7;
export const FOLLOW_UP_MAX_NUDGES = 2;

export interface FollowUpInput {
  /** AppStatus name, e.g. "Applied". */
  status: string;
  appliedAt: string | Date | null;
  lastFollowUpAt: string | Date | null;
  postingClosedAt: string | Date | null;
}

export interface FollowUpState {
  due: boolean;
  nudge: 1 | 2 | null;
  message: string | null;
  dueSince: Date | null;
}

const DAY_MS = 86_400_000;

const NOT_DUE: FollowUpState = Object.freeze({
  due: false,
  nudge: null,
  message: null,
  dueSince: null,
});

const MESSAGES = {
  1: "No reply after a week. A short, polite follow-up is worth sending.",
  2: "Still no reply. One last follow-up is reasonable; after that, put your energy elsewhere.",
} as const;

function toDate(value: string | Date | null): Date | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function followUpState(input: FollowUpInput, now: Date): FollowUpState {
  if (input.status !== "Applied") return NOT_DUE;

  const appliedAt = toDate(input.appliedAt);
  if (!appliedAt) return NOT_DUE;
  if (toDate(input.postingClosedAt)) return NOT_DUE;

  // A follow-up recorded before the current application date belongs to an
  // earlier application and doesn't count.
  const lastFollowUpAt = toDate(input.lastFollowUpAt);
  const counted = lastFollowUpAt !== null && lastFollowUpAt.getTime() >= appliedAt.getTime();

  const base = counted ? lastFollowUpAt : appliedAt;
  const dueSince = new Date(
    base.getTime() + (counted ? FOLLOW_UP_REPEAT_DAYS : FOLLOW_UP_FIRST_DAYS) * DAY_MS,
  );
  const cutoff = new Date(
    appliedAt.getTime() +
      (FOLLOW_UP_FIRST_DAYS +
        FOLLOW_UP_REPEAT_DAYS * (FOLLOW_UP_MAX_NUDGES - 1) +
        FOLLOW_UP_REPEAT_DAYS) *
        DAY_MS,
  );

  if (now.getTime() < dueSince.getTime() || now.getTime() >= cutoff.getTime()) return NOT_DUE;

  const nudge = counted ? 2 : 1;
  return { due: true, nudge, message: MESSAGES[nudge], dueSince };
}
