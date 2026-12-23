import { afterEach, describe, expect, it, vi } from "vitest";

import {
  calendarDaysAgo,
  formatDay,
  isoDay,
  localTimeZone,
  timeZoneCookie,
  timeZoneFromCookies,
  validTimeZone,
} from "../src/lib/dates.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

describe("formatDay", () => {
  it("writes one date style", () => {
    expect(formatDay(new Date("2026-12-09T12:00:00Z"))).toBe("9 Dec 2026");
    expect(formatDay(new Date("2026-09-09T12:00:00Z"))).toBe("9 Sep 2026"); // not "Sept"
    for (let m = 0; m < 12; m++) {
      expect(formatDay(new Date(Date.UTC(2026, m, 15, 12)))).toBe(`15 ${MONTHS[m]} 2026`);
    }
  });

  it("shows the day in the user's time zone", () => {
    const at = new Date("2026-11-06T20:00:00Z");
    expect(formatDay(at, "Asia/Tokyo")).toBe("7 Nov 2026");
    expect(formatDay(at, "Pacific/Honolulu")).toBe("6 Nov 2026");
    expect(formatDay(at)).toBe("6 Nov 2026");
    // Kathmandu is UTC+5:45, so midnight there is 18:15 UTC.
    expect(formatDay(new Date("2026-12-31T18:14:00Z"), "Asia/Kathmandu")).toBe("31 Dec 2026");
    expect(formatDay(new Date("2026-12-31T18:15:00Z"), "Asia/Kathmandu")).toBe("1 Jan 2027");
  });

  it("falls back to UTC for a zone it doesn't know", () => {
    const at = new Date("2026-11-06T20:00:00Z");
    const utc = formatDay(at);
    expect(utc).toBe("6 Nov 2026");
    for (const zone of ["Mars/Base", "", "Europe/Berlin ", "x".repeat(100), 42 as never]) {
      expect(formatDay(at, zone)).toBe(utc);
    }
    expect(formatDay(new Date("garbage"))).toBe("");
    expect(isoDay(new Date("garbage"))).toBe("");
  });
});

describe("isoDay", () => {
  it("stamps the day in the zone", () => {
    const at = new Date("2026-12-22T20:00:00Z");
    expect(isoDay(at, "Asia/Kolkata")).toBe("2026-12-23");
    expect(isoDay(at, "Pacific/Honolulu")).toBe("2026-12-22");
    expect(isoDay(at)).toBe("2026-12-22");
    expect(isoDay(new Date("2026-12-22T12:00:00Z"), "Pacific/Auckland")).toBe("2026-12-23");
  });
});

describe("calendarDaysAgo", () => {
  it("counts calendar days, not 24-hour gaps", () => {
    // Spring forward: a 23-hour gap that still crosses midnight.
    expect(
      calendarDaysAgo(
        new Date("2026-03-08T04:30:00Z"),
        new Date("2026-03-09T03:30:00Z"),
        "America/New_York",
      ),
    ).toBe(1);
    const late = new Date("2026-12-21T18:00:00Z");
    const soon = new Date("2026-12-21T18:40:00Z");
    expect(calendarDaysAgo(late, soon, "Asia/Kolkata")).toBe(1);
    expect(calendarDaysAgo(late, soon)).toBe(0);
    const now = new Date("2026-12-22T12:00:00Z");
    expect(calendarDaysAgo(new Date("2026-12-23T12:00:00Z"), now)).toBe(0); // a future date
    expect(calendarDaysAgo(now, now)).toBe(0);
    expect(calendarDaysAgo(new Date("2025-11-17T12:00:00Z"), now)).toBe(400);
  });
});

describe("validTimeZone", () => {
  it("knows a real time zone", () => {
    for (const zone of ["Europe/Berlin", "Asia/Kolkata", "America/Sao_Paulo", "UTC"]) {
      expect(validTimeZone(zone)).toBe(zone);
    }
    for (const zone of [
      "",
      " ",
      "Europe/Berlin ",
      "Mars/Base",
      "../../etc/passwd",
      "<script>",
      "x".repeat(65),
      42,
      null,
      undefined,
    ]) {
      expect(validTimeZone(zone)).toBeNull();
    }
  });
});

describe("localTimeZone", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reads this machine's zone, else UTC", () => {
    expect(validTimeZone(localTimeZone())).not.toBeNull();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      timeZone: undefined,
    } as never);
    expect(localTimeZone()).toBe("UTC");
    vi.restoreAllMocks();
  });
});

describe("the tz cookie", () => {
  it("writes and reads the tz cookie", () => {
    const base = "tz=Asia%2FKolkata; Path=/; Max-Age=31536000; SameSite=Lax";
    expect(timeZoneCookie("Asia/Kolkata", false)).toBe(base);
    expect(timeZoneCookie("Asia/Kolkata", true)).toBe(`${base}; Secure`);

    expect(timeZoneFromCookies("authjs.session-token=abc; tz=Asia%2FKolkata")).toBe("Asia/Kolkata");
    expect(timeZoneFromCookies("tz=Europe/Berlin")).toBe("Europe/Berlin");
    expect(timeZoneFromCookies("tz=Asia%2FTokyo; tz=Europe%2FParis")).toBe("Asia/Tokyo");
    for (const header of ["xtz=Asia%2FTokyo", "tz=", "tz=Mars%2FBase", "tz=%E0%A4%A", "", null]) {
      expect(timeZoneFromCookies(header)).toBeNull();
    }
    expect(timeZoneFromCookies(undefined)).toBeNull();
  });
});
