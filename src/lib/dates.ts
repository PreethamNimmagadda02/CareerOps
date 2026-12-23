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

/** Zones Intl accepted; only valid ones are kept, so the set stays small. */
const knownZones = new Set<string>();
/** One formatter per zone, built the first time the zone is used. */
const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** The zone as given when Intl knows it; null for anything else (blank, padded, over 64 characters). */
export function validTimeZone(zone: unknown): string | null {
  if (
    typeof zone !== "string" ||
    zone === "" ||
    zone !== zone.trim() ||
    zone.length > MAX_ZONE_LENGTH
  ) {
    return null;
  }
  if (knownZones.has(zone)) return zone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    return null;
  }
  knownZones.add(zone);
  return zone;
}

/** This browser's (or server's) zone, else "UTC". */
export function localTimeZone(): string {
  return validTimeZone(new Intl.DateTimeFormat().resolvedOptions().timeZone) ?? "UTC";
}

interface Day {
  year: number;
  month: number;
  day: number;
}

function dayIn(date: Date, timeZone: string | null | undefined): Day | null {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const zone = validTimeZone(timeZone) ?? "UTC";
  let format = dayFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
    dayFormats.set(zone, format);
  }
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
