import { afterEach, describe, expect, it, vi } from "vitest";

import {
  calendarDaysAgo,
  formatDay,
  isoDay,
  localTimeZone,
  timeZoneCookie,
  timeZoneFromCookies,
  validTimeZone,
  zoneCacheStats,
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

/** `count` distinct spellings of `name` that differ only in letter case. */
function caseVariants(name: string, count: number): string[] {
  const letters = [...name].flatMap((c, i) => (c.toLowerCase() !== c.toUpperCase() ? [i] : []));
  return Array.from({ length: count }, (_, n) => {
    const chars = [...name];
    letters.forEach((at, bit) => {
      chars[at] = n & (1 << bit) ? chars[at].toUpperCase() : chars[at].toLowerCase();
    });
    return chars.join("");
  });
}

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

describe("zone spellings", () => {
  it("reads a zone in any letter case, and hands back the spelling it was given", () => {
    const at = new Date("2026-12-22T23:30:00Z"); // already 23 Dec in Berlin
    expect(formatDay(at, "Europe/Berlin")).toBe("23 Dec 2026");
    for (const spelling of ["EUROPE/BERLIN", "europe/berlin", "eUROPE/bERLIN"]) {
      expect(validTimeZone(spelling)).toBe(spelling);
      expect(formatDay(at, spelling)).toBe("23 Dec 2026");
      expect(isoDay(at, spelling)).toBe("2026-12-23");
    }
    expect(validTimeZone("utc")).toBe("utc");
    expect(formatDay(at, "utc")).toBe("22 Dec 2026");
  });

  it("shares one formatter between spellings of a zone", () => {
    const zone = "America/Argentina/Buenos_Aires";
    const at = new Date("2026-12-22T01:00:00Z"); // still 21 Dec in Buenos Aires
    expect(formatDay(at, zone)).toBe("21 Dec 2026");
    const before = zoneCacheStats();
    for (const spelling of caseVariants(zone, 100)) {
      expect(formatDay(at, spelling)).toBe("21 Dec 2026");
    }
    expect(zoneCacheStats().formatters).toBe(before.formatters);
  });

  it("keeps its caches bounded however a zone is spelled", () => {
    const zone = "America/Argentina/Buenos_Aires"; // 27 letters: more than 10,000 spellings
    const at = new Date("2026-12-22T01:00:00Z"); // still 21 Dec in Buenos Aires
    for (const spelling of caseVariants(zone, 10_000)) {
      expect(formatDay(at, spelling)).toBe("21 Dec 2026");
    }
    const stats = zoneCacheStats();
    expect(stats.spellings).toBeLessThanOrEqual(stats.limit);
    expect(stats.formatters).toBeLessThanOrEqual(stats.limit);
  });

  it("keeps its caches bounded however many bad zones it is asked about", () => {
    for (let n = 0; n < 10_000; n++) {
      expect(validTimeZone(`Mars/Base${n}`)).toBeNull();
    }
    const stats = zoneCacheStats();
    expect(stats.spellings).toBeLessThanOrEqual(stats.limit);
    expect(stats.formatters).toBeLessThanOrEqual(stats.limit);
    expect(formatDay(new Date("2026-12-22T23:30:00Z"), "Europe/Berlin")).toBe("23 Dec 2026");
  });

  it("checks each zone with Intl once, a bad one too", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      for (let i = 0; i < 5; i++) expect(validTimeZone("Nowhere/Land")).toBeNull();
      expect(spy).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 5; i++) expect(validTimeZone("Pacific/Fiji")).toBe("Pacific/Fiji");
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("the date line", () => {
  it("turns the day over at local midnight in the far east and the far west", () => {
    // Kiritimati is UTC+14 and Pago Pago UTC-11.
    expect(isoDay(new Date("2026-12-22T09:59:59Z"), "Pacific/Kiritimati")).toBe("2026-12-22");
    expect(isoDay(new Date("2026-12-22T10:00:00Z"), "Pacific/Kiritimati")).toBe("2026-12-23");
    expect(isoDay(new Date("2026-12-23T10:59:59Z"), "Pacific/Pago_Pago")).toBe("2026-12-22");
    expect(isoDay(new Date("2026-12-23T11:00:00Z"), "Pacific/Pago_Pago")).toBe("2026-12-23");
    // One instant is two calendar days apart on either side of the line.
    const at = new Date("2026-12-22T10:30:00Z");
    expect(isoDay(at, "Pacific/Kiritimati")).toBe("2026-12-23");
    expect(isoDay(at, "Pacific/Pago_Pago")).toBe("2026-12-21");
    expect(formatDay(at, "Pacific/Kiritimati")).toBe("23 Dec 2026");
    expect(formatDay(at, "Pacific/Pago_Pago")).toBe("21 Dec 2026");
  });

  it("counts calendar days on either side of the line", () => {
    const before = new Date("2026-12-22T09:30:00Z");
    const after = new Date("2026-12-22T10:30:00Z");
    expect(calendarDaysAgo(before, after, "Pacific/Kiritimati")).toBe(1);
    expect(calendarDaysAgo(before, after, "Pacific/Pago_Pago")).toBe(0);
  });
});

describe("a daylight-saving fall-back day", () => {
  const zone = "America/New_York";
  // Clocks went back at 06:00Z on 1 Nov 2026, so that day runs from 04:00Z to 05:00Z the next day: 25 hours.
  it("stamps the 25-hour day as one day", () => {
    expect(isoDay(new Date("2026-11-01T03:59:59Z"), zone)).toBe("2026-10-31");
    expect(isoDay(new Date("2026-11-01T04:00:00Z"), zone)).toBe("2026-11-01");
    expect(isoDay(new Date("2026-11-02T04:59:59Z"), zone)).toBe("2026-11-01");
    expect(isoDay(new Date("2026-11-02T05:00:00Z"), zone)).toBe("2026-11-02");
  });

  it("counts calendar days across it", () => {
    const early = new Date("2026-11-01T04:30:00Z");
    // 24 hours later is still the same calendar day.
    expect(calendarDaysAgo(early, new Date("2026-11-02T04:30:00Z"), zone)).toBe(0);
    expect(calendarDaysAgo(early, new Date("2026-11-02T05:30:00Z"), zone)).toBe(1);
  });
});
