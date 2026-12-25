/**
 * What the profile page's Job Matching section sends when saved. Pure, so tests can run a save
 * without a browser.
 */
import type { MatchingPrefs } from "../../src/lib/profile-store";
import { buildMatchingPrefs } from "./matching-defaults";

const PLACE_ERROR = "Enter a city or country.";

/** A box of places: its list, and what is typed in it but not added. */
export interface PlacesEdit {
  value: string[];
  text: string;
}

export interface MatchingDraft {
  titles: string[];
  avoid: string[];
  remoteOk: boolean;
  /** "Preferred locations". */
  locations: PlacesEdit;
  /** "Eligible work locations". */
  eligible: PlacesEdit;
}

export type MatchingSave =
  | { ok: true; matching: MatchingPrefs }
  | { ok: false; box: "locations" | "eligible"; error: string };

/**
 * Why `text` can't be added as a place; null when it can, or is blank. Any name will do, since no
 * table lists every town: only text without a letter, like a postcode, is refused.
 */
export function placeError(text: string): string | null {
  return text.trim() === "" || /\p{L}/u.test(text) ? null : PLACE_ERROR;
}

/** The section's preferences, with a place left in a box added; or the box to fix. */
export function matchingSave({
  titles,
  avoid,
  remoteOk,
  locations,
  eligible,
}: MatchingDraft): MatchingSave {
  for (const [box, { text }] of [
    ["locations", locations] as const,
    ["eligible", eligible] as const,
  ]) {
    const error = placeError(text);
    if (error !== null) return { ok: false, box, error };
  }
  return {
    ok: true,
    // Drops blanks and repeats.
    matching: buildMatchingPrefs({
      titles,
      avoid,
      remoteOk,
      locations: [...locations.value, locations.text],
      eligibleLocations: [...eligible.value, eligible.text],
    }),
  };
}
