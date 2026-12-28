import { isoDay } from "./dates.js";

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
