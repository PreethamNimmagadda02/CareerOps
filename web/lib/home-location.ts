/**
 * The Location in the personal details, which is where the home country comes from: what the
 * profile page and sign-up show for it, and what they and a new résumé save when it changes.
 *
 * Pure, with no Node or DOM API: client components import this file.
 */
import { countryName } from "../../src/lib/geo/countries";
import { countryOfAddress, movedTo } from "../../src/lib/home-country";
import type { LocationPrefs } from "../../src/lib/profile-store";
import { profileCountry } from "../../src/lib/user-locale";
import type { ResumeMode } from "./resume-merge";
import { answerRows, answersToSave, openAnswers } from "./right-to-work";
import type { StoredWork } from "./work-save";

type Prefs = Pick<StoredWork, "location" | "matching">;

/** The Location to show: an older profile may have only the city, or only the country. */
export const shownLocation = (stored: StoredWork | null | undefined): string =>
  stored?.candidate?.location || stored?.location?.city || stored?.location?.country || "";

/** What the form says under a Location in this country. */
export const homeNote = (country: string | null | undefined): string =>
  country
    ? `Your home country: ${country}.`
    : "Add your country, so we can hide jobs that rule you out.";

/**
 * The saved location, moved to `address`. An older visa status ("Citizen") is read against the home
 * country, so what it says today is saved as answers before that changes.
 */
function movedHome(stored: Prefs, address: string): Partial<LocationPrefs> {
  const location = movedTo(stored.location, address);
  const home = profileCountry(stored);
  const same = home !== null && countryName(home) === location.country;
  if (same || Array.isArray(stored.location?.sponsor_countries)) return location;
  const rows = answerRows(openAnswers(stored), stored.matching?.preferred_locations ?? []);
  return { ...location, ...answersToSave(rows) };
}

/** The parts to save with `address` in the Location box. The home moves only when it was changed. */
export function locationToSave(
  stored: StoredWork,
  address: string,
): Pick<StoredWork, "candidate" | "location"> {
  const location = address.trim();
  const candidate = { ...stored.candidate, location };
  return location === shownLocation(stored).trim()
    ? { candidate }
    : { candidate, location: movedHome(stored, location) };
}

/**
 * The saved profile, moved to the home of a résumé that replaces the one before. In the other modes
 * the merge does it: they fill a missing country, or take the résumé's.
 */
export function movedByResume<T extends (Prefs & { candidate?: { location?: string } }) | null>(
  saved: T,
  read: { candidate: { location: string }; location: { country: string } },
  mode: ResumeMode,
): T {
  if (!saved || mode !== "replace") return saved;
  const address = read.candidate.location;
  const home = countryOfAddress(read.location.country);
  if (!address || address === saved.candidate?.location || home === null) return saved;
  return { ...saved, location: movedHome(saved, home) };
}
