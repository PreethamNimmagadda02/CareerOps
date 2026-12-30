/**
 * The places the profile page's location boxes suggest: every country, the regions and states the
 * job matcher knows, and the cities of `places-data.json` (GeoNames, https://www.geonames.org,
 * CC BY 4.0). For the server only: the data is far too big for the page's bundle.
 *
 * A pick is written the way `src/lib/matching.ts` reads best: "Pune, India", and "Austin, TX" in
 * the US. The state or province is only shown, except for a smaller city of the same name in the
 * same country, which nothing else tells apart.
 */
import { CITIES, citiesNamed } from "../../../src/lib/geo/cities";
import {
  COUNTRY_CODES,
  COUNTRY_NAME_ALIASES,
  countryFromName,
  countryName,
} from "../../../src/lib/geo/countries";
import { SUBDIVISIONS } from "../../../src/lib/geo/subdivisions";
import { hasWord, MAX_SHOWN, searchKey, type Option } from "./match";
import data from "./places-data.json";

interface Place extends Omit<Option, "also"> {
  kind: "country" | "region" | "state" | "city";
  country: string | null;
  /** People in thousands, for a city. The others get a number that ranks them among cities. */
  weight: number;
  /** Its own names: in English, and those the job matcher reads. */
  names: string[];
  /** Other names people type, which count for less: "Tumakuru" for Tumkur. */
  also: string[];
  /** Its region, country and codes, for "austin tx" and "london, canada". */
  area: string;
  /** Whether the job matcher takes the city's name for another place (`isTakenForAnother`). */
  mistaken?: boolean;
}

const COUNTRY_WEIGHT = 20_000;
const REGION_WEIGHT = 5_000;
const STATE_WEIGHT = 1_000;
/** How much nearer a place in the user's own country counts. */
const HOME = 6;

/** Regions the matcher reads, each covering its countries whole, with other names for it. */
const REGIONS: ReadonlyArray<[name: string, also?: string]> = [
  ["Europe"],
  ["European Union", "EU"],
  ["EMEA", "Europe, Middle East and Africa"],
  ["DACH", "Germany, Austria and Switzerland"],
  ["Nordics", "Nordic countries"],
  ["Scandinavia"],
  ["Benelux"],
  ["Baltics", "Baltic states"],
  ["Eastern Europe", "CEE"],
  ["Asia"],
  ["APAC", "Asia Pacific"],
  ["Southeast Asia", "ASEAN|SEA"],
  ["Middle East"],
  ["MENA", "Middle East and North Africa"],
  ["GCC", "Gulf"],
  ["Africa"],
  ["North America", "NAMER"],
  ["Latin America", "LATAM"],
  ["South America"],
  ["Central America"],
  ["Caribbean"],
  ["Oceania"],
];

const REGION_KEYS = new Set(REGIONS.map(([name]) => searchKey(name)));

/** States that share their name with a bigger city, so the plain name finds the city's jobs. */
const NAMED_AFTER_CITY = new Set(["New York", "Washington"]);

const ALSO_CODES: Readonly<Record<string, string>> = { US: "USA|America", GB: "UK|Britain" };

/** Every state and region name the matcher reads, with the countries that have one. */
const areaCountries = new Map<string, string[]>();
for (const { country, names } of SUBDIVISIONS) {
  for (const name of names.map(searchKey)) {
    areaCountries.set(name, [...(areaCountries.get(name) ?? []), country]);
  }
}

/**
 * Whether the matcher reads the city's name as somewhere else: Armenia in Colombia, Victoria in the
 * Seychelles, Asia in the Philippines, or two letters that are a state's code. A search for it
 * would find that place's jobs, so it isn't offered as one. A US state's code settles it, and so does the
 * matcher's own table of cities, which has the Victoria in Canada.
 */
function isTakenForAnother(name: string, country: string): boolean {
  if (country === "US" || citiesNamed(name).some((city) => city.country === country)) return false;
  const key = searchKey(name);
  const named = countryFromName(name);
  return (
    key.length < 3 ||
    (named !== null && named !== country) ||
    REGION_KEYS.has(key) ||
    (areaCountries.has(key) && !areaCountries.get(key)?.includes(country))
  );
}

function make(
  place: Omit<Place, "names" | "also" | "area" | "weight">,
  weight: number,
  names: readonly string[],
  area: readonly string[],
  also: readonly string[] = [],
): Place {
  const keys = (list: readonly string[]) => [...new Set(list.map(searchKey))].filter(Boolean);
  return {
    ...place,
    weight,
    names: keys(names),
    also: keys(also),
    area: searchKey(area.join(" ")),
  };
}

function countries(): Place[] {
  const aliases = new Map<string, string[]>();
  for (const [alias, code] of Object.entries(COUNTRY_NAME_ALIASES)) {
    aliases.set(code, [...(aliases.get(code) ?? []), alias]);
  }
  return COUNTRY_CODES.map((code) =>
    make(
      { kind: "country", country: code, value: countryName(code), detail: "Country" },
      COUNTRY_WEIGHT,
      [countryName(code), ...(ALSO_CODES[code]?.split("|") ?? [])],
      [code],
      aliases.get(code),
    ),
  );
}

function regions(): Place[] {
  return REGIONS.map(([name, also]) =>
    make(
      { kind: "region", country: null, value: name, detail: also?.split("|")[0] ?? "Region" },
      REGION_WEIGHT,
      [name, ...(also?.split("|") ?? [])],
      [],
    ),
  );
}

function states(): Place[] {
  return SUBDIVISIONS.flatMap(({ country, names, codes }) => {
    const name = names[0] ?? "";
    if (NAMED_AFTER_CITY.has(name)) return [];
    const value = `${name}, ${countryName(country)}`;
    const part = make(
      { kind: "state", country, value, label: name, detail: countryName(country) },
      STATE_WEIGHT,
      names,
      [countryName(country), country, ...codes],
    );
    return [part];
  });
}

function cities(): Place[] {
  const taken = new Set<string>();
  const used = new Set<string>();
  const listed = data.cities.split("\n").flatMap((line): Place[] => {
    const [name = "", country = "", region = "0", size = "1", state = "", also = ""] =
      line.split("|");
    const inCountry = countryName(country);
    // Singapore, Monaco, Luxembourg: the country says it.
    if (searchKey(name) === searchKey(inCountry)) return [];
    const regionName = data.regions[Number(region)] ?? "";
    const id = `${searchKey(name)}|${country}`;
    const first = !taken.has(id);
    taken.add(id);
    // The matcher's own table knows other names ("Bombay", "München") for the biggest one.
    const known = first ? citiesNamed(name).find((city) => city.country === country) : undefined;
    if (known) used.add(known.key);
    const value = state
      ? `${name}, ${state}`
      : [name, first ? "" : regionName, inCountry].filter(Boolean).join(", ");
    const detail = [regionName === name ? "" : regionName, inCountry].filter(Boolean).join(", ");
    return [
      make(
        {
          kind: "city",
          country,
          value,
          label: name,
          detail,
          mistaken: isTakenForAnother(name, country),
        },
        Number(size),
        [name, ...(known?.names ?? [])],
        [regionName, state, inCountry, country, ALSO_CODES[country] ?? ""],
        also.split(","),
      ),
    ];
  });
  // Cities the matcher knows and GeoNames lists under another name, or not at all.
  // US ones are there under a longer name, and need a state's code.
  const others = CITIES.filter((city) => !used.has(city.key) && city.country !== "US");
  const missing = others.map((city) => {
    const [name = ""] = city.names;
    const inCountry = countryName(city.country);
    return make(
      {
        kind: "city",
        country: city.country,
        value: `${name}, ${inCountry}`,
        label: name,
        detail: inCountry,
      },
      100,
      city.names,
      [inCountry, city.country, ALSO_CODES[city.country] ?? ""],
    );
  });
  return [...listed, ...missing.filter((city) => city.label !== countryName(city.country ?? ""))];
}

/**
 * Where the built places are kept. Not in this module: Next gives web/instrumentation.ts, which
 * builds them when the server starts, a copy of it that isn't the routes' copy.
 */
const kept = globalThis as { careerOpsPlaces?: readonly Place[] };

/** Every place, biggest first; built once per server. */
export function allPlaces(): readonly Place[] {
  kept.careerOpsPlaces ??= [
    ...countries().sort((a, b) => a.value.localeCompare(b.value, "en")),
    ...regions(),
    ...states(),
    ...cities(),
  ].sort((a, b) => b.weight - a.weight);
  return kept.careerOpsPlaces;
}

/** How well one name fits what was typed: 12 is the whole name, 0 not at all. */
function nameFit(name: string, area: string, typed: string, head: string, tail: string[]): number {
  if (name === typed) return 12;
  if (name.startsWith(typed)) return 1;
  // "austin tx", "london canada": the city, then words of where it is.
  if (typed.startsWith(`${name} `)) {
    const rest = typed.slice(name.length + 1).split(" ");
    return rest.every((word) => hasWord(area, word)) ? 8 : 0;
  }
  // "san fran, cal": what is before the comma starts the name.
  if (tail.length > 0 && name.startsWith(head) && tail.every((word) => hasWord(area, word))) {
    return 1;
  }
  return hasWord(name, typed) ? 0.1 : 0;
}

/**
 * How well a place fits, by its best name; another name for it counts a tenth. `starts` is whether
 * what was typed is the start of one of them, and not a word inside.
 */
function fit(
  { names, also, area }: Place,
  typed: string,
  head: string,
  tail: string[],
): { how: number; starts: boolean } {
  let how = 0;
  let best = 0;
  for (const name of names) {
    const own = nameFit(name, area, typed, head, tail);
    [how, best] = [Math.max(how, own), Math.max(best, own)];
  }
  for (const name of also) {
    const other = nameFit(name, area, typed, head, tail);
    [how, best] = [Math.max(how, other / 10), Math.max(best, other)];
  }
  return { how, starts: best >= 1 };
}

export interface PlaceSearch {
  /** The user's own country, by name or code: its places come first. */
  near?: string | null;
  /** Only where a person lives or worked: no "Europe", and no state on its own. */
  homes?: boolean;
}

/**
 * The places `text` finds, likeliest first: the name in any language the tables know, then where
 * it is, then size. A blank text gives the user's own country and its biggest cities, or every
 * country when we don't know theirs.
 */
export function findPlaces(text: string, { near, homes = false }: PlaceSearch = {}): Option[] {
  const home = near ? (countryFromName(near) ?? null) : null;
  const usable = allPlaces().filter(({ kind, mistaken }) =>
    homes ? kind === "city" || kind === "country" : !mistaken,
  );
  const shown = (found: ReadonlyArray<{ place: Place; starts?: boolean }>): Option[] => {
    // Two towns of one name in one region are written the same: the bigger one stands for both.
    const seen = new Set<string>();
    return found
      .filter(({ place: { value } }) => !seen.has(value) && seen.add(value))
      .slice(0, MAX_SHOWN)
      .map(({ place: { value, label, detail }, starts }) => ({
        value,
        ...(label !== undefined && label !== value ? { label } : {}),
        ...(detail !== undefined ? { detail } : {}),
        ...(starts ? { starts } : {}),
      }));
  };

  const typed = searchKey(text);
  if (typed === "") {
    if (text.trim() !== "") return [];
    return shown(
      usable
        .filter(({ kind, country }) => (home ? country === home : kind === "country"))
        .map((place) => ({ place })),
    );
  }
  const [head = "", ...after] = text.split(",");
  const start = searchKey(head);
  const tail = start === "" ? [] : searchKey(after.join(" ")).split(" ").filter(Boolean);
  // The country's name in any language, or its code.
  const named = countryFromName(text);
  return shown(
    usable
      .flatMap((place) => {
        const isNamed = place.kind === "country" && place.country === named;
        const { how, starts } = isNamed
          ? { how: 12, starts: true }
          : fit(place, typed, start, tail);
        const closer = home !== null && place.country === home ? HOME : 1;
        return how > 0 ? [{ place, starts, score: how * place.weight * closer }] : [];
      })
      .sort((a, b) => b.score - a.score),
  );
}
