/**
 * The country the user lives in, read from the Location in their personal details. The form used to
 * ask for it a second time, and the two could disagree. Everything that needs it reads
 * `location.country`, so a profile gets it there when it is read (`withHome`).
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
 * A profile whose `location.country` is the one its Location names. A saved country that holds it
 * already stays as written, and so does any when the Location names none, or more than one.
 */
export function withHome<T extends object>(profile: T): T {
  const { candidate, location } = profile as { candidate?: unknown; location?: unknown };
  if (!isRecord(candidate) || (location !== undefined && !isRecord(location))) return profile;
  const code = countryCodeOf(text(candidate.location));
  if (code === null) return profile;
  const homes = homeCountries(text(location?.country));
  // The second also knows a bare code ("IN"), which the first takes for Indiana.
  if (homes.includes(code) || profileCountry({ location }) === code) return profile;
  // A city saved beside another country is in that one.
  const moved = homes.length > 0 ? { city: "" } : {};
  return { ...profile, location: { ...location, ...moved, country: countryName(code) } };
}

/** The location to save with a Location the user changed: its country, or none when it names none. */
export function movedTo(
  location: Partial<LocationPrefs> | undefined,
  address: string,
): Partial<LocationPrefs> {
  return { ...location, country: countryOfAddress(address) ?? "", city: "" };
}
