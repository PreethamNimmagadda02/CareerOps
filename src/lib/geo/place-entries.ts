/**
 * Turns a location as a résumé writes it ("Austin, TX 78701") into the entries a list of preferred
 * places stores ("Austin", "Texas"). A two-letter code is stored as the state or country it stands
 * for, because as a word it would match other text: "on", "de", "or".
 * Pure and synchronous: web client components import this file.
 */
import { CITY_CODES, citiesNamed, CODES_OF_CITIES_ABROAD } from "./cities.js";
import { COUNTRY_CODES, countryFromName, countryName } from "./countries.js";
import { nameKey } from "./fold.js";
import { namedSubdivisions, type PlaceInfo, placeInfo, unpinnedCountries } from "./places.js";
import { regionMembers } from "./regions.js";
import {
  SUBDIVISIONS,
  subdivisionCountriesForCode,
  subdivisionId,
  subdivisionIdForCode,
  subdivisionsNamed,
} from "./subdivisions.js";
import { PLACE_FILLER_WORDS } from "../world-words.js";

/** A part that is only a two-letter code, with or without a postcode: "TX", "ny 11201". */
const CODE_PART = /^([a-z]{2})(?:\s+\d[\d-]*)?$/i;

/**
 * US territories, whose code job boards write as a state's ("Ponce, PR"). The tables read most of
 * their towns as no place, so the code is kept beside the name.
 */
const US_TERRITORY_CODES: ReadonlySet<string> = new Set(["AS", "GU", "MP", "PR", "VI"]);

let fillerWords: ReadonlySet<string> | undefined;

/** True when the text says how the work is done, not where: "Remote", "Hybrid", "On-site". */
function isWorkStyle(text: string): boolean {
  fillerWords ??= new Set(PLACE_FILLER_WORDS);
  const filler = fillerWords;
  return (
    placeInfo(text).remote ||
    nameKey(text)
      .split(" ")
      .every((word) => filler.has(word))
  );
}

/** True when the text alone is a country's or region's name: "Germany", "UK", "EU". */
function isCountryOrRegion(text: string): boolean {
  return countryFromName(text) !== null || regionMembers(text) !== null;
}

/**
 * True for a two-letter code, in any case, that isn't a name people write for a country or region
 * ("us", "uk", "eu"). "DE" and "CA" are codes: each is a country's and a state's.
 */
export function isBareCode(text: string): boolean {
  const code = text.trim();
  // Lower case, since the country names also hold every ISO code in capitals.
  return /^[a-z]{2}$/i.test(code) && !isCountryOrRegion(code.toLowerCase());
}

/**
 * The town an entry lists before its state or country when no table knows it: "Nashik" for
 * "Nashik, India", "Naples" for "Naples, FL". Null for a known city, a state, a country, a code and
 * "Remote, India".
 */
export function unknownTown(entry: string, info: PlaceInfo = placeInfo(entry)): string | null {
  const comma = entry.indexOf(",");
  const town = entry.slice(0, comma).trim();
  if (comma < 0 || nameKey(town) === "" || info.cities.length > 0) return null;
  const known = isCountryOrRegion(town) || isBareCode(town) || subdivisionsNamed(town).length > 0;
  return known || isWorkStyle(town) ? null : town;
}

/** The ISO code of the country a text names, by its name or by its code ("DE", "IN"). */
function countryOf(text: string): string | null {
  const code = text.trim().toUpperCase();
  return countryFromName(text) ?? (COUNTRY_CODES.includes(code) ? code : null);
}

/** The two-letter code a part of a location is, in capitals: "TX" for "tx 78701"; else null. */
function codeOf(part: string): string | null {
  const code = CODE_PART.exec(part)?.[1];
  return code !== undefined && isBareCode(code) ? code.toUpperCase() : null;
}

/** True for a code in capitals that is both a country's and a state's: "DE", "IN", "CO". */
function isCountryAndState(code: string): boolean {
  return COUNTRY_CODES.includes(code) && subdivisionCountriesForCode(code).length > 0;
}

/**
 * The code typed after a town no table knows, when it may be a country's or a state's: "DE" for
 * "ulm, de". Null when the code or the town leaves no doubt ("dublin, oh", "berlin, de").
 */
export function openCode(entry: string): string | null {
  const [town = "", part = "", ...more] = entry.split(",");
  const code = codeOf(part.trim());
  if (code === null || more.length > 0 || !isCountryAndState(code)) return null;
  return citiesNamed(town).length > 0 ? null : code;
}

/**
 * A listed place with the codes after its first comma in capitals, as the place tables read them.
 * Typed places are stored in lower case, and "dublin, oh" would otherwise be Dublin in Ireland. An
 * open code stays as it is, since in capitals it would read as the US state's.
 */
export function withCodesInCapitals(entry: string): string {
  if (openCode(entry) !== null) return entry;
  const [lead = "", ...rest] = entry.split(",");
  return [
    lead,
    ...rest.map((part) => (codeOf(part.trim()) === null ? part : part.toUpperCase())),
  ].join(",");
}

/** An entry's last two letters, as a code after a space, a comma or "(": "MI" in "Milano (MI)". */
const LAST_CODE = /[\s,(]([a-z]{2})\)?$/i;

/** What comes between a city and its code. The lookbehind keeps a long run of spaces linear. */
const BEFORE_CODE = /(?<![\s,(])[\s,(]+$/;

/** A listed city with its own local code, read as that city. */
export interface CityByCode {
  /** The city as an entry of its own: "Milan, Italy" for "milano, mi", "roma" for "roma, rm". */
  readonly entry: string;
  /** The city's country, when the code settled it; null when the code means nothing anywhere. */
  readonly country: string | null;
  /** The code is also a US state's, so a US town may be meant: "milan, mi". */
  readonly mayBeUs: boolean;
}

/**
 * The city a user's entry names with its own local code: "milano, mi", "Torino (TO)". A code that
 * the tables read as another place counts only for the cities in `CODES_OF_CITIES_ABROAD`; a code
 * that is no state's or country's ("roma, rm") leaves any known city as it is without it. Null for
 * every other entry: "dublin, oh", "london, on", "santiago, es".
 */
function cityBesideCode(text: string): CityByCode | null {
  const last = LAST_CODE.exec(text);
  if (last?.[1] === undefined || !isBareCode(last[1])) return null;
  const code = last[1].toUpperCase();
  const town = text.slice(0, last.index + 1).replace(BEFORE_CODE, "");
  const named = citiesNamed(town);
  const own = CODES_OF_CITIES_ABROAD[code]?.find(
    (key) => named.some((city) => city.key === key) || key.startsWith(`${nameKey(town)}|`),
  );
  if (own !== undefined) {
    const country = own.slice(own.lastIndexOf("|") + 1);
    const name = named.find((city) => city.key === own)?.names[0] ?? town;
    return {
      entry: `${name}, ${countryName(country)}`,
      country,
      mayBeUs: subdivisionIdForCode("US", code) !== undefined,
    };
  }
  const meansNothing =
    subdivisionCountriesForCode(code).length === 0 &&
    !COUNTRY_CODES.includes(code) &&
    !Object.hasOwn(CITY_CODES, code);
  return meansNothing && named.length > 0 ? { entry: town, country: null, mayBeUs: false } : null;
}

/**
 * `cityBesideCode` for a whole entry, which may end with the city's country: "milano, mi, italia"
 * is Milan and never the town in Michigan. Null when the country isn't the city's.
 */
export function cityByOwnCode(entry: string): CityByCode | null {
  const text = entry.trim();
  const comma = text.lastIndexOf(",");
  const country = comma < 0 ? null : countryFromName(text.slice(comma + 1));
  if (country === null) return cityBesideCode(text);
  const city = cityBesideCode(text.slice(0, comma).trim());
  if (city === null) return null;
  if (city.country !== null) return city.country === country ? { ...city, mayBeUs: false } : null;
  const isThere = citiesNamed(city.entry).some((each) => each.key.endsWith(`|${country}`));
  return isThere
    ? { entry: `${city.entry}, ${countryName(country)}`, country, mayBeUs: false }
    : null;
}

/** What to store for a state so that it reads as that state and nothing else. */
function subdivisionEntry(id: string): string | null {
  const record = SUBDIVISIONS.find((each) => subdivisionId(each) === id);
  const name = record?.names[0];
  if (record === undefined || name === undefined) return null;
  const isOnly = (each: string): boolean =>
    subdivisionsNamed(each).length === 1 &&
    citiesNamed(each).length === 0 &&
    !isCountryOrRegion(each) &&
    namedSubdivisions(placeInfo(each)).includes(id);
  const own = record.names.find(isOnly);
  if (own !== undefined) return own;
  // "Georgia" alone is the country, and "Punjab" is in two; a city-state is its city ("Berlin").
  return citiesNamed(name).length > 0 ? name : `${name}, ${countryName(record.country)}`;
}

/** The entries for a code read as `country`'s state, or as `country` itself; null when it's neither. */
function entriesIn(country: string, code: string): string[] | null {
  const id = subdivisionIdForCode(country, code);
  const state = id === undefined ? null : subdivisionEntry(id);
  // Alone in a job's location "LA" reads as Los Angeles, so Louisiana keeps its code too.
  if (state !== null) return Object.hasOwn(CITY_CODES, code) ? [state, code] : [state];
  if (code !== country) return null;
  return US_TERRITORY_CODES.has(code) ? [countryName(code), code] : [countryName(code)];
}

/**
 * What a two-letter code stands for, as entries to store. The text it is in decides first when it
 * names a known city, then the `home` country, then the text alone. A code that could be several
 * places, such as a country and a state ("Ulm, DE"), stays a code, which the matcher reads in
 * capitals only. One that is none is dropped.
 */
function entriesForCode(code: string, info: PlaceInfo, home: string | null): string[] {
  const inText = info.namedCountries.flatMap((country) => entriesIn(country, code) ?? []);
  if (info.cities.length > 0 && inText.length > 0) return inText;

  const isTerritory = US_TERRITORY_CODES.has(code);
  if (home !== null) {
    const atHome = entriesIn(home, code);
    if (atHome !== null) return atHome;
    if (home === "US" && isTerritory) return entriesIn(code, code) ?? [];
  }
  if (home === null && info.cities.length === 0 && isCountryAndState(code)) return [code];
  // With no country given, a territory's name would read as a country that isn't the US.
  const isOnlyTerritory = home === null && isTerritory && info.namedCountries.includes(code);
  if (inText.length > 0 && !isOnlyTerritory) return inText;

  const means = subdivisionCountriesForCode(code).length > 0 || COUNTRY_CODES.includes(code);
  const open = home === null && (info.cities.length === 0 || unpinnedCountries(info).length > 0);
  return means && open ? [code] : [];
}

/**
 * The entries to store for a location written with commas: "Austin, TX" → ["Austin", "Texas"],
 * "Munich, DE" → ["Munich", "Germany"], "Bengaluru, Karnataka, India" → its three parts. `country`
 * is the country the profile gives, which settles a code the text leaves open ("Ontario, CA").
 */
export function placeEntries(location: string | undefined, country?: string): string[] {
  const parts = (location ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 1);
  if (!parts.some((part) => codeOf(part) !== null)) return parts;

  const info = placeInfo(parts.map((part) => codeOf(part) ?? part).join(", "));
  const written = parts
    .map((part) => (codeOf(part) === null ? countryFromName(part) : null))
    .filter((each) => each !== null);
  const home = written[0] ?? countryOf(country ?? "");
  return parts.flatMap((part, at) => {
    const code = codeOf(part);
    if (code === null) return [part];
    const city = at === 0 && Object.hasOwn(CITY_CODES, code) ? CITY_CODES[code] : undefined;
    if (city !== undefined && info.cities.includes(city)) return [city.slice(0, city.indexOf("|"))];
    return entriesForCode(code, info, home);
  });
}

/** The entry to store for a country field: its name, or the name its ISO code stands for ("IN"). */
export function countryEntry(country: string | undefined): string | undefined {
  const code = countryOf(country ?? "");
  return country !== undefined && code !== null && isBareCode(country)
    ? countryName(code)
    : country;
}
