import { describe, expect, it } from "vitest";

import {
  canAskForReferral,
  showsAppliedLine,
  showsClosedNotice,
} from "../web/lib/tracker-rules.ts";

const CLOSED = "2026-12-10T00:00:00.000Z";
const APPLIED = "2026-12-01T10:00:00.000Z";

describe("showsClosedNotice", () => {
  it.each(["evaluated", "applied", "skip"])("shows for a closed posting on a %s job", (status) => {
    expect(showsClosedNotice({ normStatus: status, postingClosedAt: CLOSED })).toBe(true);
  });

  it.each(["responded", "interview", "offer", "rejected", "discarded"])(
    "stays quiet for a %s job",
    (status) => {
      expect(showsClosedNotice({ normStatus: status, postingClosedAt: CLOSED })).toBe(false);
    },
  );

  it("stays quiet when the posting hasn't closed", () => {
    expect(showsClosedNotice({ normStatus: "applied", postingClosedAt: null })).toBe(false);
  });
});

describe("showsAppliedLine", () => {
  it.each(["applied", "responded", "interview", "offer", "rejected", "discarded"])(
    "shows the applied date on a %s job",
    (status) => {
      expect(showsAppliedLine({ normStatus: status, appliedAt: APPLIED })).toBe(true);
    },
  );

  it.each(["evaluated", "skip"])(
    "hides the applied date once the job is moved back to %s",
    (status) => {
      expect(showsAppliedLine({ normStatus: status, appliedAt: APPLIED })).toBe(false);
    },
  );

  it("shows nothing when there is no applied date", () => {
    expect(showsAppliedLine({ normStatus: "applied", appliedAt: null })).toBe(false);
  });
});

describe("canAskForReferral", () => {
  it.each(["APPLY_NOW", "APPLY_WITH_TWEAKS"])("offers it for a %s job", (recommendation) => {
    expect(canAskForReferral({ normStatus: "evaluated", recommendation })).toBe(true);
    expect(canAskForReferral({ normStatus: "applied", recommendation })).toBe(true);
  });

  it.each(["MONITOR", "SKIP", "", null, undefined])(
    "doesn't offer it for a job graded %j",
    (recommendation) => {
      expect(canAskForReferral({ normStatus: "evaluated", recommendation })).toBe(false);
    },
  );

  it.each(["responded", "interview", "offer", "rejected", "discarded", "skip"])(
    "doesn't offer it once the job is %s",
    (status) => {
      expect(canAskForReferral({ normStatus: status, recommendation: "APPLY_NOW" })).toBe(false);
    },
  );
});
