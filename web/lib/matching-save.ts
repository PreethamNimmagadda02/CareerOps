/**
 * The roles and places of the profile page's Job preferences section, as a save sends them
 * (`preferences-save.ts`). Pure, so tests can run a save without a browser.
 */
import type { MatchingPrefs } from "../../src/lib/profile-store";
import { buildMatchingPrefs } from "./matching-defaults";
import type { WorkSetup } from "./work-setup";

const PLACE_ERROR = "Enter a city or country.";

/** A box of places: its list, and what is typed in it but not added. */
export interface PlacesEdit {
  value: string[];
  text: string;
}

export interface MatchingDraft {
  titles: string[];
  avoid: string[];
  /** Remote, on site or either. */
  setup: WorkSetup;
  /** "Preferred locations". */
  locations: PlacesEdit;
  /** "Eligible work locations" saved before the box went: kept, so no remote role stops matching. */
  eligible: string[];
}

export type MatchingSave =
  | { ok: true; matching: MatchingPrefs }
  | { ok: false; box: "locations"; error: string };

/**
 * Why `text` can't be added as a place; null when it can, or is blank. Any name will do, since no
 * table lists every town: only text without a letter, like a postcode, is refused.
 */
export function placeError(text: string): string | null {
  return text.trim() === "" || /\p{L}/u.test(text) ? null : PLACE_ERROR;
}

/** The roles and places to save, with a place left in a box added; or the box to fix. */
export function matchingSave({
  titles,
  avoid,
  setup,
  locations,
  eligible,
}: MatchingDraft): MatchingSave {
  const error = placeError(locations.text);
  if (error !== null) return { ok: false, box: "locations", error };
  return {
    ok: true,
    // Drops blanks and repeats.
    matching: buildMatchingPrefs({
      titles,
      avoid,
      remoteOk: setup !== "on_site",
      remoteOnly: setup === "remote",
      locations: [...locations.value, locations.text],
      eligibleLocations: eligible,
    }),
  };
}
