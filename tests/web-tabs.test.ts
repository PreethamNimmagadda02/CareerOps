/** Which jobs belong under each of the dashboard's tabs. */
import { describe, expect, it } from "vitest";

import { inTab } from "../web/lib/tabs.ts";
import type { Application } from "../web/lib/types.ts";

const job = (status: string, more: Partial<Application> = {}) =>
  ({ status, score: 4.5, recommendation: "APPLY_NOW", ...more }) as Application;

describe("Apply now", () => {
  it("holds a strong job that nothing was done about yet", () => {
    expect(inTab(job("Evaluated"), "apply")).toBe(true);
    expect(inTab(job("Evaluated", { recommendation: null, score: 4 }), "apply")).toBe(true);
  });

  it.each(["Applied", "Responded", "Interview", "Offer", "Rejected", "Discarded", "SKIP"])(
    "lets go of a job that is %s",
    (status) => {
      expect(inTab(job(status), "apply")).toBe(false);
      expect(inTab(job(status, { recommendation: null }), "apply")).toBe(false);
    },
  );

  it("goes by the verdict before the score", () => {
    expect(inTab(job("Evaluated", { recommendation: "SKIP" }), "apply")).toBe(false);
    expect(inTab(job("Evaluated", { score: 3.1 }), "apply")).toBe(true);
    expect(inTab(job("Evaluated", { recommendation: null, score: null }), "apply")).toBe(false);
  });
});
