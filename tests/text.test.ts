import { describe, expect, it, vi } from "vitest";

import { slugify, today } from "../src/lib/text.js";

describe("slugify", () => {
  it("produces a url-safe slug", () => {
    expect(slugify("Hello World! 2026")).toBe("hello-world-2026");
    expect(slugify("--Trim--")).toBe("trim");
  });
});

describe("today", () => {
  it("returns an ISO date string", () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("stamps today in the zone it is given", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T20:00:00Z") });
    try {
      expect(today()).toBe("2026-12-22");
      expect(today("Asia/Kolkata")).toBe("2026-12-23");
      expect(today("Mars/Base")).toBe("2026-12-22");
    } finally {
      vi.useRealTimers();
    }
  });
});
