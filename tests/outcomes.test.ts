import { describe, expect, it } from "vitest";

import { summariseOutcomes, type OutcomeEvent } from "../src/lib/outcomes.js";

let tick = 0;

/** An event a little later than the previous one, so order is easy to read. */
function event(
  applicationId: string,
  toStatus: string | null,
  recommendation: string | null,
  at: Date = new Date(Date.UTC(2026, 11, 1, 10, 0, tick++)),
): OutcomeEvent {
  return { applicationId, toStatus, recommendation, at };
}

describe("summariseOutcomes", () => {
  it("groups each application by its grade when applied", () => {
    const rows = summariseOutcomes([
      event("a", "Applied", "APPLY_NOW"),
      event("a", "Responded", "APPLY_NOW"),
      event("b", "Applied", "APPLY_NOW"),
      event("c", "Applied", "MONITOR"),
      event("c", "Interview", "MONITOR"),
      event("c", "Offer", "MONITOR"),
    ]);

    expect(rows).toEqual([
      { grade: "APPLY_NOW", applied: 2, replied: 1, interviewed: 0, offered: 0 },
      { grade: "MONITOR", applied: 1, replied: 1, interviewed: 1, offered: 1 },
    ]);
  });

  it("counts a rejection as a reply but not an interview", () => {
    const rows = summariseOutcomes([
      event("a", "Applied", "APPLY_WITH_TWEAKS"),
      event("a", "Rejected", "APPLY_WITH_TWEAKS"),
    ]);

    expect(rows).toEqual([
      { grade: "APPLY_WITH_TWEAKS", applied: 1, replied: 1, interviewed: 0, offered: 0 },
    ]);
  });

  it("skips jobs that were never applied to", () => {
    const rows = summariseOutcomes([
      event("a", "Evaluated", "APPLY_NOW"),
      event("a", "Discarded", "APPLY_NOW"),
      event("b", "Applied", "SKIP"),
    ]);

    expect(rows).toEqual([{ grade: "SKIP", applied: 1, replied: 0, interviewed: 0, offered: 0 }]);
  });

  it("uses the grade at application time even if the job was re-scored later", () => {
    const rows = summariseOutcomes([
      event("a", "Applied", "MONITOR"),
      event("a", "Applied", "APPLY_NOW"),
      event("a", "Responded", "APPLY_NOW"),
    ]);

    expect(rows).toEqual([
      { grade: "MONITOR", applied: 1, replied: 1, interviewed: 0, offered: 0 },
    ]);
  });

  it("puts unknown grades after SKIP, in alphabetical order, and Unscored last", () => {
    const rows = summariseOutcomes([
      event("a", "Applied", null),
      event("b", "Applied", "   "),
      event("c", "Applied", "ZZZ_NEW"),
      event("d", "Applied", "AAA_NEW"),
      event("e", "Applied", "SKIP"),
      event("f", "Applied", "APPLY_NOW"),
    ]);

    expect(rows.map((row) => row.grade)).toEqual([
      "APPLY_NOW",
      "SKIP",
      "AAA_NEW",
      "ZZZ_NEW",
      "Unscored",
    ]);
    expect(rows.find((row) => row.grade === "Unscored")?.applied).toBe(2);
  });

  it("sorts each application's events by time instead of trusting the input order", () => {
    const rows = summariseOutcomes([
      // Newest first, and the reply is listed before the application it follows.
      event("a", "Offer", "APPLY_NOW", new Date("2026-12-10T10:00:00Z")),
      event("a", "Applied", "APPLY_NOW", new Date("2026-12-05T10:00:00Z")),
      event("a", "Applied", "SKIP", new Date("2026-12-07T10:00:00Z")),
      // The reply is the first move into an applied-or-later status, so it is
      // where the job starts, and it counts as a reply itself.
      event("b", "Responded", "MONITOR", new Date("2026-12-01T10:00:00Z")),
      event("b", "Applied", "MONITOR", new Date("2026-12-02T10:00:00Z")),
    ]);

    expect(rows).toEqual([
      { grade: "APPLY_NOW", applied: 1, replied: 1, interviewed: 1, offered: 1 },
      { grade: "MONITOR", applied: 1, replied: 1, interviewed: 0, offered: 0 },
    ]);
  });

  it("counts a job that went straight to interview", () => {
    const rows = summariseOutcomes([
      event("a", "Evaluated", "APPLY_NOW"),
      event("a", "Interview", "APPLY_NOW"),
    ]);

    expect(rows).toEqual([
      { grade: "APPLY_NOW", applied: 1, replied: 1, interviewed: 1, offered: 0 },
    ]);
  });

  it("counts a job that went straight to a reply, or straight to an offer", () => {
    const rows = summariseOutcomes([
      event("a", "Evaluated", "MONITOR"),
      event("a", "Responded", "MONITOR"),
      event("b", "Evaluated", "MONITOR"),
      event("b", "Offer", "MONITOR"),
    ]);

    expect(rows).toEqual([
      { grade: "MONITOR", applied: 2, replied: 2, interviewed: 1, offered: 1 },
    ]);
  });

  it("takes the grade from the first applied-or-later event, not from an earlier Evaluated one", () => {
    const rows = summariseOutcomes([
      event("a", "Evaluated", "SKIP"),
      event("a", "Interview", "APPLY_NOW"),
    ]);

    expect(rows).toEqual([
      { grade: "APPLY_NOW", applied: 1, replied: 1, interviewed: 1, offered: 0 },
    ]);
  });

  it("still skips a job that was only rejected or discarded without ever being applied to", () => {
    const rows = summariseOutcomes([
      event("a", "Evaluated", "APPLY_NOW"),
      event("a", "Rejected", "APPLY_NOW"),
      event("b", "Evaluated", "APPLY_NOW"),
      event("b", "Discarded", "APPLY_NOW"),
    ]);

    expect(rows).toEqual([]);
  });
});
