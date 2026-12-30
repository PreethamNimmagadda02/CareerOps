import type { Job } from "../../types.js";
import { COUNTRY_CODES, countryFromName, countryName } from "../geo/countries.js";
import { foldText, nameKey, unicodeWordPattern } from "../geo/fold.js";
import { locationWithCountry, placeInfo } from "../geo/places.js";
import { REGIONS, REGION_NAMES, regionMembers } from "../geo/regions.js";
import { statedThere, type WorkSetup } from "../work-setups.js";
import { REMOTE_WORDS, WORLDWIDE_WORDS } from "../world-words.js";
import type { BoardJobs } from "./types.js";

/** Earliest believable publish date. Anything older is a unit or parsing mistake. */
const EARLIEST_PUBLISH_MS = Date.UTC(2000, 0, 1);
/** How far past now a publish date may be (clock skew, time zones). */
const PUBLISH_FUTURE_SLACK_MS = 2 * 86_400_000;

/**
 * Turn a publish-date field from a job-board API into a Date. A finite number is
 * epoch milliseconds (Lever); a non-empty string is parsed (Greenhouse, Ashby).
 * Returns null for anything else, for NaN, for dates before 2000 (so a seconds
 * value is never read as a 1970 date), and for dates more than two days ahead
 * (so a micro- or nanosecond value never becomes an Invalid Date).
 */
export function parsePublishDate(value: unknown): Date | null {
  let ms: number;
  if (typeof value === "number" && Number.isFinite(value)) ms = value;
  else if (typeof value === "string" && value.trim() !== "") ms = Date.parse(value);
  else return null;
  if (
    !Number.isFinite(ms) ||
    ms < EARLIEST_PUBLISH_MS ||
    ms > Date.now() + PUBLISH_FUTURE_SLACK_MS
  ) {
    return null;
  }
  return new Date(ms);
}

/** A string with whitespace collapsed and trimmed, a finite number as text, anything else "". */
export function str(value: unknown): string {
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/** The object, or {} for anything that isn't a plain object (arrays included). */
export function rec(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The array, or [] for anything that isn't one. */
export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** decodeURIComponent, or the input unchanged when it isn't valid percent-encoding. */
export function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * The first capture group of `pattern` in a careers or job URL, percent-decoded.
 * Null when the URL is missing or doesn't match. Never throws.
 */
export function slugMatch(url: string | undefined, pattern: RegExp): string | null {
  if (typeof url !== "string") return null;
  const captured = url.match(pattern)?.[1];
  return captured ? safeDecode(captured) : null;
}

const SAFE_BOARD_KEY = /^[A-Za-z0-9][\w-]*$/;

/** A board key that is safe to put in an API URL path: letters, digits, "_" and "-", and no leading dash. */
export function isSafeBoardKey(key: string): boolean {
  return SAFE_BOARD_KEY.test(key);
}

const COUNTRY_CODE_SET: ReadonlySet<string> = new Set(COUNTRY_CODES);
const TWO_LETTERS = /^[A-Za-z]{2}$/;
const REMOTE_PATTERN = unicodeWordPattern(REMOTE_WORDS);

/**
 * The country a job board names in a field that holds ISO codes (Lever `country`, SmartRecruiters
 * `country`, Workable `countryCode`, Recruitee `country_code`), as an upper-case ISO code. "de"/"GB" →
 * the code when it is in COUNTRY_CODES; any other non-empty string → countryFromName ("USA",
 * "Deutschland", "Greece"). Null for anything else: "ZZ", "XK", a number, null, "Remote".
 * For a field that holds names (Ashby `addressCountry`, Workable and Recruitee `country`) use
 * countryCodeOfName, which never reads a two-letter value as a code.
 */
export function countryCodeOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "") return null;
  const code = text.toUpperCase();
  if (TWO_LETTERS.test(text) && COUNTRY_CODE_SET.has(code)) return code;
  return countryFromName(text);
}

/** A standalone two-letter token in capitals: "NA", "IN", and the "NA" of "NA (Remote)". */
const CAPITAL_CODE_TOKEN = /(?<![\p{L}\p{M}\p{N}])[A-Z]{2}(?![\p{L}\p{M}\p{N}])/u;

/**
 * The country a job board names in a field that holds names ("Germany", "USA", "Deutschland"), as an
 * upper-case ISO code. Unlike countryCodeOf, a two-letter code is never read here: a name field that
 * says "NA" (not available) or "IN" is not Namibia or India, and a wrong country would turn "Remote"
 * into "Remote, Namibia". A value that is a two-letter word, or holds one in capitals, reads as
 * unknown, which never blocks a job. Null for anything that is not a country name.
 */
export function countryCodeOfName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "" || TWO_LETTERS.test(text) || CAPITAL_CODE_TOKEN.test(text)) return null;
  return countryFromName(text);
}

/** The non-empty str() values, each once (a value that folds the same as an earlier one is dropped), in order. */
function distinctTexts(parts: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const part of parts) {
    const text = str(part);
    if (text === "") continue;
    const key = foldText(text);
    if (seen.has(key)) continue;
    seen.add(key);
    texts.push(text);
  }
  return texts;
}

/** Distinct (by foldText) non-empty str() values joined with `separator` (", " unless given). */
export function joinDistinct(parts: readonly unknown[], separator = ", "): string {
  return distinctTexts(parts).join(separator);
}

/** The string trimmed, or "" for anything that isn't text (an array, a number, null). */
export function plainText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A job's description as it is stored: the title and the place, then the text. Undefined when the
 * board gave no text.
 */
export function describedJob(title: unknown, place: unknown, text: string): string | undefined {
  const body = text.trim();
  if (!body) return undefined;
  return [...[plainText(title), plainText(place)].filter(Boolean), "", body].join("\n").trim();
}

/** Collects a board's postings one at a time: see `postingReader`. */
export interface PostingReader {
  /** Build one posting. One that throws, or that has no URL, is skipped. */
  add(toJob: () => Job): void;
  /** The postings read. Throws when there were some to read and none could be. */
  done(): BoardJobs;
}

/**
 * Read a board's postings one at a time, so one bad posting never hides the company.
 * - A posting that throws, or that has no URL (it couldn't be stored), is skipped and the read
 *   is then not complete: its absence says nothing about the posting being gone. A posting with
 *   a URL but no title is kept.
 * - When every posting was skipped there is nothing to use, so `done` throws and `settle()`
 *   reports an error (the scan then tries the browser) instead of an empty, silent board.
 */
export function postingReader(): PostingReader {
  const jobs: Job[] = [];
  let skipped = 0;
  return {
    add(toJob) {
      try {
        const job = toJob();
        if (typeof job.url !== "string" || job.url.trim() === "") skipped += 1;
        else jobs.push(job);
      } catch {
        skipped += 1;
      }
    },
    done() {
      if (skipped > 0 && jobs.length === 0) {
        throw new Error(`${skipped} ${skipped === 1 ? "posting" : "postings"} unreadable`);
      }
      return { jobs, complete: skipped === 0 };
    },
  };
}

/** One place a job board names: free text, and the board's own country field for it. */
export interface BoardPlace {
  text?: unknown;
  /**
   * A country field that holds ISO codes (Lever, SmartRecruiters, Workable `countryCode`, Recruitee
   * `country_code`): read with countryCodeOf.
   */
  country?: unknown;
  /**
   * A country field that holds names (Ashby `addressCountry`, Workable and Recruitee `country`): read
   * with countryCodeOfName, so a two-letter value such as "NA" is never taken for a code. Only used
   * when `country` names none.
   */
  countryName?: unknown;
}

/** The ISO code of the country a place's country fields name, or null. */
export function placeCountry(place: BoardPlace): string | null {
  return countryCodeOf(place.country) ?? countryCodeOfName(place.countryName);
}

const WORLDWIDE_PATTERN = unicodeWordPattern(WORLDWIDE_WORDS);
const MAX_REGION_WORDS = Math.max(...REGION_NAMES.map((name) => name.split(" ").length));
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
/** Where a text is cut to read each place it names on its own: commas, ";", "|", "/", brackets, line breaks. */
const SEGMENT_SEPARATORS = /[,;|/()[\]\r\n]+/;
/** Region acronyms that are also words ("sea", "eu"), by nameKey. Inside text they count only in capitals. */
const ACRONYM_ONLY_KEYS: ReadonlySet<string> = (() => {
  const named = new Set(REGIONS.flatMap((region) => region.names.map(nameKey)));
  return new Set(
    REGIONS.flatMap((region) => region.capitalsOnly.map(nameKey)).filter((key) => !named.has(key)),
  );
})();
const countryNamePatterns = new Map<string, RegExp>();

/** The text cut at ";", "|" and line breaks that are outside "()" and "[]", as Part 1 reads places. */
function splitPlaces(text: string): string[] {
  const places: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if (character === "(" || character === "[") depth += 1;
    else if ((character === ")" || character === "]") && depth > 0) depth -= 1;
    if (depth === 0 && (character === ";" || character === "|" || /[\r\n]/.test(character))) {
      places.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  places.push(current);
  return places;
}

/**
 * Some run of words in the text is a region ("Europe", "EMEA", "Latin America"). An acronym that
 * is also a word counts only in capitals: "Remote - SEA" names a region, "Sea Point" doesn't.
 */
function namesRegion(text: string): boolean {
  const words = text.match(WORD) ?? [];
  for (let start = 0; start < words.length; start += 1) {
    const last = Math.min(words.length, start + MAX_REGION_WORDS);
    for (let end = start + 1; end <= last; end += 1) {
      const run = words.slice(start, end).join(" ");
      if (ACRONYM_ONLY_KEYS.has(nameKey(run)) && run !== run.toUpperCase()) continue;
      if (regionMembers(run) !== null) return true;
    }
  }
  return false;
}

/**
 * The countries the text names outright, by name, alias or code ("Canada", "TX"): each segment
 * of the text is read on its own, and a segment that names a city is left out, because a city
 * name can mean places in several countries ("Birmingham", "London").
 */
function explicitCountries(text: string): ReadonlySet<string> {
  const named = new Set<string>();
  for (const segment of text.split(SEGMENT_SEPARATORS)) {
    if (segment.trim() === "") continue;
    const info = placeInfo(segment);
    if (info.cities.length > 0) continue;
    for (const country of info.countries) named.add(country);
  }
  return named;
}

/** The text already has the country's English name as words ("Georgia" with GE). */
function namesCountryInEnglish(text: string, code: string): boolean {
  let pattern = countryNamePatterns.get(code);
  if (pattern === undefined) {
    pattern = unicodeWordPattern([countryName(code)]);
    countryNamePatterns.set(code, pattern);
  }
  return pattern.test(foldText(text));
}

/**
 * `text` with the board's country added, only when that can't contradict it: the text isn't
 * worldwide ("Remote - Worldwide", "Anywhere"), names no region ("Remote - Europe"), doesn't
 * name another country outright ("Toronto, Canada" with US; a country that only a city
 * implies doesn't count: "Birmingham" with US), and doesn't already hold the country's English
 * name ("Georgia" with GE). Otherwise the text stands as it is.
 */
function withBoardCountry(text: string, code: string): string {
  if (WORLDWIDE_PATTERN.test(foldText(text)) || namesRegion(text)) return text;
  if (namesCountryInEnglish(text, code)) return text;
  const named = explicitCountries(text);
  if (named.size > 0 && !named.has(code)) return text;
  return locationWithCountry(text, code);
}

/**
 * A job's location text from the places its board names, so every later reader (matching,
 * eligibility, trust) sees the board's country and work setup.
 * - A place gets the board's country when placeCountry(place) knows it and withBoardCountry
 *   allows it. This reads the place's whole text, as Part 1 does: when any part of it names the
 *   country already, nothing is added.
 * - A place whose text holds several places (cut at ";", "|" or a line break, outside brackets)
 *   then becomes one place each. Empty places are dropped, and so are places that fold the same.
 * - The places are joined with "; ". It is the only separator Part 1's `placeInfo` splits
 *   places on (with "|" and line breaks); in one part it drops places that disagree, so
 *   "Berlin / Portugal" would read as Portugal alone.
 * - A `setup` is written after each place on its own, so a limit like "Remote, United States" and
 *   an open place never share one part: " (Remote)" when the place has no REMOTE_WORDS word, and
 *   " (Hybrid)" or " (On-site)" when it states no setup yet. With no place at all a remote job's
 *   location is "Remote".
 */
export function boardLocation(places: readonly BoardPlace[], setup: WorkSetup | null): string {
  const named: string[] = [];
  for (const place of places) {
    const code = placeCountry(place);
    const text = typeof place.text === "string" ? place.text : str(place.text);
    // A place with no text of its own still carries its country: "" with DE is "Germany".
    named.push(...splitPlaces(code === null ? text : withBoardCountry(text, code)));
  }
  const distinct = distinctTexts(named);
  if (setup === null) return distinct.join("; ");
  if (setup === "remote" && distinct.length === 0) return "Remote";
  const stated = (text: string): boolean =>
    REMOTE_PATTERN.test(foldText(text)) || (setup !== "remote" && statedThere(text) !== null);
  return distinct
    .map((text) => (stated(text) ? text : `${text} (${SETUP_MARKS[setup]})`))
    .join("; ");
}

/** How a setup is written after a place. `groupKeyFor` (trust.ts) leaves out the last two. */
const SETUP_MARKS: Record<WorkSetup, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  on_site: "On-site",
};

/** The setup a board's own word names, however it writes it ("OnSite", "on-site"); null for none. */
export function boardSetup(word: unknown): WorkSetup | null {
  const written = str(word)
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  if (written === "onsite") return "on_site";
  return written === "remote" || written === "hybrid" ? written : null;
}
