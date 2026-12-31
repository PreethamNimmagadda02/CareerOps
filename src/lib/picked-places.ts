/**
 * The countries and regions behind the places a user picked, for the form that asks where they can
 * work and for the checks that read the answers: both must ask about the same countries.
 *
 * Pure: the browser imports this too.
 */
import { countryFromName } from "./geo/countries.js";
import { sovereignOf } from "./geo/free-movement.js";
import { placeInfo } from "./geo/places.js";
import { mentionedRegions, regionMembers } from "./geo/regions.js";

export interface PickedCountry {
  code: string;
  /** The picked places that brought it, as written, without one that names the country itself. */
  places: string[];
}

export interface PickedRegion {
  /** As picked: "europe". */
  name: string;
  members: string[];
}

/** A territory counts as its country: the same people may work in both. */
export const ownCountry = (code: string): string => sovereignOf(code) ?? code;

/**
 * Each country a picked place is in, once and in the order picked, and each region picked as a
 * whole. A place no table can put in one country brings neither.
 */
export function pickedPlaces(preferred: readonly string[] | undefined): {
  countries: PickedCountry[];
  regions: PickedRegion[];
} {
  const countries = new Map<string, string[]>();
  const regions = new Map<string, PickedRegion>();
  for (const entry of preferred ?? []) {
    // Places are stored in small letters, and "us" is a word to every other reader.
    const place = entry.trim().toLowerCase() === "us" ? "US" : entry;
    const named = [...new Set(placeInfo(place).namedCountries.map(ownCountry))];
    for (const code of named) {
      const places = countries.get(code) ?? [];
      if (countryFromName(entry) !== code) places.push(entry);
      countries.set(code, places);
    }
    if (named.length > 0) continue;
    const members = regionMembers(entry) ?? [...new Set(mentionedRegions(entry).flat())];
    const key = members.join();
    if (key !== "" && !regions.has(key)) regions.set(key, { name: entry, members });
  }
  return {
    countries: [...countries].map(([code, places]) => ({ code, places })),
    regions: [...regions.values()],
  };
}
