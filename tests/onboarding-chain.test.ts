import { describe, expect, it } from "vitest";

import { stepAfterRun, stepAfterUnseenRun } from "../web/lib/onboarding-chain.ts";

const scanned = { scanDone: true, evaluateDone: false, scoredCount: 0 };
const partlyScored = { scanDone: true, evaluateDone: false, scoredCount: 40 };
const allScored = { scanDone: true, evaluateDone: true, scoredCount: 50 };

describe("stepAfterRun", () => {
  it("scores the roles a successful scan found", () => {
    expect(stepAfterRun("scan:fallback", "succeeded", scanned)).toBe("score");
    expect(stepAfterRun("scan", "succeeded", scanned)).toBe("score");
  });

  it("shows results after scoring, even when some roles stayed unscored", () => {
    expect(stepAfterRun("evaluate:all", "succeeded", allScored)).toBe("done");
    // e.g. pages it couldn't read or model errors: re-running would loop.
    expect(stepAfterRun("evaluate:all", "succeeded", partlyScored)).toBe("done");
  });

  it("never retries a refused, failed or canceled run on its own", () => {
    for (const outcome of ["refused", "failed", "canceled"] as const) {
      expect(stepAfterRun("evaluate:all", outcome, partlyScored), outcome).toBe("idle");
      expect(stepAfterRun("scan:fallback", outcome, scanned), outcome).toBe("idle");
    }
  });

  it("shows results whenever every role is settled", () => {
    expect(stepAfterRun("evaluate:all", "refused", allScored)).toBe("done");
  });

  it("waits for a click when a scan found nothing", () => {
    expect(
      stepAfterRun("scan:fallback", "succeeded", {
        scanDone: false,
        evaluateDone: false,
        scoredCount: 0,
      }),
    ).toBe("idle");
  });
});

describe("stepAfterUnseenRun", () => {
  it("scores once after a scan that finished unseen", () => {
    expect(stepAfterUnseenRun("scanning", scanned)).toBe("score");
  });

  it("never restarts scoring that finished unseen", () => {
    expect(stepAfterUnseenRun("scoring", partlyScored)).toBe("done");
    expect(stepAfterUnseenRun("scoring", scanned)).toBe("idle");
    expect(stepAfterUnseenRun("scoring", allScored)).toBe("done");
  });
});
