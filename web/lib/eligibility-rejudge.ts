/**
 * Server-only. After the candidate's profile is saved, bring every stored
 * eligibility status and score in line with it, so the "Hide jobs I can't get"
 * filter and the order of the list match what the profile now says. Used by each
 * route that writes the profile.
 */

import type { CV } from "../../src/lib/cv-store";
import type { Profile } from "../../src/lib/profile-store";
import { rejudgeJobs } from "../../src/lib/tracker";

/**
 * `profile` is what was read back after the save, and `cv` what the same request read:
 * its years of work count, and its languages when the profile lists none. A failure never fails the
 * save, but is always logged (the user id and the reason only, never profile data).
 *
 * A profile that couldn't be read back (null) skips the re-judge: judged as "unknown",
 * every stored "blocked" would become "check" (under E-D8 a sponsorship block judged
 * for an unknown need is a "check").
 */
export async function rejudgeAfterProfileSave(
  userId: string,
  profile: Profile | null,
  cv: CV | null,
): Promise<void> {
  if (!profile) {
    console.error(
      `[eligibility] profile not re-read after save, skipping re-judge for user ${userId}`,
    );
    return;
  }
  try {
    await rejudgeJobs(userId, profile, cv);
  } catch (err) {
    console.error(
      `[eligibility] could not re-judge jobs for user ${userId}:`,
      err instanceof Error ? err.message : "unknown error",
    );
  }
}
