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
