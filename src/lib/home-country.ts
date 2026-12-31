/**
 * The country the user lives in, read from the Location in their personal details. The form used to
 * ask for it a second time, and the two could disagree. Everything that needs it reads
 * `location.country`: a changed Location moves it (`movedTo`), and a profile without one gets it when
 * it is read (`withHome`).
 *
 * Pure: the profile page uses it too.
 */
import { countryFromName, countryName } from "./geo/countries.js";
import { placeInfo } from "./geo/places.js";
import type { LocationPrefs } from "./profile-store.js";
import { profileCountry } from "./user-locale.js";
import { homeCountries } from "./work-rights.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** ISO code of the one country an address names, itself or through a city; null for none or several. */
function countryCodeOf(address: string): string | null {
  // It knows the placeholders ("Not specified", "NA", "Remote").
  if (homeCountries(address).length === 0) return null;
  const named = placeInfo(address).namedCountries;
  return countryFromName(address) ?? (named.length === 1 ? (named[0] ?? null) : null);
}

/** The one country an address names: "India" for "Hyderabad, India"; null for none or several. */
export function countryOfAddress(address: unknown): string | null {
  const code = countryCodeOf(text(address));
  return code === null ? null : countryName(code);
}

/**
 * A profile with a missing `location.country` read from its Location, or else from its city. One
 * they gave is never replaced here: a bare "Birmingham" may be in either of two countries. It
 * changes when the Location does (`movedTo`).
 */
export function withHome<T extends object>(profile: T): T {
  const { candidate, location } = profile as { candidate?: unknown; location?: unknown };
  if (!isRecord(candidate) || (location !== undefined && !isRecord(location))) return profile;
  // The second also knows a bare code ("IN"), which the first takes for Indiana.
  if (homeCountries(text(location?.country)).length > 0 || profileCountry({ location })) {
    return profile;
  }
  const country = countryOfAddress(text(candidate.location).trim() || text(location?.city));
  return country === null ? profile : { ...profile, location: { ...location, country } };
}

/**
 * The home country a résumé gives, from its address and the country read beside it. The second
 * settles a bare city ("Birmingham"), but not an address that names another ("Berlin, Germany").
 */
export function resumeHome(address: string, country: string): string {
  const code = profileCountry({ location: { country } });
  const beside = code === null ? country : countryName(code);
  return countryOfAddress(`${address}, ${beside}`) ?? countryOfAddress(address) ?? beside;
}

/** The location to save with a Location the user changed: its country, or none when it names none. */
export function movedTo(
  location: Partial<LocationPrefs> | undefined,
  address: string,
): Partial<LocationPrefs> {
  return { ...location, country: countryOfAddress(address) ?? "", city: "" };
}
