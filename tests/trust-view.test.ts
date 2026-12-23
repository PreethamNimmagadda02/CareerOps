import { describe, expect, it } from "vitest";

import type { Application } from "../web/lib/types.ts";
import {
  byScoreThenTrust,
  filterLikelyStale,
  hiddenStaleNote,
  trustLabel,
} from "../web/lib/trust-view.ts";

const NOW = new Date("2026-12-22T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

function app(o: Partial<Application>): Application {
  return {
    num: "n",
    date: "2026-12-01",
    company: "Acme",
    role: "Engineer",
    scoreRaw: "N/A",
    score: null,
    status: "Evaluated",
    normStatus: "evaluated",
    hasPdf: false,
    tailorStatus: null,
    tailoredPdf: false,
    reportNumber: null,
    reportPath: null,
    reportUrl: null,
    jobUrl: null,
    location: null,
    notes: null,
    manual: false,
    jdError: null,
    appliedAt: null,
    lastFollowUpAt: null,
    postingClosedAt: null,
    trustLevel: null,
    trustReasons: [],
    postingPostedAt: null,
    postingFirstSeenAt: null,
    eligibility: null,
    ...o,
  };
}

describe("trustLabel", () => {
  it("labels a high-trust listing with its age, in a neutral tone", () => {
    expect(
      trustLabel(
        {
          trustLevel: "high",
          trustReasons: [],
          postingPostedAt: ago(3).toISOString(),
          postingFirstSeenAt: ago(1).toISOString(),
        },
        NOW,
      ),
    ).toEqual({ text: "Posted 3 days ago", tone: "neutral" });
  });

  it("labels a low-trust listing with its reasons, as a caution", () => {
    expect(
      trustLabel(
        {
          trustLevel: "low",
          trustReasons: ["Listed for 5 months", "Posted again 3 times"],
          postingPostedAt: ago(150).toISOString(),
          postingFirstSeenAt: ago(150).toISOString(),
        },
        NOW,
      ),
    ).toEqual({ text: "Listed for 5 months · Posted again 3 times", tone: "caution" });
  });

  it("leads a medium label with the age when no reason is about age", () => {
    expect(
      trustLabel(
        {
          trustLevel: "medium",
          trustReasons: [
            "Posted again once",
            "Most of this company's listings are over 3 months old",
          ],
          postingPostedAt: null,
          postingFirstSeenAt: ago(20).toISOString(),
        },
        NOW,
      )?.text,
    ).toBe(
      "First seen 20 days ago · Posted again once · Most of this company's listings are over 3 months old",
    );
  });

  it("labels the age in the zone it is given", () => {
    const rated = {
      trustLevel: "high" as const,
      trustReasons: [],
      postingPostedAt: "2026-12-21T20:00:00Z",
      postingFirstSeenAt: null,
    };
    expect(trustLabel(rated, NOW, "Asia/Kolkata")?.text).toBe("Posted today");
    expect(trustLabel(rated, NOW)?.text).toBe("Posted yesterday");
  });

  it("leads with no age when the stored date can't be read", () => {
    const rated = {
      trustLevel: "high" as const,
      trustReasons: [],
      postingPostedAt: "not a date",
      postingFirstSeenAt: null,
    };
    expect(trustLabel(rated, NOW)).toEqual({ text: "", tone: "neutral" });
  });

  it("shows nothing for a job with no rated listing", () => {
    expect(
      trustLabel(
        { trustLevel: null, trustReasons: [], postingPostedAt: null, postingFirstSeenAt: null },
        NOW,
      ),
    ).toBeNull();
  });
});

describe("byScoreThenTrust", () => {
  it("sorts low-trust jobs below others with the same score, and only then", () => {
    const a = app({ num: "a", score: 4.2, trustLevel: "low" });
    const b = app({ num: "b", score: 4.2, trustLevel: "high" });
    const c = app({ num: "c", score: 4.5, trustLevel: "low" });
    const d = app({ num: "d", score: null, trustLevel: "medium" });
    expect([a, d, b, c].sort(byScoreThenTrust).map((x) => x.num)).toEqual(["c", "b", "a", "d"]);
  });
});

describe("filterLikelyStale", () => {
  it("hides only likely-stale listings, and only when asked", () => {
    const apps = [
      app({ num: "a", trustLevel: "low" }),
      app({ num: "b", trustLevel: "medium" }),
      app({ num: "c", trustLevel: null }),
    ];
    expect(filterLikelyStale(apps, false)).toEqual({ shown: apps, hidden: 0 });
    expect(filterLikelyStale(apps, true)).toEqual({ shown: [apps[1], apps[2]], hidden: 1 });
  });
});

describe("a response from a server without listing trust", () => {
  // During a rolling deploy a new page can get its jobs from the old server.
  const TRUST_FIELDS = ["trustLevel", "trustReasons", "postingPostedAt", "postingFirstSeenAt"];
  const fromOldServer = (o: Partial<Application>) =>
    Object.fromEntries(
      Object.entries(app(o)).filter(([key]) => !TRUST_FIELDS.includes(key)),
    ) as unknown as Application;

  it("shows no label, and doesn't throw", () => {
    expect(trustLabel(fromOldServer({}), NOW)).toBeNull();
  });

  it("still sorts and filters", () => {
    const a = fromOldServer({ num: "a", score: 3.1 });
    const b = fromOldServer({ num: "b", score: 4.2 });
    expect([a, b].sort(byScoreThenTrust).map((x) => x.num)).toEqual(["b", "a"]);
    expect(filterLikelyStale([a, b], true)).toEqual({ shown: [a, b], hidden: 0 });
  });
});

describe("hiddenStaleNote", () => {
  it("says how many listings it hid", () => {
    expect(hiddenStaleNote(0)).toBeNull();
    expect(hiddenStaleNote(1)).toBe("1 likely-stale listing hidden");
    expect(hiddenStaleNote(3)).toBe("3 likely-stale listings hidden");
  });
});
