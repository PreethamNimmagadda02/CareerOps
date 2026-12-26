import { isoDay } from "./dates.js";

/** Strip surrounding single/double quotes and trim whitespace. */
export function unquote(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "");
}

/**
 * Match a keyword against a lowercased string. Two-letter keywords like
 * "ai"/"ml" require word boundaries to avoid false positives (e.g. "email").
 */
export function keywordMatch(lower: string, keyword: string): boolean {
  const kw = keyword.toLowerCase();
  if (kw === "ai" || kw === "ml") {
    return new RegExp(`(^|[^a-z0-9])${kw}([^a-z0-9]|$)`).test(lower);
  }
  return lower.includes(kw);
}

/** Normalize a URL for dedup comparison: drop query, trailing slash, lowercase. */
export function normalizeUrl(url: string | undefined): string {
  return String(url || "")
    .replace(/\?.*$/, "")
    .replace(/\/$/, "")
    .toLowerCase();
}

/** Build a fuzzy dedup key from company + title. */
export function dedupKey(company: string, title: string): string {
  return `${company} ${title}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Build a strict company||title key for URL indexing. */
export function normalizeKey(company: string, title: string): string {
  return `${company}||${title}`.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Text from outside (a job board, a stored profile) as one line for a prompt: line breaks and
 * control characters become single spaces, and a text over `max` characters ends in "…".
 */
export function oneLine(value: string, max: number): string {
  const line = [...value.replace(/[\p{Cc}\s]+/gu, " ").trim()];
  return line.length > max ? `${line.slice(0, max - 1).join("")}…` : line.join("");
}

/** Convert a string to a filesystem/URL-safe slug. */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Today's date as an ISO `YYYY-MM-DD` string, in `timeZone` (UTC when missing or unknown). */
export function today(timeZone?: string | null): string {
  return isoDay(new Date(), timeZone);
}
