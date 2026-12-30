/**
 * Pure helpers behind the "New for you" strip and the header badge. No React, no Next, and
 * from `src/lib` only the pure `dates` module: client components import this file.
 */
import { formatDay } from "../../src/lib/dates";
import type { AlertsResponse } from "./types";

/** How often the badge asks for new matches while the tab is visible. */
export const ALERTS_POLL_MS = 300_000;
/** How often the provider checks whether a poll is due. */
export const ALERTS_TICK_MS = 30_000;

/** What a screen reader hears once "Mark all as seen" has cleared the list. */
export const MARKED_SEEN_ANNOUNCEMENT = "Marked all new matches as seen.";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * "found just now", "found 5 hours ago", "found 3 days ago"; "found 6 Nov 2026" from 30
 * days on, the same date format as the listing age, with the day taken in `timeZone` (UTC
 * when missing or unknown). A found time in the future (clock skew) reads "found just now".
 * A time that isn't a valid date reads "found earlier".
 */
export function foundAgo(foundAt: Date, now: Date, timeZone?: string | null): string {
  const gap = now.getTime() - foundAt.getTime();
  if (Number.isNaN(gap)) return "found earlier";
  if (gap < MINUTE_MS) return "found just now";
  if (gap < HOUR_MS) return `found ${plural(Math.floor(gap / MINUTE_MS), "minute")} ago`;
  if (gap < DAY_MS) return `found ${plural(Math.floor(gap / HOUR_MS), "hour")} ago`;
  const days = Math.floor(gap / DAY_MS);
  if (days < 30) return `found ${plural(days, "day")} ago`;
  return `found ${formatDay(foundAt, timeZone)}`;
}

/** The header badge's text: hidden (null) at zero, capped at "99+". */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 99 ? "99+" : String(count);
}

/** Poll only while the tab is visible, and at most once per `ALERTS_POLL_MS`. */
export function nextPollAction(
  visibility: DocumentVisibilityState,
  lastFetchedAt: number | null,
  now: number,
): "fetch" | "wait" {
  if (visibility !== "visible") return "wait";
  if (lastFetchedAt === null) return "fetch";
  return now - lastFetchedAt >= ALERTS_POLL_MS ? "fetch" : "wait";
}

/** The strip's one-line summary; says so when it shows fewer jobs than it counted. */
export function stripSummary(count: number, shown: number): string {
  const summary = `${count} new ${count === 1 ? "match" : "matches"} since your last visit`;
  return shown < count ? `${summary} · showing the newest ${shown}` : summary;
}

/**
 * What a poll of `GET /api/alerts` should show next. A 200 replaces the count and the
 * list together, a 401 empties both, and anything else returns null: keep what is
 * shown. A 200 without both a count and a list also returns null, so the strip
 * never shows a fresh count beside a stale list.
 */
export function alertsFromPoll(status: number, body: unknown): AlertsResponse | null {
  if (status === 401) return { count: 0, items: [] };
  if (status !== 200 || typeof body !== "object" || body === null) return null;
  const { count, items } = body as Partial<AlertsResponse>;
  if (typeof count !== "number" || !Array.isArray(items)) return null;
  return { count, items };
}

/**
 * Whether there are more new matches than at the last look, so the list has jobs to load. Counts
 * are null until the server has answered: the first answer is no news, as the list was read then.
 */
export function hasMoreMatches(before: number | null, now: number | null): boolean {
  return before !== null && now !== null && now > before;
}
