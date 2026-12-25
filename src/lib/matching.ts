import type { EngineeringMatch, Job, LocationMatch } from "../types.js";
import { countryFromName, countryName } from "./geo/countries.js";
import { foldText, unicodeWordPattern } from "./geo/fold.js";
import {
  citySubdivisions,
  eitherSubdivisions,
  namedSubdivisions,
  type PlaceInfo,
  placeInfo,
  unpinnedCountries,
} from "./geo/places.js";
import { regionMembers } from "./geo/regions.js";
import { subdivisionIdForCode } from "./geo/subdivisions.js";
import type { MatchingPrefs } from "./profile-store.js";

/**
 * All matchers in this module are driven entirely by the per-user
 * `MatchingPrefs` stored in the candidate's profile (DynamoDB). No candidate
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
   * imply the US), and a country listed with a place in it ("Austin", "United States"). They count
   * only for a remote role's limit, where the question is whether the user can work in that
   * country, never for `preferred`.
   */
  readonly implied: ReadonlySet<string>;
}

const placesByList = new WeakMap<string[], { snapshot: string[]; places: ListedPlaces }>();

/** A bare two-letter word in Latin letters, as a résumé's state code is saved ("tx"). */
const TWO_LETTERS = /^[a-z]{2}$/i;

/**
 * The other listed countries that have a state of a country's name: the US for "Georgia" beside
 * "United States".
 */
function stateAmong(entry: string, country: string, listed: readonly string[]): string[] {
  return listed.filter((other) => {
    if (other === country) return false;
    const info = placeInfo(`${entry}, ${countryName(other)}`);
    return !info.namedCountries.includes(country) && namedSubdivisions(info).length > 0;
  });
}

/**
 * The countries the entry names a place in: a city or a state, a state's code among the countries
 * `listed` ("tx" beside "United States"), or a town the tables don't know, written before its
 * country ("Nashik, India").
 */
function placedIn(entry: string, info: PlaceInfo, listed: readonly string[]): string[] {
  const cities = info.cities.map((city) => city.slice(city.lastIndexOf("|") + 1));
  const states = namedSubdivisions(info).map((id) => id.slice(0, id.indexOf("-")));
  const code = entry.trim();
  const coded = TWO_LETTERS.test(code)
    ? listed.filter((country) => subdivisionIdForCode(country, code.toUpperCase()) !== undefined)
    : [];
  const town = entry.includes(",") ? info.namedCountries : [];
  return [...cities, ...states, ...coded, ...town];
}

/**
 * What a candidate's list of places means: a country name stands for the country, a region name
 * for every country in it, anything else for the cities it names. A country listed with a place in
 * it doesn't stand for the rest of it: a résumé's city always comes with its country, and "Austin"
 * and "United States" isn't a wish for New York. It still matches as plain words. A city doesn't
 * stand for its country either, though the country it implies is kept apart for remote limits.
 * Cached per list, as the keyword regexes are.
 */
function placesOf(list: string[]): ListedPlaces {
  const seen = placesByList.get(list);
  if (seen && sameList(seen.snapshot, list)) return seen.places;

  const cities = new Map<string, readonly string[]>();
  const listed = [...new Set(list.map(countryFromName))].filter((country) => country !== null);
  const whole = new Set<string>();
  const inRegions = new Set<string>();
  const placed = new Set<string>();
  const implied = new Set<string>();
  for (const entry of list) {
    const country = countryFromName(entry);
    if (country !== null) {
      const states = stateAmong(entry, country, listed);
      if (states.length === 0) whole.add(country);
      for (const state of states) placed.add(state);
      continue;
    }
    const members = regionMembers(entry);
    if (members !== null) {
      for (const member of members) inRegions.add(member);
      continue;
    }
    const info = placeInfo(entry);
    for (const city of info.cities) {
      cities.set(city, eitherSubdivisions(cities.get(city), citySubdivisions(info, city)));
    }
    for (const place of placedIn(entry, info, listed)) placed.add(place);
    for (const named of [...info.namedCountries, ...unpinnedCountries(info)]) implied.add(named);
  }
  const countries = new Set(inRegions);
  for (const country of whole) (placed.has(country) ? implied : countries).add(country);
  const places = { cities, countries, implied };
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

/** True when the entry names cities, and the job is in another state's city of each name. */
function namesOtherCity(entry: string, job: PlaceInfo): boolean {
  const info = placeInfo(entry);
  return (
    info.cities.length > 0 &&
    info.cities.every(
      (city) =>
        job.cities.includes(city) &&
        !sameState(citySubdivisions(job, city), citySubdivisions(info, city)),
    )
  );
}

/**
 * True when the text holds a listed entry as words. An entry that names another state's city
 * doesn't count: "Tijuana, Baja California" is in "Tijuana, Baja California Sur" as words only.
 */
function holdsEntry(folded: string, job: PlaceInfo, list: string[]): boolean {
  if (!(keywordRegex(list)?.test(folded) ?? false)) return false;
  if (job.cities.length === 0) return true;
  const others = list.filter((entry) => !namesOtherCity(entry, job));
  return others.length === list.length || (keywordRegex(others)?.test(folded) ?? false);
}

/**
 * Split a raw qualifier fragment ("US / India", "US only", "EMEA") into
 * cleaned, lowercase country/region tokens.
 */
function splitQualifier(raw: string): string[] {
  return raw
    .replace(/\bonly\b/gi, "")
    .split(/[/,&]|\band\b/i)
    .map((s) => s.trim().toLowerCase())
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
    visa_status: prefs?.visa_status,
    eligible_locations: prefs?.eligible_locations ?? [],
  };
}

// ─── Matchers ────────────────────────────────────────────────────────────────

/** Titles and locations are folded once per call; the patterns only ever see folded text. */
function foldInput(value: string | undefined): string {
  return foldText(String(value ?? ""));
}

function classifyTitle(folded: string, prefs: MatchingPrefs): EngineeringMatch {
  const domainRe = keywordRegex(prefs.role_domains);
  const nounRe = keywordRegex(prefs.role_nouns);
  const includeRe = keywordRegex(prefs.include_titles);

  const domainAndNoun =
    domainRe && nounRe
      ? domainRe.test(folded) && nounRe.test(folded)
      : (domainRe?.test(folded) ?? nounRe?.test(folded) ?? false);
  const included = domainAndNoun || (includeRe?.test(folded) ?? false);

  const excluded = keywordRegex(prefs.exclude_titles)?.test(folded) ?? false;
  return { engineering: included && !excluded, excluded };
}

/**
 * Classify whether a title is within the user's target discipline (and not an
 * excluded role). A title is in-scope when it either combines a domain keyword
 * with a role noun (e.g. "backend" + "engineer") or matches one of the
 * explicit include phrases. Keywords match in any language and script, ignoring
 * case and accents ("Developpeur" matches "développeur").
 *
 * When the user configured no role indicators at all (no domains, nouns, or
 * include titles) nothing is considered in-scope. That case is also blocked
 * upstream by `validateMatchingReadiness`, which requires at least one role
 * indicator before a scan can run — so a misconfigured profile fails loudly
 * rather than silently widening the funnel.
 */
export function engineeringMatch(title: string, prefs: MatchingPrefs): EngineeringMatch {
  return classifyTitle(foldInput(title), prefs);
}

/**
 * Whether a remote role's limit lets the user work it, read the keyword way:
 * the limit's tokens against the user's preferred and eligible entries as
 * words, and as countries. This is what keeps a limit like "Remote - Bay Area"
 * working when the user listed "bay area" and the place tables know nothing of it.
 *
 * `text` is the folded location: the legacy patterns only read a-z, so on raw text an
 * accented limit ("Remote - Österreich") would parse as no limit at all.
 * `limitRead` says `placeInfo` already read the limit as a list of countries and the user has a
 * country to hold it against. The legacy parse then can't call the role worldwide: it returns
 * `[]` for a limit it can't read, such as "Remote - 日本", and that must not override what the
 * tables found. A user whose lists hold and imply no country is left to the legacy reading.
 */
function legacyLimitOk(
  text: string,
  limitRead: boolean,
  prefs: MatchingPrefs,
  countries: WorkCountries,
): boolean {
  const limit = legacyRemoteLimit(text);
  if (limit === null) return false;
  if (limit.length === 0) return !limitRead;

  const preferredRe = keywordRegex(prefs.preferred_locations);
  const eligibleRe = keywordRegex(prefs.eligible_locations ?? NO_LOCATIONS);
  // A limit the tables read stands as read: the user's country must be the whole token, not a
  // word inside a longer name ("america" in "latin america", "wales" in "new south wales").
  // Only a limit they couldn't read looks for the country as a word run ("us eastern time").
  const names = limitRead ? namesCountryExactly : namesCountryIn;
  return limit.some((token) => {
    const folded = foldText(token);
    if ((preferredRe?.test(folded) ?? false) || (eligibleRe?.test(folded) ?? false)) return true;
    return names(token, countries);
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
 * preferred locations, remote preference, and (for country-restricted remote
 * roles) the countries the user is eligible to work in without a visa.
 *
 * A job location is read by `placeInfo` (any language, any script) and
 * compared with what the user's lists stand for: a preferred country takes
 * every city in it unless one of its places is listed too, a preferred region
 * takes its countries, a preferred city takes that city under any of its names, but not another city of that name in
 * a different state. Entries the tables don't know still match as plain words,
 * as before.
 *
 * Remote roles come in two flavors:
 *   - Worldwide remote (e.g. "Remote", "Remote, Worldwide") — always eligible
 *     when the user allows remote roles, since no work visa is required.
 *   - Country-restricted remote (e.g. "Remote (US)", "Remote - India only")
 *     — only eligible when one of the restricted countries is one of the
 *     user's preferred or eligible-to-work-in locations, since otherwise the
 *     user would need a work visa for that country.
 */
export function locationMatch(location: string | undefined, prefs: MatchingPrefs): LocationMatch {
  const text = String(location || "");
  const folded = foldText(text);
  const job = placeInfo(text);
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
    holdsEntry(folded, job, prefs.preferred_locations);
  const remote = job.remote;
  if (preferred) return { eligible: true, preferred, remote };
  if (!prefs.remote_ok || !remote) return { eligible: false, preferred, remote };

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
    legacyLimitOk(folded, limit !== null && limit.length > 0 && countries.any, prefs, countries);
  return { eligible: limitOk, preferred, remote };
}

/**
 * A job is "high signal" when it is an in-scope role with a strong title,
 * no excluded keywords, an eligible location, and not above the user's
 * seniority ceiling. All thresholds come from the user's profile.
 */
export function isHighSignal(job: Job, prefs: MatchingPrefs): boolean {
  const title = foldInput(job.title);

  const strongRe = keywordRegex(prefs.strong_titles);
  const strongTitle = strongRe ? strongRe.test(title) : true;

  const weakTitle = keywordRegex(prefs.exclude_titles)?.test(title) ?? false;

  const friendlyLocation = locationMatch(job.location, prefs).eligible;

  const tooSenior = keywordRegex(prefs.seniority_exclusions)?.test(title) ?? false;

  return (
    classifyTitle(title, prefs).engineering &&
    strongTitle &&
    !weakTitle &&
    friendlyLocation &&
    !tooSenior
  );
}
