/**
 * What the profile page's Job preferences section sends when saved, and what its role boxes open
 * with. Pure, so tests can run a save without a browser.
 */
import type { MatchingPrefs } from "../../src/lib/profile-store";
import { buildMatchingPrefs } from "./matching-defaults";
import {
  openWhere,
  pickedIn,
  profileWorkSave,
  type ProfileWorkDraft,
  type StoredWork,
  type WhereDraft,
  type WorkSave,
} from "./work-save";

export interface Roles {
  titles: string[];
  avoid: string[];
}

export interface PreferencesDraft {
  roles: Roles;
  work: ProfileWorkDraft;
}

/**
 * What the "Saved" message adds when the new preferences deleted scanned jobs that no longer fit
 * them; "" when none went. It starts with a space, to follow the sentence before it.
 */
export function removedJobsNote(removed: unknown): string {
  if (typeof removed !== "number" || !Number.isInteger(removed) || removed < 1) return "";
  return removed === 1
    ? " Removed 1 scanned job that no longer fits."
    : ` Removed ${removed} scanned jobs that no longer fit.`;
}

/** The role boxes as they open for editing. */
export function openRoles(stored: Partial<MatchingPrefs> | undefined): Roles {
  return {
    titles: stored?.include_titles ?? [],
    // A save writes "Avoid these roles" to both lists, so together they are what was typed.
    avoid: [
      ...new Set([...(stored?.exclude_titles ?? []), ...(stored?.seniority_exclusions ?? [])]),
    ],
  };
}

/** The boxes that decide which jobs a scan finds, to tell whether any changed. */
const searchKey = ({ titles, avoid }: Roles, where: WhereDraft): string =>
  JSON.stringify([titles, avoid, where.setups, pickedIn(where)]);

/**
 * The `profile` part of the PATCH body, or the first box down the page to fix. `matching` is sent
 * only when a role, a place or a work setup changed: a save rebuilds its lists from the titles, so
 * sending it with, say, a new salary could change which jobs match.
 */
export function preferencesSave(stored: StoredWork, { roles, work }: PreferencesDraft): WorkSave {
  const saved = profileWorkSave(stored, work);
  const before = searchKey(openRoles(stored.matching), openWhere(stored));
  if (!saved.ok || searchKey(roles, work.where) === before) return saved;
  const matching = buildMatchingPrefs({
    ...roles,
    setups: work.where.setups,
    locations: pickedIn(work.where),
    // Saved before the box went: kept, so no remote role stops matching.
    eligibleLocations: stored.matching?.eligible_locations,
  });
  return { ok: true, profile: { ...saved.profile, matching } };
}
