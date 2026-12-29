import type { EngineeringMatch, Job, LocationMatch } from "../types.js";
import { countryFromName, countryName } from "./geo/countries.js";
import { CITY_CODES, CODES_OF_CITIES_ABROAD } from "./geo/cities.js";
import { foldText, foldTextKeepingCase, unicodeWordPattern } from "./geo/fold.js";
import {
  cityByOwnCode,
  isBareCode,
  openCode,
  unknownTown,
  withCodesInCapitals,
} from "./geo/place-entries.js";
import {
  citySubdivisions,
  eitherSubdivisions,
  namedSubdivisions,
  type PlaceInfo,
  placeInfo,
  unpinnedCountries,
} from "./geo/places.js";
import { regionMembers } from "./geo/regions.js";
import {
  subdivisionCountriesForCode,
  subdivisionIdForCode,
  subdivisionsNamed,
} from "./geo/subdivisions.js";
import type { MatchingPrefs } from "./profile-store.js";
import {
  namesOtherWork,
  namesWorkAlone,
  oneSpelling,
  sameNouns,
  splitTitle,
  titleCountries,
  titleLanguages,
  titleText,
} from "./title-words.js";
import { setupsOf, statedThere, WORK_SETUPS, type WorkSetup } from "./work-setups.js";
import { EXCLUSION_WORDS, HYPHENATED_WORK_WORDS } from "./world-words.js";

/**
 * All matchers in this module are driven entirely by the per-user
 * `MatchingPrefs` stored in the candidate's profile. No candidate
 * detail is hardcoded here, so the same pipeline scales to any number of
 * users with different roles, seniorities, and locations.
 */

// ─── Keyword → regex helpers ─────────────────────────────────────────────────

/**
 * Maximum number of keywords that will be compiled into a single matcher
 * regex. Caps the cost of alternation evaluation so a misconfigured or abusive
 * profile cannot produce pathological matching. Extra entries are dropped (and
 * the scan continues with the first N). Keep this comfortably above any
 * reasonable single-user config.
 */
const MAX_KEYWORDS = 200;

/**
 * Compile a list of user-entered keywords/phrases into one pattern that matches
 * whole words in any script, on text already folded with `foldText`: accents,
 * case and width don't matter, and Han/kana/Thai keywords need no space around
 * them. Returns null when the list is empty so callers can distinguish "not
 * configured" from "no match".
 */
function compileKeywordRegex(words: string[]): RegExp | null {
  const cleaned = words
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, MAX_KEYWORDS);
  if (cleaned.length === 0) return null;
  return unicodeWordPattern(cleaned);
}

/**
 * Compiled matchers, keyed by the keyword list's contents.
 *
 * A scan calls the matchers for every posting in the corpus with the same
 * handful of keyword lists, and building + escaping the regex was ~80% of the
 * sweep's CPU time (profiled at 60k postings). Keying on contents — not on the
 * array or prefs object — keeps this correct even if a caller builds a fresh
 * array per call or edits a list in place. The regexes carry no `g`/`y` flag,
 * so `test()` holds no state and one instance is safe to share.
 */
const regexCache = new Map<string, RegExp | null>();
const REGEX_CACHE_MAX = 256;

/**
 * Fast path for the common case — the same prefs arrays passed for every
 * posting: remember each array with a copy of what it held, and reuse its
 * regex while the contents still match (no string building per call).
 */
const regexByList = new WeakMap<string[], { snapshot: string[]; regex: RegExp | null }>();

function sameList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function keywordRegex(words: string[] | undefined): RegExp | null {
  if (!words || words.length === 0) return null;
  const seen = regexByList.get(words);
  if (seen && sameList(seen.snapshot, words)) return seen.regex;

  // U+0000 can't appear in typed keywords, so distinct lists never collide.
  const key = words.join("\u0000");
  let compiled = regexCache.get(key);
  if (compiled === undefined) {
    compiled = compileKeywordRegex(words);
    // Bounded: many users' lists in one long-lived process can't grow it forever.
    if (regexCache.size >= REGEX_CACHE_MAX) regexCache.clear();
    regexCache.set(key, compiled);
  }
  regexByList.set(words, { snapshot: words.slice(), regex: compiled });
  return compiled;
}

/** Keyword lists for titles, each in the one spelling titles are compared in (`titleText`). */
const titleLists = new WeakMap<string[], { snapshot: string[]; spelled: string[] }>();

function titleRegex(words: string[] | undefined): RegExp | null {
  if (!words || words.length === 0) return null;
  let known = titleLists.get(words);
  if (!known || !sameList(known.snapshot, words)) {
    known = { snapshot: words.slice(), spelled: words.map((word) => oneSpelling(foldText(word))) };
    titleLists.set(words, known);
  }
  return keywordRegex(known.spelled);
}

/** Generic remote-work markers — not candidate-specific. */
const REMOTE_RE = /\b(remote|remote-first|work from home|wfh|distributed)\b/i;

/** Markers that explicitly call out a remote role as having no geographic restriction. */
const WORLDWIDE_RE = /\b(worldwide|anywhere|global|international)\b/i;

/** A parenthesized qualifier that only says "remote", as in "United States (Remote)". */
const REMOTE_ONLY_RE = /^\s*(?:fully\s+|100%\s+)?(?:remote(?:[\s-]first)?|work from home|wfh)\s*$/i;

/** One shared empty list, so a missing list still hits the per-list caches. */
const NO_LOCATIONS: string[] = [];

/** The cities and countries a list of place names stands for. */
interface ListedPlaces {
  /** Keys as placeInfo writes them ("bengaluru|IN"), each with its `citySubdivisions`. */
  readonly cities: ReadonlyMap<string, readonly string[]>;
  /** ISO alpha-2 codes of the countries the list takes whole. */
  readonly countries: ReadonlySet<string>;
  /**
   * The countries the list only implies: those of its other entries ("San Francisco" and "Texas"
   * imply the US), a country listed with a place in it ("Austin", "United States"), and the US for
   * a state's code beside a city of another country (`codesUsState`). They count only for a remote
   * role's limit, where the question is whether the user can work in that country, never for
   * `preferred`.
   */
  readonly implied: ReadonlySet<string>;
  /** The countries listed with a place in them, so not taken whole ("Austin", "United States"). */
  readonly narrowed: ReadonlySet<string>;
  /** A listed city may be a US town of its name: "Dublin" beside "oh" (`codesUsState`). */
  readonly usTowns: boolean;
  /** The states the list names as wholes ("Texas", or "tx" beside "United States"). */
  readonly states: readonly ListedState[];
  /** Every entry but the bare two-letter codes, matched as words in any case. */
  readonly words: string[];
  /** The bare two-letter codes ("tx"), matched in capitals only; null when there are none. */
  readonly codes: RegExp | null;
  /** The towns the tables don't know, listed with their state or country ("Nashik, India"). */
  readonly towns: readonly ListedTown[];
}

interface ListedState {
  /** The subdivision's id: "US-TX". */
  readonly id: string;
  readonly country: string;
  /** Its code in capitals, for a job text no table reads: "Round Rock TX". */
  readonly code: RegExp | null;
  /** The city the code may mean instead: "LA" is Los Angeles before it is Louisiana. */
  readonly cityOfCode: string | undefined;
}

/** A town no table knows, with the country and state it was listed with. */
interface ListedTown {
  readonly name: RegExp;
  readonly countries: readonly string[];
  readonly states: readonly string[];
}

const placesByList = new WeakMap<string[], { snapshot: string[]; places: ListedPlaces }>();

/** What follows "ON" and "IN" in capitals where they are words: "ON-SITE", "IN OFFICE". */
const WORK_WORDS_AFTER_CODE = HYPHENATED_WORK_WORDS.map((word) =>
  word.slice(word.indexOf("-") + 1).toUpperCase(),
).join("|");

/**
 * Matches one of the codes in capitals, standing alone, in text folded with its case kept:
 * "Dallas, TX", "US-TX-Austin". In any other case a code is mostly a word: "on site",
 * "Rio de Janeiro", "Berlin or Munich".
 */
function codePattern(codes: readonly string[]): RegExp | null {
  if (codes.length === 0) return null;
  const known = [...new Set(codes.map((code) => code.trim().toUpperCase()))].slice(0, MAX_KEYWORDS);
  return new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])(?:${known.join("|")})(?![\\p{L}\\p{M}\\p{N}]|[- ](?:${WORK_WORDS_AFTER_CODE}))`,
    "u",
  );
}

/** The country the entry names. A bare code names none: "CA" may be California or Canada. */
function listedCountry(entry: string): string | null {
  return isBareCode(entry) ? null : countryFromName(entry);
}

/**
 * The states of a country's name in the other listed countries: "US-GA" for "Georgia" beside
 * "United States".
 */
function statesAmong(entry: string, country: string, listed: readonly string[]): string[] {
  return listed.flatMap((other) => {
    if (other === country) return [];
    const info = placeInfo(`${entry}, ${countryName(other)}`);
    return info.namedCountries.includes(country) ? [] : namedSubdivisions(info);
  });
}

/** The country of a subdivision id: "US" for "US-TX". */
function countryOfState(id: string): string {
  return id.slice(0, id.indexOf("-"));
}

/** An entry's text up to its first comma: "Nashik" for "Nashik, India". */
function leadOf(entry: string): string {
  return (entry.split(",", 1)[0] ?? "").trim();
}

/** The states the entry is, whole: "Texas" and "Georgia, United States", but not "Plano, Texas". */
function statesNamedBy(entry: string, info: PlaceInfo): string[] {
  if (info.cities.length > 0) return [];
  const named = subdivisionsNamed(leadOf(entry));
  return namedSubdivisions(info).filter((id) => named.includes(id));
}

function listedState(id: string): ListedState {
  const code = id.slice(id.indexOf("-") + 1);
  return {
    id,
    country: countryOfState(id),
    code: /^[A-Z]{2,3}$/.test(code) ? codePattern([code]) : null,
    cityOfCode: Object.hasOwn(CITY_CODES, code) ? CITY_CODES[code] : undefined,
  };
}

/**
 * The town an entry lists with its country or state, when no table knows it ("Ulm, Germany"): one
 * reading, or one for each place its code may be: "gary, in" is in Indiana or in India.
 */
function townsOf(entry: string, info: PlaceInfo): ListedTown[] {
  const town = unknownTown(entry, info);
  if (town === null) return [];
  const name = unicodeWordPattern([town]);
  const code = openCode(entry);
  if (code === null) {
    const countries = [...info.namedCountries, ...unpinnedCountries(info)];
    return [{ name, countries, states: namedSubdivisions(info) }];
  }
  const inStates = subdivisionCountriesForCode(code).map((country) => ({
    name,
    countries: [country],
    states: [subdivisionIdForCode(country, code)].filter((id) => id !== undefined),
  }));
  return [{ name, countries: [code], states: [] }, ...inStates];
}

/** A listed place as the tables read it, whatever case its code was typed in. */
function listedInfo(entry: string): PlaceInfo {
  return placeInfo(withCodesInCapitals(entry));
}

/**
 * What a listed entry may mean, as entries to read one by one: mostly itself. A city with its own
 * local code is that city ("Milan, Italy" for "milano, mi"). Where the code is a US state's too, a
 * town there may be meant, so both count, unless one of the two countries is listed.
 */
function readingsOf(entry: string, listed: readonly string[]): string[] {
  const city = cityByOwnCode(entry);
  if (city === null) return [entry];
  if (!city.mayBeUs) return [city.entry];
  const inUs = listed.includes("US");
  const atHome = city.country !== null && listed.includes(city.country);
  if (inUs !== atHome) return [inUs ? entry : city.entry];
  return [city.entry, entry];
}

/**
 * The countries among `listed` that an entry's code puts it in: the one with that state, for a
 * bare code ("tx" beside "United States"), and for a code typed after a town the tables don't know
 * the one it is or has as a state ("naperville, il", "ulm, de" beside "Germany"). Such a code
 * that fits two of them settles neither.
 */
function codedIn(entry: string, listed: readonly string[]): string[] {
  const open = openCode(entry);
  if (open === null && !isBareCode(entry)) return [];
  const code = open ?? entry.trim().toUpperCase();
  const fits = listed.filter(
    (country) => country === open || subdivisionIdForCode(country, code) !== undefined,
  );
  return open !== null && fits.length > 1 ? [] : fits;
}

/** The state a bare code is, when only one listed country has it: "tx" beside "United States". */
function stateOfBareCode(entry: string, listed: readonly string[]): string | undefined {
  if (!isBareCode(entry)) return undefined;
  const code = entry.trim().toUpperCase();
  const ids = listed.flatMap((country) => subdivisionIdForCode(country, code) ?? []);
  return ids.length === 1 ? ids[0] : undefined;
}

/**
 * The countries the entry names a place in: a city or a state, a code (`codedIn`), or a town the
 * tables don't know, written before its country ("Nashik, India").
 */
function placedIn(entry: string, info: PlaceInfo, listed: readonly string[]): string[] {
  const cities = info.cities.map(countryOfCity);
  const states = namedSubdivisions(info).map(countryOfState);
  const town = unknownTown(entry, info) === null ? [] : info.namedCountries;
  return [...cities, ...states, ...codedIn(entry, listed), ...town];
}

/** The country of a city key: "IE" for "dublin|IE". */
function countryOfCity(city: string): string {
  return city.slice(city.lastIndexOf("|") + 1);
}

/** True when the code may be written after the city: its country's, its state's or its province's. */
function codeFitsCity(code: string, city: string): boolean {
  const country = countryOfCity(city);
  return (
    code === country ||
    subdivisionIdForCode(country, code) !== undefined ||
    CODES_OF_CITIES_ABROAD[code]?.includes(city) === true
  );
}

/**
 * True when a bare code in the list is a US state's and fits none of the listed cities: "oh"
 * beside "dublin", as a résumé's "Dublin, OH" fills them when it names no country. The tables know
 * only the Dublin in Ireland, but the user is in Ohio.
 */
function codesUsState(list: readonly string[], cities: readonly string[]): boolean {
  if (cities.length === 0) return false;
  return list.filter(isBareCode).some((entry) => {
    const code = entry.trim().toUpperCase();
    return (
      subdivisionIdForCode("US", code) !== undefined &&
      !cities.some((city) => codeFitsCity(code, city))
    );
  });
}

/**
 * What a candidate's list of places means: a country name stands for the country, a region name
 * for every country in it, anything else for the cities it names. A country listed with a place in
 * it doesn't stand for the rest of it: a résumé's city always comes with its country, and "Austin"
 * and "United States" isn't a wish for New York. It still matches a job listed as that country alone
 * (`listsCountryAlone`), or with a place the tables don't know, which may be near the city. A city doesn't stand for its country either, though the
 * country it implies is kept apart for remote limits. Cached per list, as the keyword regexes are.
 */
function placesOf(list: string[]): ListedPlaces {
  const seen = placesByList.get(list);
  if (seen && sameList(seen.snapshot, list)) return seen.places;

  const cities = new Map<string, readonly string[]>();
  const listed = [...new Set(list.map(listedCountry))].filter((country) => country !== null);
  const whole = new Set<string>();
  const inRegions = new Set<string>();
  const placed = new Set<string>();
  const implied = new Set<string>();
  const states = new Set<string>();
  const towns: ListedTown[] = [];
  for (const entry of list) {
    const country = listedCountry(entry);
    if (country !== null) {
      const sameName = statesAmong(entry, country, listed);
      if (sameName.length === 0) whole.add(country);
      // Which of the two is meant matters for on-site jobs; a remote limit to either lets the user in.
      if (sameName.length > 0) implied.add(country);
      for (const id of sameName) {
        states.add(id);
        placed.add(countryOfState(id));
      }
      continue;
    }
    const members = regionMembers(entry);
    if (members !== null) {
      for (const member of members) inRegions.add(member);
      continue;
    }
    for (const reading of readingsOf(entry, listed)) {
      const info = listedInfo(reading);
      for (const city of info.cities) {
        cities.set(city, eitherSubdivisions(cities.get(city), citySubdivisions(info, city)));
      }
      for (const id of statesNamedBy(reading, info)) states.add(id);
      towns.push(...townsOf(reading, info));
      for (const place of placedIn(reading, info, listed)) placed.add(place);
      const state = stateOfBareCode(reading, listed);
      if (state !== undefined) states.add(state);
      for (const named of [...info.namedCountries, ...unpinnedCountries(info)]) implied.add(named);
    }
  }
  const usTowns =
    listed.length === 0 && inRegions.size === 0 && codesUsState(list, [...cities.keys()]);
  if (usTowns) implied.add("US");
  const countries = new Set(inRegions);
  const narrowed = new Set([...whole].filter((country) => placed.has(country)));
  for (const country of whole) (narrowed.has(country) ? implied : countries).add(country);
  const places = {
    cities,
    countries,
    implied,
    narrowed,
    usTowns,
    states: [...states].slice(0, MAX_KEYWORDS).map(listedState),
    words: list.filter((entry) => !isBareCode(entry)),
    codes: codePattern(list.filter(isBareCode)),
    towns: towns.slice(0, MAX_KEYWORDS),
  };
  placesByList.set(list, { snapshot: list.slice(), places });
  return places;
}

/**
 * The countries a user can work in, for a remote role's limit: the preferred and eligible
 * countries, and the countries their other places imply.
 */
interface WorkCountries {
  readonly has: (code: string) => boolean;
  /** At least one such country is known. */
  readonly any: boolean;
}

function workCountries(preferred: ListedPlaces, eligible: ListedPlaces): WorkCountries {
  const sets = [preferred.countries, eligible.countries, preferred.implied, eligible.implied];
  return {
    has: (code) => sets.some((set) => set.has(code)),
    any: sets.some((set) => set.size > 0),
  };
}

/** True when the set holds any of the values. */
function sharesAny(values: readonly string[], set: ReadonlySet<string>): boolean {
  for (const value of values) if (set.has(value)) return true;
  return false;
}

/**
 * Whether two mentions of one city key can be the same city, given the states each is written with.
 * A key has no state, so two cities of one name share it: "Portland, OR" and "Portland, ME" are
 * different places. A side that names no state, or none the tables know, may be either.
 */
function sameState(one: readonly string[], other: readonly string[]): boolean {
  return one.length === 0 || other.length === 0 || one.some((state) => other.includes(state));
}

/** True when the job is in one of the listed cities. */
function sharesCity(job: PlaceInfo, listed: ReadonlyMap<string, readonly string[]>): boolean {
  return job.cities.some((city) => {
    const wanted = listed.get(city);
    return wanted !== undefined && sameState(citySubdivisions(job, city), wanted);
  });
}

/**
 * True when the entry names cities, and the job is in another place of each name: another state's
 * ("Portland, ME" for "Portland, OR") or another country's ("New London, CT" and "London, Ontario"
 * for the London in the UK). An entry with its own state or country says which it is already.
 */
function namesOtherCity(entry: string, job: PlaceInfo): boolean {
  const info = listedInfo(entry);
  const abroad = job.countries.length > 0 && !entry.includes(",");
  return (
    info.cities.length > 0 &&
    info.cities.every((city) =>
      job.cities.includes(city)
        ? !sameState(citySubdivisions(job, city), citySubdivisions(info, city))
        : abroad && !job.countries.includes(countryOfCity(city)),
    )
  );
}

/**
 * True when the entry is a country listed with a place in it, and wherever the job says that
 * country it names a place there: "Munich, Germany" for "Berlin" and "Germany". The other entries
 * say whether that place is theirs. "Munich, Germany; Germany" may be in Berlin too.
 */
function namesRestOfCountry(entry: string, job: string, narrowed: ReadonlySet<string>): boolean {
  const country = narrowed.size > 0 ? listedCountry(entry) : null;
  if (country === null || !narrowed.has(country)) return false;
  return !placesListed(job).some((text) => {
    const place = placeInfo(text);
    return (
      place.countries.includes(country) &&
      place.cities.length === 0 &&
      namedSubdivisions(place).length === 0
    );
  });
}

/** A job's location, as text and as places. */
interface JobPlace {
  /** `foldTextKeepingCase` of the text, for codes that count in capitals only. */
  readonly text: string;
  /** `foldText` of it. */
  readonly folded: string;
  readonly places: PlaceInfo;
}

/** The ids of the states the job's location names, by themselves or with a city. */
function statesOfJob(job: PlaceInfo): readonly string[] {
  return [...namedSubdivisions(job), ...job.cities.flatMap((city) => citySubdivisions(job, city))];
}

let exclusionPattern: RegExp | undefined;

/** True when the location leaves some place out: "Remote USA (excluding CA)". */
function leavesPlacesOut(folded: string): boolean {
  exclusionPattern ??= unicodeWordPattern(EXCLUSION_WORDS);
  return exclusionPattern.test(folded);
}

/**
 * True when the job is in one of the listed states: "Dallas, TX" for "Texas". The state's code in
 * a text the tables can't place ("Round Rock TX") counts too, unless the text may leave it out.
 */
function sharesState({ text, folded, places }: JobPlace, listed: readonly ListedState[]): boolean {
  if (listed.length === 0) return false;
  const inStates = statesOfJob(places);
  if (listed.some((state) => inStates.includes(state.id))) return true;
  if (leavesPlacesOut(folded)) return false;
  return listed.some((state) => {
    if (state.cityOfCode !== undefined && places.cities.includes(state.cityOfCode)) return false;
    const mayBeThere = places.countries.length === 0 || places.countries.includes(state.country);
    return mayBeThere && (state.code?.test(text) ?? false);
  });
}

/**
 * True when the job names a listed town the tables don't know: "Nashik" for "Nashik, India". Where
 * the job names a country or state too, it must be the town's: "Springfield, MA" isn't
 * "Springfield, IL".
 */
function sharesTown({ folded, places }: JobPlace, listed: readonly ListedTown[]): boolean {
  return listed.some(
    ({ name, countries, states }) =>
      name.test(folded) &&
      (countries.length === 0 ||
        places.countries.length === 0 ||
        sharesAny(places.countries, new Set(countries))) &&
      sameState(statesOfJob(places), states),
  );
}

/**
 * True when the job's whole location is one of the countries, in any spelling: "Germany (Hybrid)"
 * for "Deutschland". It may be in the listed city, which "Munich, Germany" isn't. A remote job is
 * left to its limit.
 */
function listsCountryAlone({ text, places }: JobPlace, countries: ReadonlySet<string>): boolean {
  if (countries.size === 0 || places.remote) return false;
  const country = listedCountry(text);
  return country !== null && countries.has(country);
}

/**
 * True when the text holds a listed entry as words, or a listed code in capitals. An entry the job
 * holds as words only doesn't count: "Tijuana, Baja California" in "Tijuana, Baja California Sur"
 * (`namesOtherCity`), or the country of a listed city beside another city (`namesRestOfCountry`).
 */
function holdsEntry({ text, folded, places }: JobPlace, listed: ListedPlaces): boolean {
  if (listed.codes?.test(text) ?? false) return true;
  const { words, narrowed, usTowns } = listed;
  if (!(keywordRegex(words)?.test(folded) ?? false)) return false;
  if (places.countries.length === 0 || (usTowns && places.countries.includes("US"))) return true;
  const others = words.filter(
    (entry) => !namesOtherCity(entry, places) && !namesRestOfCountry(entry, text, narrowed),
  );
  return others.length === words.length || (keywordRegex(others)?.test(folded) ?? false);
}

/**
 * Split a raw qualifier fragment ("US / India", "US only", "EMEA") into
 * cleaned country/region tokens, in the case they were written in.
 */
function splitQualifier(raw: string): string[] {
  return raw
    .replace(/\bonly\b/gi, "")
    .split(/[/,&]|\band\b/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The keyword-era reading of a remote location, kept as a second opinion for
 * what `placeInfo` can't read (a limit naming a place the tables don't know,
 * like "Remote - Bay Area"): whether a remote-labeled string restricts the role
 * to specific countries/regions (e.g. "Remote (US / India)", "Remote - US
 * only", "US Remote"), and if so, those tokens.
 *
 * Returns `null` if the string isn't remote at all, `[]` if it's remote with
 * no restriction (worldwide — e.g. bare "Remote" or "Remote, Worldwide"), or
 * a non-empty array of country/region tokens the role is restricted to. Note
 * that `[]` here means worldwide, where `placeInfo(...).remoteCountries` of `[]`
 * means a limit it couldn't read.
 */
function legacyRemoteLimit(raw: string): string[] | null {
  if (!REMOTE_RE.test(raw)) return null;
  // Boards often write "United States – Remote" with an en/em dash; the
  // patterns below only know "-", so normalize first.
  const text = raw.replace(/[\u2010-\u2015]/g, "-");
  if (WORLDWIDE_RE.test(text)) return [];

  // "Remote (US / India)" — qualifier in parentheses. "United States (Remote)"
  // — the parentheses only mark it remote; the place before them restricts it.
  const paren = text.match(/\(([^)]+)\)/);
  if (paren && REMOTE_ONLY_RE.test(paren[1] ?? "")) {
    return splitQualifier(text.slice(0, paren.index));
  }
  if (paren) return splitQualifier(paren[1]);

  // "Remote - US only" / "Remote, US" / "Remote: US"
  const after = text.match(/\bremote\b[\s-]*[,:-]\s*([a-z][a-z\s/&]*)/i);
  if (after) return splitQualifier(after[1]);

  // "US Remote" / "US - Remote" / "US-Remote" — qualifier precedes "remote",
  // separated by whitespace, a dash, or both.
  const before = text.match(/^([a-z][a-z\s/&]*?)\s*-?\s*remote\b/i);
  if (before) return splitQualifier(before[1]);

  // "Remote US" / "Remote India" — qualifier follows with no delimiter.
  const direct = text.match(/\bremote\b\s+([a-z][a-z\s/&]*)/i);
  if (direct) return splitQualifier(direct[1]);

  // Bare "Remote" with no qualifier at all — worldwide.
  return [];
}

/**
 * Fill in defaults for a possibly partial `matching` record so the matchers
 * can rely on every field being present. Empty include-lists mean "no
 * restriction"; empty exclude-lists mean "exclude nothing".
 */
export function normalizeMatchingPrefs(prefs: Partial<MatchingPrefs> | undefined): MatchingPrefs {
  return {
    role_domains: prefs?.role_domains ?? [],
    role_nouns: prefs?.role_nouns ?? [],
    include_titles: prefs?.include_titles ?? [],
    exclude_titles: prefs?.exclude_titles ?? [],
    strong_titles: prefs?.strong_titles ?? [],
    seniority_exclusions: prefs?.seniority_exclusions ?? [],
    preferred_locations: prefs?.preferred_locations ?? [],
    remote_ok: prefs?.remote_ok ?? true,
    ...(prefs?.remote_only ? { remote_only: true } : {}),
    ...(prefs?.work_setups ? { work_setups: setupsOf(prefs) } : {}),
    visa_status: prefs?.visa_status,
    eligible_locations: prefs?.eligible_locations ?? [],
  };
}

// ─── Matchers ────────────────────────────────────────────────────────────────

/** The words of a user's target titles, as `classifyTitle` looks for them. */
interface TitleRules {
  /** Each target title's own field with the nouns for its job: "backend" with "engineer", "developer". */
  readonly pairs: ReadonlyArray<{ field: RegExp; nouns: readonly string[]; noun: RegExp }>;
  /** Fields and nouns no target title has, from profiles that listed them by hand. */
  readonly otherFields: string[];
  readonly otherNouns: string[];
}

const rulesByPrefs = new WeakMap<string[], { key: string; rules: TitleRules }>();

/**
 * How a user's fields and nouns go together. Each title keeps its own: from "Product Designer" and
 * "Design Lead", "Product Lead" isn't one of the user's jobs, though both its words are listed. A
 * field or noun no title accounts for goes with every one, as all did before.
 */
function titleRules(prefs: MatchingPrefs): TitleRules {
  const key = [prefs.include_titles, prefs.role_domains, prefs.role_nouns]
    .map((list) => list.join("\u0000"))
    .join("\u0001");
  const seen = rulesByPrefs.get(prefs.include_titles);
  if (seen?.key === key) return seen.rules;

  const pairs = new Map<string, TitleRules["pairs"][number]>();
  const fields = new Set<string>();
  const nouns = new Set<string>();
  for (const title of prefs.include_titles.slice(0, MAX_KEYWORDS)) {
    const { domain, noun } = splitTitle(title);
    if (domain) fields.add(foldText(domain));
    if (noun) nouns.add(foldText(noun));
    if (!domain || !noun) continue;
    const same = sameNouns(foldText(noun));
    pairs.set(`${domain}\u0000${noun}`, {
      field: unicodeWordPattern([oneSpelling(foldText(domain))]),
      nouns: same,
      noun: unicodeWordPattern(same),
    });
  }
  const rules = {
    pairs: [...pairs.values()],
    otherFields: prefs.role_domains.filter((field) => !fields.has(foldText(field))),
    otherNouns: prefs.role_nouns.filter((noun) => !nouns.has(foldText(noun))),
  };
  rulesByPrefs.set(prefs.include_titles, { key, rules });
  return rules;
}

/** Whether the title, as `titleText` gives it, is one of the user's jobs. */
function wantsTitle(text: string, prefs: MatchingPrefs): boolean {
  if (titleRegex(prefs.include_titles)?.test(text) ?? false) return true;
  const domainRe = titleRegex(prefs.role_domains);
  const nounRe = titleRegex(prefs.role_nouns);
  if (!domainRe || !nounRe) return domainRe?.test(text) ?? nounRe?.test(text) ?? false;

  const { pairs, otherFields, otherNouns } = titleRules(prefs);
  const alone = namesWorkAlone(text);
  const paired = pairs.some(
    ({ field, noun, nouns }) =>
      field.test(text) &&
      (noun.test(text) ? !namesOtherWork(text, field, noun) : alone && nouns.includes("engineer")),
  );
  if (paired) return true;
  return (
    ((titleRegex(otherFields)?.test(text) ?? false) && nounRe.test(text)) ||
    ((titleRegex(otherNouns)?.test(text) ?? false) && domainRe.test(text))
  );
}

function classifyTitle(text: string, prefs: MatchingPrefs): EngineeringMatch {
  const excluded = titleRegex(prefs.exclude_titles)?.test(text) ?? false;
  return { engineering: wantsTitle(text, prefs) && !excluded, excluded };
}

/**
 * Classify whether a title is within the user's target discipline (and not an
 * excluded role). A title is in-scope when it either combines the field and the
 * noun of one of the user's titles (e.g. "backend" + "engineer"), in any order
 * and with no other work between them (`namesOtherWork`), or holds one of those
 * titles as a phrase. Keywords match in any language and script, ignoring
 * case and accents ("Developpeur" matches "développeur").
 *
 * When the user configured no role indicators at all (no domains, nouns, or
 * include titles) nothing is considered in-scope. That case is also blocked
 * upstream by `validateMatchingReadiness`, which requires at least one role
 * indicator before a scan can run — so a misconfigured profile fails loudly
 * rather than silently widening the funnel.
 */
export function engineeringMatch(title: string, prefs: MatchingPrefs): EngineeringMatch {
  return classifyTitle(titleText(String(title ?? "")), prefs);
}

/**
 * Whether a remote role's limit lets the user work it, read the keyword way:
 * the limit's tokens against the user's preferred and eligible entries as
 * words, and as countries. This is what keeps a limit like "Remote - Bay Area"
 * working when the user listed "bay area" and the place tables know nothing of it.
 *
 * It reads the folded location: the legacy patterns only read a-z, so on raw text an
 * accented limit ("Remote - Österreich") would parse as no limit at all.
 * `limitRead` says `placeInfo` already read the limit as a list of countries and the user has a
 * country to hold it against. The legacy parse then can't call the role worldwide: it returns
 * `[]` for a limit it can't read, such as "Remote - 日本", and that must not override what the
 * tables found. A user whose lists hold and imply no country is left to the legacy reading.
 */
function legacyLimitOk(
  job: JobPlace,
  limitRead: boolean,
  lists: readonly ListedPlaces[],
  countries: WorkCountries,
): boolean {
  const limit = legacyRemoteLimit(job.text);
  if (limit === null) return false;
  if (limit.length === 0) return !limitRead;

  // A limit the tables read stands as read: the user's country must be the whole token, not a
  // word inside a longer name ("america" in "latin america", "wales" in "new south wales").
  // Only a limit they couldn't read looks for the country as a word run ("us eastern time").
  const names = limitRead ? namesCountryExactly : namesCountryIn;
  return limit.some((token) => {
    const folded = foldText(token);
    const listed = lists.some(
      ({ words, codes, towns }) =>
        (keywordRegex(words)?.test(folded) ?? false) ||
        (codes?.test(token) ?? false) ||
        sharesTown({ ...job, folded }, towns),
    );
    if (listed || names(folded, countries)) return true;
    // A code the tables left open, as both a country's and a state's: "Remote, IN".
    return !limitRead && isBareCode(token) && namesCountryExactly(token, countries);
  });
}

/** Whether the whole token is the name of one of the countries. */
function namesCountryExactly(token: string, countries: WorkCountries): boolean {
  const country = countryFromName(token);
  return country !== null && countries.has(country);
}

/** The most words one country name takes ("united states of america"). */
const LONGEST_COUNTRY_NAME_WORDS = 4;

/** A token longer than this many words is not looked through for a country name. */
const MAX_TOKEN_WORDS = 12;

/**
 * Whether a run of words in the token names one of the countries: "us eastern time" names the US
 * through "us", as "\bus\b" found it before countries were read from tables. `legacyRemoteLimit`
 * takes every letter, space and slash after "remote", so a token can be as long as the location;
 * one over `MAX_TOKEN_WORDS` words is no short limit and is skipped, which keeps the cost small.
 */
function namesCountryIn(token: string, countries: WorkCountries): boolean {
  if (!countries.any) return false;
  const words = token.split(/\s+/u).filter(Boolean);
  if (words.length > MAX_TOKEN_WORDS) return false;
  for (let start = 0; start < words.length; start += 1) {
    const longest = Math.min(LONGEST_COUNTRY_NAME_WORDS, words.length - start);
    for (let length = longest; length >= 1; length -= 1) {
      const country = countryFromName(words.slice(start, start + length).join(" "));
      if (country !== null && countries.has(country)) return true;
    }
  }
  return false;
}

/**
 * Determine location eligibility from a location string, based on the user's
 * preferred locations, work setups (`fitsSetups`), and (for country-restricted remote
 * roles) the countries the user is eligible to work in without a visa.
 *
 * A job location is read by `placeInfo` (any language, any script) and
 * compared with what the user's lists stand for: a preferred country takes
 * every city in it unless one of its places is listed too, a preferred region
 * takes its countries, a preferred state takes the places written with it, a
 * preferred city takes that city under any of its names, but not another city
 * of that name in a different state. Entries the tables don't know still match
 * as plain words, as before, and a bare state code ("tx") as that code in
 * capitals.
 *
 * Remote roles come in two flavors:
 *   - Worldwide remote (e.g. "Remote", "Remote, Worldwide") — always eligible
 *     when the user wants remote work, since no work visa is required.
 *   - Country-restricted remote (e.g. "Remote (US)", "Remote - India only")
 *     — only eligible when one of the restricted countries is one of the
 *     user's preferred or eligible-to-work-in locations, since otherwise the
 *     user would need a work visa for that country.
 */
export function locationMatch(location: string | undefined, prefs: MatchingPrefs): LocationMatch {
  const text = String(location || "");
  const match = placeMatch(text, prefs);
  return fitsSetups(text, match, prefs) ? match : { ...match, eligible: false, preferred: false };
}

/** The places a location lists, one by one: "Berlin; Remote - Germany". */
function placesListed(location: string): string[] {
  return location.split(/[;|•\n]|\s\/\s|\s+or\s+/i).filter((place) => place.trim() !== "");
}

/** Marks of a remote job that can also be done from the office. */
const REMOTE_TOO = /\bremote[- ](?:friendly|possible|optional|option)\b/i;
const FLEXIBLE = /\bflexible\b/i;
/** A place that states no setup: boards mark remote jobs, so it isn't one of those. */
const THERE: readonly WorkSetup[] = ["hybrid", "on_site"];

/**
 * The setups one place of a job may be worked in. A whole country and nothing else may be any:
 * boards list remote jobs that way too.
 */
export function placeSetups(place: string): readonly WorkSetup[] {
  const stated = statedThere(place);
  if (stated !== null) return [stated];
  const { remote } = placeInfo(place);
  if (REMOTE_TOO.test(place) || (remote && FLEXIBLE.test(place))) return WORK_SETUPS;
  if (remote) return ["remote"];
  return listedCountry(place) !== null ? WORK_SETUPS : THERE;
}

/** True when every place of a job is one that may be hybrid or on site, and doesn't say which. */
export function setupUnstated(location: string): boolean {
  const places = placesListed(location);
  return places.length > 0 && places.every((place) => placeSetups(place) === THERE);
}

/**
 * True when the job can be worked in one of the user's setups. Its text is read as a whole where
 * it can be, and place by place only where that decides something: "London; United Kingdom" is one
 * job in the UK, but "Berlin (Hybrid); Munich (On-site)" is on site in Munich alone.
 */
function fitsSetups(text: string, match: LocationMatch, prefs: MatchingPrefs): boolean {
  const setups = setupsOf(prefs);
  if (setups.length === WORK_SETUPS.length) return true;
  const stated = statedThere(text) !== null;
  const places = placesListed(text);
  if (setups.includes("remote")) {
    const remote = stated
      ? places.some((place) => {
          const read = placeMatch(place, prefs);
          return read.eligible && read.remote && placeSetups(place).includes("remote");
        })
      : match.remote || places.some((place) => listedCountry(place) !== null);
    if (remote) return true;
  }
  const there: readonly WorkSetup[] = setups.filter((setup) => setup !== "remote");
  if (there.length === 0) return false;
  if (!match.remote && (there.length === THERE.length || !stated)) return true;
  return places.some(
    (place) =>
      placeMatch(place, prefs).preferred &&
      placeSetups(place).some((setup) => there.includes(setup)),
  );
}

function placeMatch(text: string, prefs: MatchingPrefs): LocationMatch {
  const job = placeInfo(text);
  const place: JobPlace = {
    text: foldTextKeepingCase(text),
    folded: foldText(text),
    places: job,
  };
  const preferredPlaces = placesOf(prefs.preferred_locations);

  // A region only counts when the job names no place of its own: "Singapore (APAC)" is
  // Singapore, not every country in APAC. A place the reading leaves unpinned ("London, ON" in
  // "London, ON | Berlin") still counts beside the named ones.
  const jobCountries =
    job.namedCountries.length > 0
      ? [...job.namedCountries, ...unpinnedCountries(job)]
      : job.countries;
  const preferred =
    sharesCity(job, preferredPlaces.cities) ||
    sharesAny(jobCountries, preferredPlaces.countries) ||
    listsCountryAlone(place, preferredPlaces.narrowed) ||
    sharesState(place, preferredPlaces.states) ||
    sharesTown(place, preferredPlaces.towns) ||
    holdsEntry(place, preferredPlaces);
  const remote = job.remote;
  if (preferred) return { eligible: true, preferred, remote };
  if (!remote || !setupsOf(prefs).includes("remote")) return { eligible: false, preferred, remote };

  // "Can work there" = a preferred OR an eligible location, or the country of one ("San
  // Francisco" can work in the US). Worldwide remote (no restriction) needs no visa;
  // country-restricted remote only counts if the user can legally work in one of those countries.
  const eligiblePlaces = placesOf(prefs.eligible_locations ?? NO_LOCATIONS);
  const countries = workCountries(preferredPlaces, eligiblePlaces);
  const limit = job.remoteCountries;
  const limitOk =
    limit === "anywhere" ||
    (limit !== null && limit.some(countries.has)) ||
    // With no country to hold the limit against, the legacy reading decides, as it did before
    // the tables read limits.
    legacyLimitOk(
      place,
      limit !== null && limit.length > 0 && countries.any,
      [preferredPlaces, eligiblePlaces],
      countries,
    );
  return { eligible: limitOk, preferred, remote };
}

/**
 * True when the title itself limits a job its board lists as remote from anywhere or from a whole
 * region, and to countries the user isn't in: "Engineer - Austin, TX, USA" with the location
 * "Remote", "Engineer (Japan, Singapore)" with "Remote, APAC".
 */
function limitedByTitle(job: Pick<Job, "title" | "location">, prefs: MatchingPrefs): boolean {
  const { remote, remoteCountries, namedCountries } = placeInfo(String(job.location || ""));
  if (!remote || (remoteCountries !== "anywhere" && namedCountries.length > 0)) return false;
  const named = titleCountries(String(job.title ?? ""));
  if (named === null) return false;
  const theirs = workCountries(
    placesOf(prefs.preferred_locations),
    placesOf(prefs.eligible_locations ?? NO_LOCATIONS),
  );
  return theirs.any && !named.some(theirs.has);
}

/** True when the title asks for a language and the user speaks none of those it names. */
function asksOtherLanguage(title: string, prefs: MatchingPrefs): boolean {
  const spoken = prefs.languages ?? [];
  if (spoken.length === 0) return false;
  const asked = titleLanguages(title);
  return asked.length > 0 && !asked.some((language) => spoken.includes(language));
}

/**
 * A job is "high signal" when it is an in-scope role with a strong title,
 * no excluded keywords, an eligible location, and not above the user's
 * seniority ceiling. All thresholds come from the user's profile. What the
 * title says about the place or the language counts too.
 */
export function isHighSignal(job: Pick<Job, "title" | "location">, prefs: MatchingPrefs): boolean {
  const written = String(job.title ?? "");
  const title = titleText(written);

  // The cheapest test first: a scan asks this of every posting there is.
  if (!classifyTitle(title, prefs).engineering) return false;
  const strongTitle = titleRegex(prefs.strong_titles)?.test(title) ?? true;
  const tooSenior = titleRegex(prefs.seniority_exclusions)?.test(title) ?? false;
  return (
    strongTitle &&
    !tooSenior &&
    locationMatch(job.location, prefs).eligible &&
    !limitedByTitle(job, prefs) &&
    !asksOtherLanguage(written, prefs)
  );
}
