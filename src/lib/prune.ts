import { AppStatus } from "@prisma/client";

/** Statuses that mean the candidate is, or was, in play on the job. */
const ACTIVE_STATUSES: AppStatus[] = [
  AppStatus.Applied,
  AppStatus.Responded,
  AppStatus.Interview,
  AppStatus.Offer,
  AppStatus.Rejected,
];

/**
 * The rows a scan may delete once their posting is gone: ones the candidate
 * hasn't touched.
 *
 * - Applied, Responded, Interview, Offer and Rejected rows are always kept.
 * - Jobs added by hand (or with no URL) weren't sourced from the corpus, so
 *   there's no posting to compare them with.
 * - Rows holding the candidate's own notes or pasted description are kept:
 *   deleting the row would delete what they wrote.
 * - Rows the candidate acted on through the tracker are kept: one with an
 *   applied date, or with any logged event (such as "Mark as closed", which
 *   sets Discarded). Deleting the row would delete its history with it.
 * - Rows with a tailored résumé (draft or PDF) are kept: deleting the row would
 *   delete the résumé the candidate reviewed.
 */
export function pruneableApplicationsWhere(userId: string) {
  return {
    userId,
    status: { notIn: ACTIVE_STATUSES },
    manual: false,
    notes: null,
    jdText: null,
    appliedAt: null,
    events: { none: {} },
    tailoredResume: { is: null },
  };
}
