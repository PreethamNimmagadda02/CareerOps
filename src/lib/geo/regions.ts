/**
 * World regions ("EMEA", "DACH", "Latin America") and the countries in each.
 * Pure and synchronous: web client components import this file. The region member lists and
 * REGION_NAMES are computed at import, as the exported constants in the brief's interface
 * require; the lookup maps and the patterns `mentionsRegion` uses are built on first use.
 *
 * Membership is inclusive where it is debatable (Turkey in Europe, Egypt in the Middle East,
 * Russia in Asia): a wider region only adds matches, and never blocks someone who could get
 * the job.
 */
import { countryNameIndex } from "./countries.js";
import { nameKey, unicodeWordPattern } from "./fold.js";

export interface Region {
  /** English names and common spellings; matched in any case. */
  names: readonly string[];
  /** Acronyms that are also words; inside location text they count only in capitals. */
  capitalsOnly: readonly string[];
  /**
   * Acronyms that are common words in some language ("na" is "on" in Portuguese, Czech and
   * Polish): they count only in capitals everywhere, regionMembers included, and stay out of
   * REGION_NAMES.
   */
  capitalsEverywhere?: readonly string[];
  /** ISO alpha-2 codes, A–Z. */
  members: readonly string[];
}

/** Sorted, de-duplicated union of code lists. */
function union(...lists: ReadonlyArray<readonly string[]>): readonly string[] {
  return Object.freeze([...new Set(lists.flat())].sort());
}

function without(codes: readonly string[], removed: readonly string[]): readonly string[] {
  return codes.filter((code) => !removed.includes(code));
}

// prettier-ignore
const EU = [
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU",
  "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK",
];
const EEA = union(EU, ["IS", "LI", "NO"]);
/** Every European country and territory outside the EEA, transcontinental ones included. */
// prettier-ignore
const EUROPE = union(EEA, [
  "AD", "AL", "AM", "AX", "AZ", "BA", "BY", "CH", "FO", "GB", "GE", "GG", "GI", "GL",
  "IM", "JE", "KZ", "MC", "MD", "ME", "MK", "RS", "RU", "SJ", "SM", "TR", "UA", "VA",
]);
// prettier-ignore
const MIDDLE_EAST = [
  "AE", "BH", "CY", "EG", "IL", "IQ", "IR", "JO", "KW", "LB", "OM", "PS", "QA", "SA",
  "SY", "TR", "YE",
];
/** The African members of MENA. */
const MENA_AFRICA = ["DJ", "DZ", "EH", "LY", "MA", "MR", "SD", "TN"];
/** The 54 African UN members, plus Western Sahara, Réunion, Mayotte and Saint Helena. */
// prettier-ignore
const AFRICA = [
  "AO", "BF", "BI", "BJ", "BW", "CD", "CF", "CG", "CI", "CM", "CV", "DJ", "DZ", "EG",
  "EH", "ER", "ET", "GA", "GH", "GM", "GN", "GQ", "GW", "KE", "KM", "LR", "LS", "LY",
  "MA", "MG", "ML", "MR", "MU", "MW", "MZ", "NA", "NE", "NG", "RE", "RW", "SC", "SD",
  "SH", "SL", "SN", "SO", "SS", "ST", "SZ", "TD", "TG", "TN", "TZ", "UG", "YT", "ZA",
  "ZM", "ZW",
];
// prettier-ignore
const SOUTHEAST_ASIA = [
  "BN", "ID", "KH", "LA", "MM", "MY", "PH", "SG", "TH", "TL", "VN",
];
/** East, South, Central and West Asia, Southeast Asia, and Russia. */
// prettier-ignore
const ASIA = union(SOUTHEAST_ASIA, [
  "AE", "AF", "AM", "AZ", "BD", "BH", "BT", "CN", "CY", "GE", "HK", "IL", "IN", "IQ",
  "IR", "JO", "JP", "KG", "KP", "KR", "KW", "KZ", "LB", "LK", "MN", "MO", "MV", "NP",
  "OM", "PK", "PS", "QA", "RU", "SA", "SY", "TJ", "TM", "TR", "TW", "UZ", "YE",
]);
// prettier-ignore
const OCEANIA = [
  "AS", "AU", "CC", "CK", "CX", "FJ", "FM", "GU", "HM", "KI", "MH", "MP", "NC", "NF",
  "NR", "NU", "NZ", "PF", "PG", "PN", "PW", "SB", "TK", "TO", "TV", "UM", "VU", "WF",
  "WS",
];
const CENTRAL_AMERICA = ["BZ", "CR", "GT", "HN", "NI", "PA", "SV"];
// prettier-ignore
const CARIBBEAN = [
  "AG", "AI", "AW", "BB", "BL", "BQ", "BS", "CU", "CW", "DM", "DO", "GD", "GP", "HT",
  "JM", "KN", "KY", "LC", "MF", "MQ", "MS", "PR", "SX", "TC", "TT", "VC", "VG", "VI",
];
/** The UN geoscheme reading: the northern countries plus Central America and the Caribbean. */
const NORTH_AMERICA = union(["BM", "CA", "GL", "MX", "PM", "US"], CENTRAL_AMERICA, CARIBBEAN);
// prettier-ignore
const SOUTH_AMERICA = [
  "AR", "BO", "BR", "CL", "CO", "EC", "FK", "GF", "GS", "GY", "PE", "PY", "SR", "UY",
  "VE",
];
const LATAM = union(["MX"], CENTRAL_AMERICA, CARIBBEAN, SOUTH_AMERICA);

export const REGIONS: readonly Region[] = [
  { names: ["Europe"], capitalsOnly: [], members: EUROPE },
  { names: ["European Union"], capitalsOnly: ["EU"], members: union(EU) },
  { names: ["EEA", "European Economic Area"], capitalsOnly: [], members: EEA },
  {
    names: ["EMEA", "Europe, Middle East and Africa"],
    capitalsOnly: [],
    members: union(EUROPE, MIDDLE_EAST, AFRICA),
  },
  {
    names: ["APAC", "Asia Pacific", "Asia-Pacific", "APJ"],
    capitalsOnly: [],
    // Overlaps EMEA on purpose (AM, AZ, GE, KZ, RU): being inclusive only ever adds matches.
    members: union(without(ASIA, MIDDLE_EAST), OCEANIA),
  },
  { names: ["Asia"], capitalsOnly: [], members: ASIA },
  {
    names: [
      "LATAM",
      "Latin America",
      "Latinoamérica",
      "América Latina",
      "Latin America and the Caribbean",
    ],
    capitalsOnly: [],
    members: LATAM,
  },
  {
    names: ["South America", "Sudamérica", "América del Sur", "América do Sul"],
    capitalsOnly: [],
    members: union(SOUTH_AMERICA),
  },
  {
    names: ["Central America", "Centroamérica", "América Central"],
    capitalsOnly: [],
    members: union(CENTRAL_AMERICA),
  },
  { names: ["Caribbean", "Caribe"], capitalsOnly: [], members: union(CARIBBEAN) },
  // "NA" in capitals is North America; Namibia is named in full ("N/A" and "na" are words).
  {
    names: ["North America"],
    capitalsOnly: ["NAMER"],
    capitalsEverywhere: ["NA"],
    members: union(NORTH_AMERICA),
  },
  // A US region, listed so "New England" never reads as England.
  { names: ["New England"], capitalsOnly: [], members: union(["US"]) },
  { names: ["Americas"], capitalsOnly: ["AMER"], members: union(NORTH_AMERICA, LATAM) },
  { names: ["Africa"], capitalsOnly: [], members: union(AFRICA) },
  { names: ["Middle East"], capitalsOnly: [], members: union(MIDDLE_EAST) },
  {
    names: ["Middle East and North Africa"],
    capitalsOnly: ["MENA"],
    members: union(MIDDLE_EAST, MENA_AFRICA),
  },
  {
    names: ["GCC", "Gulf Cooperation Council"],
    capitalsOnly: [],
    members: union(["AE", "BH", "KW", "OM", "QA", "SA"]),
  },
  { names: ["Oceania"], capitalsOnly: [], members: union(OCEANIA) },
  { names: ["Australia and New Zealand"], capitalsOnly: ["ANZ"], members: union(["AU", "NZ"]) },
  { names: [], capitalsOnly: ["DACH"], members: union(["AT", "CH", "DE"]) },
  {
    names: ["Nordics", "Nordic", "Nordic countries", "Norden"],
    capitalsOnly: [],
    members: union(["AX", "DK", "FI", "FO", "GL", "IS", "NO", "SE", "SJ"]),
  },
  {
    names: ["Scandinavia"],
    capitalsOnly: [],
    members: union(["DK", "FI", "FO", "IS", "NO", "SE"]),
  },
  { names: ["Benelux"], capitalsOnly: [], members: union(["BE", "LU", "NL"]) },
  {
    names: ["Central and Eastern Europe", "Eastern Europe"],
    capitalsOnly: ["CEE"],
    // prettier-ignore
    members: union([
      "AL", "AM", "AZ", "BA", "BG", "BY", "CZ", "EE", "GE", "HR", "HU", "LT", "LV", "MD",
      "ME", "MK", "PL", "RO", "RS", "RU", "SI", "SK", "UA",
    ]),
  },
  { names: ["Baltics", "Baltic states"], capitalsOnly: [], members: union(["EE", "LT", "LV"]) },
  {
    names: ["Southeast Asia", "South East Asia", "South-East Asia", "ASEAN"],
    capitalsOnly: ["SEA"],
    members: union(SOUTHEAST_ASIA),
  },
];

/** nameKey of every name and capitalsOnly acronym; none starts with "the ". */
export const REGION_NAMES: readonly string[] = Object.freeze([
  ...new Set(REGIONS.flatMap((region) => [...region.names, ...region.capitalsOnly].map(nameKey))),
]);

let regionIndex: ReadonlyMap<string, Region> | undefined;
let capitalsIndex: ReadonlyMap<string, Region> | undefined;
let regionNamePattern: RegExp | undefined;
let regionHolderPattern: RegExp | undefined;
let regionAcronymPattern: RegExp | undefined;

/** The key a region name is looked up under: "&" read as "and", a leading "the" dropped. */
function regionKey(text: string): string {
  return nameKey(text.replace(/&/g, " and ")).replace(/^the /, "");
}

/**
 * Whole-text, any case, a leading "the" ignored; a new A–Z array, or null. A capitalsEverywhere
 * acronym matches only as written ("NA", not "na").
 */
export function regionMembers(name: string): string[] | null {
  regionIndex ??= new Map(
    REGIONS.flatMap((region) =>
      [...region.names, ...region.capitalsOnly].map((text): [string, Region] => [
        nameKey(text),
        region,
      ]),
    ),
  );
  capitalsIndex ??= new Map(
    REGIONS.flatMap((region) =>
      (region.capitalsEverywhere ?? []).map((acronym): [string, Region] => [acronym, region]),
    ),
  );
  const region = capitalsIndex.get(name.trim()) ?? regionIndex.get(regionKey(name));
  return region === undefined ? null : [...region.members];
}

/** Matches a region name, as a whole word, in text written as `nameKey` writes it. Built on first use. */
function regionNames(): RegExp {
  regionNamePattern ??= unicodeWordPattern(REGIONS.flatMap((region) => region.names.map(nameKey)));
  return regionNamePattern;
}

/**
 * Matches, globally, the country names that hold a region name ("south africa", "caribbean
 * netherlands"): a region word there is part of a country, not a region. Built on first use.
 */
function regionHolders(): RegExp {
  if (regionHolderPattern !== undefined) return regionHolderPattern;
  const names = regionNames();
  const holders = [...countryNameIndex().keys()].filter(
    (key) => names.test(key) && regionMembers(key) === null,
  );
  regionHolderPattern = new RegExp(unicodeWordPattern(holders).source, "gu");
  return regionHolderPattern;
}

/**
 * Matches a region acronym written in capitals ("SEA", "EU", "NA") as a whole word, in the text as
 * written: one fence pair around the group. Built on first use.
 */
function regionAcronyms(): RegExp {
  if (regionAcronymPattern !== undefined) return regionAcronymPattern;
  const acronyms = REGIONS.flatMap((region) => [
    ...region.capitalsOnly,
    ...(region.capitalsEverywhere ?? []),
  ]).sort((a, b) => b.length - a.length);
  regionAcronymPattern = new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])(?:${acronyms.join("|")})(?![\\p{L}\\p{M}\\p{N}])`,
    "u",
  );
  return regionAcronymPattern;
}

/** The members of each region the text holds, by `mentionsRegion`'s rules: one list per region. */
export function mentionedRegions(text: string): string[][] {
  if (!mentionsRegion(text)) return [];
  const everywhere = (pattern: RegExp, within: string): string[] =>
    [...within.matchAll(new RegExp(pattern.source, "gu"))].map((match) => match[0]);
  const names = [
    ...everywhere(regionAcronyms(), text),
    ...everywhere(regionNames(), nameKey(text).replace(regionHolders(), " ")),
  ];
  return [...new Set(names)].flatMap((name) => {
    const members = regionMembers(name);
    return members === null ? [] : [members];
  });
}

/**
 * True when the text holds, as whole words, a region name (any case) or a region acronym written in
 * capitals. A region word inside a country's name is no region ("South Africa", "Caribbean
 * Netherlands").
 */
export function mentionsRegion(text: string): boolean {
  if (typeof text !== "string" || text.trim() === "") return false;
  if (regionAcronyms().test(text)) return true;
  return regionNames().test(nameKey(text).replace(regionHolders(), " "));
}
