import { describe, expect, it } from "vitest";

import { isSetUp, scoreLabel } from "../web/lib/setup.ts";
import type { OnboardingState } from "../web/lib/types.ts";

/** A user with 10 roles found, `scored` of them scored. */
const state = (scored: number, over: Partial<OnboardingState> = {}): OnboardingState => ({
  profile: { done: true, missing: [], started: true },
  keywords: { done: true, count: 3 },
  scan: { done: true, count: 10 },
  evaluate: { done: scored === 10, count: scored, strong: 0, pending: 10 - scored },
  topScore: null,
  nextStep: scored === 10 ? "done" : "evaluate",
  complete: scored === 10,
  ...over,
});

describe("isSetUp", () => {
  it("is so once every role is scored", () => {
    expect(isSetUp(state(10))).toBe(true);
  });

  it("stays so when a later scan finds roles that aren't scored yet", () => {
    expect(isSetUp(state(6))).toBe(true);
  });

  it("isn't before the first score", () => {
    expect(isSetUp(state(0))).toBe(false);
  });

  it("isn't when the profile or the job preferences no longer say enough to match on", () => {
    const profile = { done: false, missing: ["CV"], started: true };
    expect(isSetUp(state(6, { profile, nextStep: "profile" }))).toBe(false);
    expect(isSetUp(state(6, { keywords: { done: false, count: 0 } }))).toBe(false);
  });
});

describe("scoreLabel", () => {
  it("says how many roles wait for a score", () => {
    expect(scoreLabel(164)).toBe("Score 164 roles");
    expect(scoreLabel(1)).toBe("Score 1 role");
    expect(scoreLabel(0)).toBe("Score matches");
  });
});
