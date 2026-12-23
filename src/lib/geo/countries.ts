/**
 * Countries: ISO codes, English names, names in 40 languages, aliases and demonyms.
 * Pure and synchronous: web client components import this file. Only literal data exists at
 * import; the lookup maps are built on first use.
 */
import { PLACE_FILLER_WORDS, REMOTE_WORDS, WORLDWIDE_WORDS } from "../world-words.js";
import { DEMONYMS } from "./demonyms.js";
import { foldText, nameKey } from "./fold.js";

/**
 * The 249 officially assigned ISO 3166-1 alpha-2 codes, A–Z, as a literal frozen array.
 * Left out: deprecated codes Intl still names (UK, DD, YU, BU), the exceptionally reserved codes
 * (AC, CP, CQ, DG, EA, IC, TA), and user-assigned and grouping codes (XK, EU, UN, ZZ, …).
 */
// prettier-ignore
export const COUNTRY_CODES: readonly string[] = Object.freeze([
  "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX",
  "AZ", "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ",
  "BR", "BS", "BT", "BV", "BW", "BY", "BZ", "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK",
  "CL", "CM", "CN", "CO", "CR", "CU", "CV", "CW", "CX", "CY", "CZ", "DE", "DJ", "DK", "DM",
  "DO", "DZ", "EC", "EE", "EG", "EH", "ER", "ES", "ET", "FI", "FJ", "FK", "FM", "FO", "FR",
  "GA", "GB", "GD", "GE", "GF", "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS",
  "GT", "GU", "GW", "GY", "HK", "HM", "HN", "HR", "HT", "HU", "ID", "IE", "IL", "IM", "IN",
  "IO", "IQ", "IR", "IS", "IT", "JE", "JM", "JO", "JP", "KE", "KG", "KH", "KI", "KM", "KN",
  "KP", "KR", "KW", "KY", "KZ", "LA", "LB", "LC", "LI", "LK", "LR", "LS", "LT", "LU", "LV",
  "LY", "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK", "ML", "MM", "MN", "MO", "MP", "MQ",
  "MR", "MS", "MT", "MU", "MV", "MW", "MX", "MY", "MZ", "NA", "NC", "NE", "NF", "NG", "NI",
  "NL", "NO", "NP", "NR", "NU", "NZ", "OM", "PA", "PE", "PF", "PG", "PH", "PK", "PL", "PM",
  "PN", "PR", "PS", "PT", "PW", "PY", "QA", "RE", "RO", "RS", "RU", "RW", "SA", "SB", "SC",
  "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS", "ST", "SV",
  "SX", "SY", "SZ", "TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO", "TR",
  "TT", "TV", "TW", "TZ", "UA", "UG", "UM", "US", "UY", "UZ", "VA", "VC", "VE", "VG", "VI",
  "VN", "VU", "WF", "WS", "YE", "YT", "ZA", "ZM", "ZW",
]);

/** The 18 alpha-3 codes job boards use, → alpha-2. */
export const ALPHA3_CODES: Readonly<Record<string, string>> = {
  USA: "US",
  GBR: "GB",
  IND: "IN",
  DEU: "DE",
  FRA: "FR",
  CAN: "CA",
  AUS: "AU",
  NLD: "NL",
  ESP: "ES",
  BRA: "BR",
  MEX: "MX",
  SGP: "SG",
  IRL: "IE",
  ARE: "AE",
  POL: "PL",
  ISR: "IL",
  JPN: "JP",
  CHN: "CN",
};

/**
 * Aliases as written in English ("USA", "U.K.", "Holland", "Korea, Republic of", …) → alpha-2.
 * Includes the ISO and World Bank forms job boards list ("Korea, Republic of", "Lao PDR").
 * There is no alias "us": `countryFromName` reads a lower-case "us" only when nothing but filler
 * words is left around it.
 */
export const COUNTRY_NAME_ALIASES: Readonly<Record<string, string>> = {
  // United States
  USA: "US",
  "U.S.": "US",
  "U.S.A.": "US",
  "United States of America": "US",
  America: "US",
  "United States Minor Outlying Islands": "UM",
  "Virgin Islands, U.S.": "VI",
  // United Kingdom
  UK: "GB",
  "U.K.": "GB",
  "Great Britain": "GB",
  Britain: "GB",
  England: "GB",
  Scotland: "GB",
  Wales: "GB",
  "Northern Ireland": "GB",
  "United Kingdom of Great Britain and Northern Ireland": "GB",
  "Virgin Islands, British": "VG",
  "Falkland Islands (Malvinas)": "FK",
  "Saint Helena, Ascension and Tristan da Cunha": "SH",
  // Europe
  Holland: "NL",
  "The Netherlands": "NL",
  "Netherlands (Kingdom of the)": "NL",
  "Bonaire, Sint Eustatius and Saba": "BQ",
  "Sint Maarten (Dutch part)": "SX",
  "Saint Martin (French part)": "MF",
  "Czech Republic": "CZ",
  "Slovak Republic": "SK",
  "Republic of Ireland": "IE",
  "Russian Federation": "RU",
  "Moldova, Republic of": "MD",
  Macedonia: "MK",
  Turkey: "TR",
  "Holy See": "VA",
  Vatican: "VA",
  // Middle East
  UAE: "AE",
  "U.A.E.": "AE",
  KSA: "SA",
  "Iran, Islamic Republic of": "IR",
  "Syrian Arab Republic": "SY",
  Palestine: "PS",
  "State of Palestine": "PS",
  "Palestine, State of": "PS",
  // Asia
  "South Korea": "KR",
  Korea: "KR",
  "Republic of Korea": "KR",
  "Korea, Republic of": "KR",
  "North Korea": "KP",
  DPRK: "KP",
  "Democratic People's Republic of Korea": "KP",
  "Korea, Democratic People's Republic of": "KP",
  "Mainland China": "CN",
  PRC: "CN",
  "People's Republic of China": "CN",
  "Hong Kong": "HK",
  "Hong Kong SAR": "HK",
  Macau: "MO",
  Macao: "MO",
  "Macao SAR": "MO",
  "Taiwan, Province of China": "TW",
  "Viet Nam": "VN",
  "Lao People's Democratic Republic": "LA",
  "Lao PDR": "LA",
  Burma: "MM",
  "Brunei Darussalam": "BN",
  "East Timor": "TL",
  "Kyrgyz Republic": "KG",
  // Africa
  "Ivory Coast": "CI",
  "Cabo Verde": "CV",
  Swaziland: "SZ",
  "The Gambia": "GM",
  "Tanzania, United Republic of": "TZ",
  "United Republic of Tanzania": "TZ",
  "Democratic Republic of the Congo": "CD",
  "Congo, The Democratic Republic of the": "CD",
  "DR Congo": "CD",
  DRC: "CD",
  "Republic of the Congo": "CG",
  // Americas
  "The Bahamas": "BS",
  "Venezuela, Bolivarian Republic of": "VE",
  "Bolivia, Plurinational State of": "BO",
  // Oceania
  "Micronesia, Federated States of": "FM",
  "Federated States of Micronesia": "FM",
};

/** The languages Intl names countries in for `countryNameIndex`. */
export const NAME_LOCALES: readonly string[] = [
  "en",
  "de",
  "fr",
  "es",
  "pt",
  "it",
  "nl",
  "sv",
  "da",
  "nb",
  "fi",
  "pl",
  "cs",
  "sk",
  "hu",
  "ro",
  "tr",
  "ru",
  "uk",
  "bg",
  "el",
  "he",
  "ar",
  "fa",
  "hi",
  "bn",
  "ta",
  "te",
  "mr",
  "ur",
  "id",
  "ms",
  "vi",
  "th",
  "zh",
  "zh-Hant",
  "ja",
  "ko",
  "fil",
  "ca",
];

/**
 * Names other languages give a country that, read in English, mean something else: an English
 * word ("Island" is Iceland in German), a place elsewhere ("Granada" is Grenada in Spanish,
 * "Salvador" El Salvador in French, "Columbia" Colombia in Romanian), or a name English uses
 * for two countries ("Congo").
 */
const OTHER_LANGUAGE_STOP_LIST: readonly string[] = [
  "island",
  "granada",
  "salvador",
  "guadalupe",
  "columbia",
  "norfolk",
  "san martin",
  "santa elena",
  "congo",
];

/** Short forms read as a country, in any case, when nothing but filler words is left around them. */
const WHOLE_TEXT_SHORT_FORMS: Readonly<Record<string, string>> = {
  us: "US",
  usa: "US",
  uk: "GB",
  uae: "AE",
  ksa: "SA",
};

/**
 * A short name in Latin, Cyrillic or Greek letters can read as an English word ("Man", "Sec",
 * "Sip"), so those need 4 characters. Names in other scripts (독일, ไทย, مصر, 日本) need 2.
 */
const LATIN_CYRILLIC_OR_GREEK = /[\p{scx=Latin}\p{scx=Cyrillic}\p{scx=Greek}]/u;
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const ASCII_CAPITALS = /^[A-Z]{2,3}$/;

let codeSet: ReadonlySet<string> | undefined;
let englishNames: Intl.DisplayNames | undefined;
let nameIndex: ReadonlyMap<string, string> | undefined;
let noiseWords: ReadonlySet<string> | undefined;
let demonymIndex: ReadonlyMap<string, string> | undefined;

function countryCodeSet(): ReadonlySet<string> {
  codeSet ??= new Set(COUNTRY_CODES);
  return codeSet;
}

function regionNames(locale: string): Intl.DisplayNames {
  return new Intl.DisplayNames([locale], { type: "region", fallback: "none" });
}

/** Intl's English name ("Germany", "Côte d’Ivoire", "Türkiye"); the input unchanged when it isn't in COUNTRY_CODES. Case-insensitive. */
export function countryName(code: string): string {
  const upper = code.toUpperCase();
  if (!countryCodeSet().has(upper)) return code;
  englishNames ??= regionNames("en");
  return englishNames.of(upper) ?? code;
}

/**
 * The keys a name is indexed under: the name as given, without any "(…)" part, with "&" as
 * "and", and (in English) "St." as "Saint", in every combination. So "St. Kitts & Nevis" also
 * gives "Saint Kitts and Nevis".
 */
function nameVariantKeys(name: string, english: boolean): string[] {
  const rewrites: Array<(text: string) => string> = [
    (text) => text.replace(/\s*\([^)]*\)/g, ""),
    (text) => text.replace(/&/g, " and "),
  ];
  if (english) rewrites.push((text) => text.replace(/\bSt\./g, "Saint"));
  let names = [name];
  for (const rewrite of rewrites) names = [...new Set([...names, ...names.map(rewrite)])];
  return [...new Set(names.map(nameKey))].filter((key) => key !== "");
}

/** A name only another language gives is kept unless it is too short to trust or stop-listed. */
function keepsOtherLanguageName(key: string): boolean {
  const minimumLength = LATIN_CYRILLIC_OR_GREEK.test(key) ? 4 : 2;
  return Array.from(key).length >= minimumLength && !OTHER_LANGUAGE_STOP_LIST.includes(key);
}

function buildNameIndex(): Map<string, string> {
  const index = new Map<string, string>();
  const otherLanguageCodes = new Map<string, Set<string>>();
  for (const locale of NAME_LOCALES) {
    const names = regionNames(locale);
    const english = locale === "en";
    for (const code of COUNTRY_CODES) {
      const name = names.of(code);
      if (name === undefined) continue;
      for (const key of nameVariantKeys(name, english)) {
        if (english) {
          index.set(key, code);
          continue;
        }
        const codes = otherLanguageCodes.get(key) ?? new Set<string>();
        codes.add(code);
        otherLanguageCodes.set(key, codes);
      }
    }
  }
  // An English name always wins. Any other name is kept only when it names one country.
  for (const [key, codes] of otherLanguageCodes) {
    const [code] = [...codes];
    if (index.has(key) || codes.size > 1 || code === undefined) continue;
    if (keepsOtherLanguageName(key)) index.set(key, code);
  }
  for (const [alias, code] of Object.entries(COUNTRY_NAME_ALIASES)) {
    index.set(nameKey(alias), code);
  }
  return index;
}

/** Lazy nameKey → code map of every kept name and alias, for places.ts. Not for callers outside geo/. */
export function countryNameIndex(): ReadonlyMap<string, string> {
  nameIndex ??= buildNameIndex();
  return nameIndex;
}

/** Folded words that sit around a place without naming one: filler, remote and worldwide words. */
function placeNoiseWords(): ReadonlySet<string> {
  noiseWords ??= new Set([
    ...PLACE_FILLER_WORDS,
    ...[...REMOTE_WORDS, ...WORLDWIDE_WORDS].flatMap((entry) => entry.match(WORD) ?? []),
  ]);
  return noiseWords;
}

/** A 2–3 letter capitals token as a country: an alpha-2 code, a job-board alpha-3 code, or "UK". */
function codeFromCapitals(token: string): string | null {
  if (countryCodeSet().has(token)) return token;
  if (Object.hasOwn(ALPHA3_CODES, token)) return ALPHA3_CODES[token] ?? null;
  return token === "UK" ? "GB" : null;
}

/** The whole text is one country (filler words aside), else null. */
export function countryFromName(text: string): string | null {
  const index = countryNameIndex();
  // The whole text first, so names holding filler words resolve whole ("Isle of Man").
  const whole = index.get(nameKey(text));
  if (whole !== undefined) return whole;

  const tokens = (text.normalize("NFC").match(WORD) ?? []).filter(
    (token) => ASCII_CAPITALS.test(token) || !placeNoiseWords().has(foldText(token)),
  );
  const [only] = tokens;
  if (tokens.length === 1 && only !== undefined && ASCII_CAPITALS.test(only)) {
    const code = codeFromCapitals(only);
    if (code !== null) return code;
  }
  const key = nameKey(tokens.join(" "));
  if (key === "") return null;
  if (Object.hasOwn(WHOLE_TEXT_SHORT_FORMS, key)) return WHOLE_TEXT_SHORT_FORMS[key] ?? null;
  return index.get(key) ?? null;
}

/** The whole text is one demonym, else null. */
export function demonymCountry(text: string): string | null {
  demonymIndex ??= new Map(
    Object.entries(DEMONYMS).flatMap(([code, forms]) =>
      forms.map((form): [string, string] => [nameKey(form), code]),
    ),
  );
  return demonymIndex.get(nameKey(text)) ?? null;
}
