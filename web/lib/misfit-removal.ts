/**
 * Server-only. After the candidate saves their job preferences, delete the scanned jobs that no
 * longer fit them, so the list shows only matching jobs at once instead of after the next scan.
 */

import { removeMisfits } from "../../src/lib/preference-fit";
import type { Profile } from "../../src/lib/profile-store";

/**
 * True when a profile patch carries what a job is matched on: the roles and places wanted
 * (`matching`), or where the candidate lives and may work (`location`). A save of anything else
 * (a phone number, a headline) leaves the list alone.
 */
export function changesJobMatching(patch: unknown): boolean {
  if (!patch || typeof patch !== "object") return false;
  return "matching" in patch || "location" in patch;
}

/**
 * Deletes the scanned jobs that don't fit `profile`, which is what was read back after the save,
 * and returns how many went. Jobs the candidate added or acted on are never among them.
 *
 * A failure never fails the save, but is always logged (the user id and the reason only, never
 * profile data): the next scan or evaluation removes them anyway. A profile that couldn't be read
 * back (null) deletes nothing.
 */
export async function removeMisfitsAfterSave(
  userId: string,
  profile: Profile | null,
): Promise<number> {
  if (!profile) return 0;
  try {
    const result = await removeMisfits(userId, profile);
    return result.status === "ok" ? result.removed : 0;
  } catch (err) {
    console.error(
      `[preferences] could not remove the jobs that no longer fit for user ${userId}:`,
      err instanceof Error ? err.message : "unknown error",
    );
    return 0;
  }
}
