/**
 * What the profile page's Job preferences section sends when saved, and what its role and place
 * boxes open with. Pure, so tests can run a save without a browser.
 */
import type { MatchingPrefs } from "../../src/lib/profile-store";
import { setupsOf } from "../../src/lib/work-setups";
import { matchingSave, type MatchingDraft, type MatchingSave } from "./matching-save";
import {
  profileWorkSave,
  type ProfileWorkDraft,
  type StoredWork,
  type WorkProblem,
  type WorkSave,
} from "./work-save";

/** The boxes that decide which jobs a scan finds. */
export type RolesAndPlaces = Omit<MatchingDraft, "eligible">;

export interface PreferencesDraft {
  roles: RolesAndPlaces;
  work: ProfileWorkDraft;
}

export type PreferencesSave =
  | Extract<WorkSave, { ok: true }>
  | Extract<MatchingSave, { ok: false }>
  | WorkProblem;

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

/** The role and place boxes as they open for editing. */
export function openRolesAndPlaces(stored: Partial<MatchingPrefs> | undefined): RolesAndPlaces {
  return {
    titles: stored?.include_titles ?? [],
    // A save writes "Avoid these roles" to both lists, so together they are what was typed.
    avoid: [
      ...new Set([...(stored?.exclude_titles ?? []), ...(stored?.seniority_exclusions ?? [])]),
    ],
    setups: setupsOf(stored),
    locations: { value: stored?.preferred_locations ?? [], text: "" },
  };
}

function sameBoxes(a: RolesAndPlaces, b: RolesAndPlaces): boolean {
  const key = ({ titles, avoid, setups, locations }: RolesAndPlaces) =>
    JSON.stringify([titles, avoid, setups, locations.value, locations.text.trim()]);
  return key(a) === key(b);
}

/**
 * The `profile` part of the PATCH body, or the first box down the page to fix. `matching` is sent
 * only when a role or place box changed: a save rebuilds its lists from the titles, so sending it
 * with, say, a new salary could change which jobs match.
 */
export function preferencesSave(
  stored: StoredWork,
  { roles, work }: PreferencesDraft,
): PreferencesSave {
  const search = matchingSave({ ...roles, eligible: stored.matching?.eligible_locations ?? [] });
  if (!search.ok) return search;
  const rest = profileWorkSave(stored, work);
  if (!rest.ok || sameBoxes(roles, openRolesAndPlaces(stored.matching))) return rest;
  return { ok: true, profile: { ...rest.profile, matching: search.matching } };
}
