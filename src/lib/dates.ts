/**
 * Dates as the user reads them: one style ("9 Dec 2026") in their own time zone. No zone, or
 * one Intl doesn't know, means UTC, so server and test code behave the same on every machine.
 * Pure: client components import this file.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;
const MAX_ZONE_LENGTH = 64;
const ONE_YEAR_S = 31_536_000;
export const TIME_ZONE_COOKIE = "tz";

/** Most entries either zone cache keeps; a full cache is emptied, so the memory it can hold is fixed. */
const MAX_CACHED_ZONES = 500;

/**
 * Every spelling of a zone Intl has been asked about, mapped to the zone's canonical name
 * (null when Intl doesn't know it). Intl takes names in any case and as UTC offsets, so a
 * zone has far more spellings than a cache can hold: a client can send any of them.
 */
const zoneNames = new Map<string, string | null>();
/** One formatter per real zone, keyed by canonical name, so spellings of a zone share it. */
const dayFormats = new Map<string, Intl.DateTimeFormat>();

function remember<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= MAX_CACHED_ZONES) cache.clear();
  cache.set(key, value);
  return value;
}

function newDayFormat(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });
}

/** The canonical name of a zone Intl knows, else null (a bad zone is remembered too). */
function resolveZone(zone: unknown): string | null {
  if (
    typeof zone !== "string" ||
    zone === "" ||
    zone !== zone.trim() ||
    zone.length > MAX_ZONE_LENGTH
  ) {
    return null;
  }
  const known = zoneNames.get(zone);
  if (known !== undefined) return known;
  let canonical: string | null;
  try {
    const format = newDayFormat(zone);
    canonical = format.resolvedOptions().timeZone || zone;
    if (!dayFormats.has(canonical)) remember(dayFormats, canonical, format);
  } catch {
    canonical = null;
  }
  return remember(zoneNames, zone, canonical);
}

/** The zone as given when Intl knows it; null for anything else (blank, padded, over 64 characters). */
export function validTimeZone(zone: unknown): string | null {
  return resolveZone(zone) === null ? null : (zone as string);
}

/** This browser's (or server's) zone, else "UTC". */
export function localTimeZone(): string {
  return validTimeZone(new Intl.DateTimeFormat().resolvedOptions().timeZone) ?? "UTC";
}

/**
 * How many entries each zone cache holds, and the most either keeps.
 * @internal A hook for tests, not part of this module's API.
 */
export function zoneCacheStats(): { spellings: number; formatters: number; limit: number } {
  return {
    spellings: zoneNames.size,
    formatters: dayFormats.size,
    limit: MAX_CACHED_ZONES,
  };
}

interface Day {
  year: number;
  month: number;
  day: number;
}

function dayIn(date: Date, timeZone: string | null | undefined): Day | null {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const zone = resolveZone(timeZone) ?? "UTC";
  const format = dayFormats.get(zone) ?? remember(dayFormats, zone, newDayFormat(zone));
  const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

/** "9 Dec 2026" in the zone (UTC when it is missing or unknown); "" for an invalid date. */
export function formatDay(date: Date, timeZone?: string | null): string {
  const d = dayIn(date, timeZone);
  return d ? `${d.day} ${MONTHS[d.month - 1]} ${d.year}` : "";
}

/** "2026-12-09" in the zone (UTC when missing or unknown); "" for an invalid date. */
export function isoDay(date: Date, timeZone?: string | null): string {
  const d = dayIn(date, timeZone);
  if (!d) return "";
  const pad = (n: number, width: number) => String(n).padStart(width, "0");
  return `${pad(d.year, 4)}-${pad(d.month, 2)}-${pad(d.day, 2)}`;
}

/** Whole calendar days from `date` to `now` in the zone; never negative. */
export function calendarDaysAgo(date: Date, now: Date, timeZone?: string | null): number {
  const from = dayIn(date, timeZone);
  const to = dayIn(now, timeZone);
  if (!from || !to) return 0;
  const gap =
    Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day);
  return Math.max(0, Math.round(gap / DAY_MS));
}

/** The Set-Cookie value the browser writes. */
export function timeZoneCookie(zone: string, secure: boolean): string {
  const base = `${TIME_ZONE_COOKIE}=${encodeURIComponent(zone)}; Path=/; Max-Age=${ONE_YEAR_S}; SameSite=Lax`;
  return secure ? `${base}; Secure` : base;
}

/** The valid zone in a Cookie header's first `tz`, or null. */
export function timeZoneFromCookies(header: string | null | undefined): string | null {
  if (typeof header !== "string") return null;
  for (const pair of header.split(";")) {
    const at = pair.indexOf("=");
    if (at < 0 || pair.slice(0, at).trim() !== TIME_ZONE_COOKIE) continue;
    try {
      return validTimeZone(decodeURIComponent(pair.slice(at + 1).trim()));
    } catch {
      return null;
    }
  }
  return null;
}
