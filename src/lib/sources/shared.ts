import { COUNTRY_CODES, countryFromName } from "../geo/countries.js";
import { foldText, unicodeWordPattern } from "../geo/fold.js";
import { locationWithCountry } from "../geo/places.js";
import { REMOTE_WORDS } from "../world-words.js";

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

const COUNTRY_CODE_SET: ReadonlySet<string> = new Set(COUNTRY_CODES);
const TWO_LETTERS = /^[A-Za-z]{2}$/;
const REMOTE_PATTERN = unicodeWordPattern(REMOTE_WORDS);

/**
 * The country a job board names, as an upper-case ISO code. "de"/"GB" → the code when it is in
 * COUNTRY_CODES; any other non-empty string → countryFromName ("USA", "Deutschland", "Greece").
 * Null for anything else: "ZZ", "XK", a number, null, "Remote".
 */
export function countryCodeOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "") return null;
  const code = text.toUpperCase();
  if (TWO_LETTERS.test(text) && COUNTRY_CODE_SET.has(code)) return code;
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

/** One place a job board names: free text, and the board's own country field for it. */
export interface BoardPlace {
  text?: unknown;
  country?: unknown;
}

/**
 * A job's location text from the places its board names, so every later reader (matching,
 * eligibility, trust) sees the board's country and remote flag.
 * - Each place becomes locationWithCountry(str(text), code) when countryCodeOf(country) knows
 *   the country, else str(text). Empty places are dropped, and so are places that fold the same.
 * - The places are joined with "; ". It is the only separator Part 1's `placeInfo` splits
 *   places on (with "|" and line breaks); in one part it drops places that disagree, so
 *   "Berlin / Portugal" would read as Portugal alone.
 * - When `remote` is true, each place with no REMOTE_WORDS word gets " (Remote)" appended on its
 *   own, so a limit like "Remote, United States" and an open place never share one part. With
 *   no place at all the location is "Remote".
 */
export function boardLocation(places: readonly BoardPlace[], remote: boolean): string {
  const named = distinctTexts(
    places.map((place) => {
      const text = str(place.text);
      const code = countryCodeOf(place.country);
      return code === null ? text : locationWithCountry(text, code);
    }),
  );
  if (!remote) return named.join("; ");
  if (named.length === 0) return "Remote";
  return named
    .map((place) => (REMOTE_PATTERN.test(foldText(place)) ? place : `${place} (Remote)`))
    .join("; ");
}
