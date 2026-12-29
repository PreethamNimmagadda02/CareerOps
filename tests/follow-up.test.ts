import { describe, expect, it } from "vitest";

import { followUpState, type FollowUpInput } from "../src/lib/follow-up.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const APPLIED = new Date("2026-12-01T10:00:00Z");

const NUDGE_1 = "No reply after a week. A short, polite follow-up is worth sending.";
const NUDGE_2 =
  "Still no reply. One last follow-up is reasonable; after that, put your energy elsewhere.";

function input(overrides: Partial<FollowUpInput> = {}): FollowUpInput {
  return {
    status: "Applied",
    appliedAt: APPLIED,
    lastFollowUpAt: null,
    postingClosedAt: null,
    ...overrides,
  };
}

const after = (ms: number) => new Date(APPLIED.getTime() + ms);

describe("followUpState", () => {
  it("isn't due before a week has passed", () => {
    const state = followUpState(input(), after(6 * DAY + 23 * HOUR));
    expect(state).toEqual({ due: false, nudge: null, message: null, dueSince: null });
  });

  it("is due a week after applying", () => {
    const state = followUpState(input(), after(7 * DAY));
    expect(state.due).toBe(true);
    expect(state.nudge).toBe(1);
    expect(state.message).toBe(NUDGE_1);
    expect(state.dueSince).toEqual(after(7 * DAY));
  });

  it("keeps the first nudge showing until three weeks after applying", () => {
    const state = followUpState(input(), after(21 * DAY - 1));
    expect(state.due).toBe(true);
    expect(state.nudge).toBe(1);
    expect(state.dueSince).toEqual(after(7 * DAY));
  });

  it("moves the next nudge a week past the follow-up", () => {
    const lastFollowUpAt = after(8 * DAY);

    expect(followUpState(input({ lastFollowUpAt }), after(14 * DAY)).due).toBe(false);

    const state = followUpState(input({ lastFollowUpAt }), after(15 * DAY));
    expect(state.due).toBe(true);
    expect(state.nudge).toBe(2);
    expect(state.message).toBe(NUDGE_2);
    expect(state.dueSince).toEqual(after(15 * DAY));
  });

  it("stops nudging three weeks after applying", () => {
    expect(followUpState(input(), after(21 * DAY))).toEqual({
      due: false,
      nudge: null,
      message: null,
      dueSince: null,
    });
    expect(followUpState(input({ lastFollowUpAt: after(8 * DAY) }), after(21 * DAY)).due).toBe(
      false,
    );
  });

  it("never nudges once the employer replied or the job closed", () => {
    const now = after(10 * DAY);
    expect(followUpState(input({ status: "Responded" }), now).due).toBe(false);
    expect(followUpState(input({ postingClosedAt: after(9 * DAY) }), now).due).toBe(false);
  });

  it("ignores a follow-up recorded before the current application date", () => {
    const state = followUpState(input({ lastFollowUpAt: after(-3 * DAY) }), after(7 * DAY));
    expect(state.due).toBe(true);
    expect(state.nudge).toBe(1);
    expect(state.message).toBe(NUDGE_1);
  });

  it("isn't due without an applied date", () => {
    const state = followUpState(input({ appliedAt: null }), after(30 * DAY));
    expect(state.due).toBe(false);
    expect(state.nudge).toBeNull();
  });

  it("accepts ISO strings from the API", () => {
    const state = followUpState(
      {
        status: "Applied",
        appliedAt: APPLIED.toISOString(),
        lastFollowUpAt: after(8 * DAY).toISOString(),
        postingClosedAt: null,
      },
      after(15 * DAY),
    );
    expect(state.due).toBe(true);
    expect(state.nudge).toBe(2);
  });

  it("treats an unparseable date string like null", () => {
    // Bad applied date: nothing to count from.
    expect(followUpState(input({ appliedAt: "not a date" }), after(10 * DAY)).due).toBe(false);

    // Bad follow-up date: no follow-up counted, so nudge 1 stands.
    const noFollowUp = followUpState(input({ lastFollowUpAt: "not a date" }), after(10 * DAY));
    expect(noFollowUp.due).toBe(true);
    expect(noFollowUp.nudge).toBe(1);

    // Bad closed date: the posting isn't treated as closed.
    expect(followUpState(input({ postingClosedAt: "not a date" }), after(10 * DAY)).due).toBe(true);
  });
});
