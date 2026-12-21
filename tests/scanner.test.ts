import { describe, expect, it } from "vitest";

import {
  BROWSER_JOB_CAP,
  companiesSafeToRetire,
  hasStructuredApi,
  slugFromAshby,
  slugFromLever,
} from "../src/lib/scanner.js";
import type { Job, ScanResult } from "../src/types.js";

describe("slugFromAshby", () => {
  it("extracts the board slug", () => {
    expect(slugFromAshby("https://jobs.ashbyhq.com/acme")).toBe("acme");
    expect(slugFromAshby("https://jobs.ashbyhq.com/acme/123?x=1")).toBe("acme");
  });

  it("returns null for non-ashby urls", () => {
    expect(slugFromAshby("https://example.com")).toBeNull();
    expect(slugFromAshby(undefined)).toBeNull();
  });
});

describe("slugFromLever", () => {
  it("extracts the board slug", () => {
    expect(slugFromLever("https://jobs.lever.co/initech")).toBe("initech");
  });

  it("returns null for non-lever urls", () => {
    expect(slugFromLever("https://example.com")).toBeNull();
  });
});

describe("hasStructuredApi", () => {
  it("is true for explicit api, ashby, or lever", () => {
    expect(hasStructuredApi({ name: "a", api: "https://x" })).toBe(true);
    expect(hasStructuredApi({ name: "b", careers_url: "https://jobs.ashbyhq.com/b" })).toBe(true);
    expect(hasStructuredApi({ name: "c", careers_url: "https://jobs.lever.co/c" })).toBe(true);
  });

  it("is false for unsupported boards", () => {
    expect(hasStructuredApi({ name: "d", careers_url: "https://careers.d.com" })).toBe(false);
  });
});

describe("companiesSafeToRetire", () => {
  function jobs(company: string, count: number): Job[] {
    return Array.from({ length: count }, (_, i) => ({
      company,
      title: `Engineer ${i}`,
      url: `https://example.com/${company}/${i}`,
      location: "Remote",
      source: "test",
    }));
  }
  function result(
    name: string,
    method: ScanResult["method"],
    count: number,
    error = "",
  ): ScanResult {
    return { company: { name }, method, jobs: jobs(name, count), error };
  }

  it("retires a company whose structured board was read without error", () => {
    expect(companiesSafeToRetire([result("Acme", "greenhouse", 12)], [])).toEqual(["Acme"]);
    expect(companiesSafeToRetire([result("Acme", "lever", 0)], [])).toEqual(["Acme"]);
  });

  it("never retires a company whose structured call failed, even when the browser fallback worked", () => {
    const structured = [result("Acme", "greenhouse", 0, "503 Service Unavailable")];
    const browser = [result("Acme", "browser", 5)];

    expect(companiesSafeToRetire(structured, browser)).toEqual([]);
  });

  it("skips a structured result for a board that isn't supported", () => {
    expect(companiesSafeToRetire([result("Acme", "unsupported", 0)], [])).toEqual([]);
  });

  it("skips a browser-only company whose page returned no jobs", () => {
    expect(companiesSafeToRetire([], [result("Globex", "browser", 0)])).toEqual([]);
  });

  it("skips a browser-only company whose results hit the cap, since the list may be cut off", () => {
    expect(companiesSafeToRetire([], [result("Globex", "browser", BROWSER_JOB_CAP)])).toEqual([]);
    expect(companiesSafeToRetire([], [result("Globex", "browser", BROWSER_JOB_CAP - 1)])).toEqual([
      "Globex",
    ]);
  });

  it("retires a browser-only company with some jobs under the cap and no error", () => {
    expect(companiesSafeToRetire([], [result("Globex", "browser", 5)])).toEqual(["Globex"]);
  });

  it("skips a browser-only company whose scrape failed", () => {
    expect(companiesSafeToRetire([], [result("Globex", "browser", 5, "timeout")])).toEqual([]);
  });

  it("returns each company once, mixing structured and browser-only", () => {
    const structured = [
      result("Acme", "ashby", 3),
      result("Initech", "lever", 0, "429 Too Many Requests"),
    ];
    const browser = [
      result("Initech", "browser", 8),
      result("Globex", "browser", 5),
      result("Hooli", "browser", 0),
    ];

    expect(companiesSafeToRetire(structured, browser)).toEqual(["Acme", "Globex"]);
  });
});
