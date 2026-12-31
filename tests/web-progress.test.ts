import { describe, expect, it } from "vitest";

import {
  DEFAULT_WEEKLY_GOAL,
  LEVEL_NAMES,
  POINTS,
  buildProgress,
  cleanWeeklyGoal,
  levelFloor,
  levelFor,
  levelName,
  mostSeen,
  progressGain,
  progressInputFrom,
  type ProgressInput,
  type ProgressRows,
} from "../web/lib/progress.ts";

// Wednesday 23 December 2026, midday UTC. That week's Monday is the 21st.
const NOW = new Date("2026-12-23T12:00:00Z");
const at = (iso: string) => new Date(iso);

const rows = (o: Partial<ProgressRows> = {}): ProgressRows => ({
  onboarded: false,
  applications: [],
  events: [],
  resumes: [],
  ...o,
});

const input = (o: Partial<ProgressInput> = {}): ProgressInput => ({
  onboarded: false,
  sent: 0,
  sentAt: [],
  replies: 0,
  interviews: 0,
  offers: 0,
  followUps: [],
  referrals: [],
  tailored: [],
  activity: [],
  ...o,
});

const status = (applicationId: string, toStatus: string, iso = "2026-12-01T09:00:00Z") => ({
  applicationId,
  kind: "status",
  toStatus,
  at: at(iso),
});

describe("levels", () => {
  it("start each level a little further on than the last", () => {
    expect([1, 2, 3, 4, 5, 6].map(levelFloor)).toEqual([0, 100, 250, 450, 700, 1000]);
    // Nothing below level 1.
    expect(levelFloor(0)).toBe(0);
    expect(levelFloor(-3)).toBe(0);
  });

  it("put a number of points in the level whose floor it has reached", () => {
    expect(levelFor(0)).toBe(1);
    expect(levelFor(99)).toBe(1);
    expect(levelFor(100)).toBe(2);
    expect(levelFor(249)).toBe(2);
    expect(levelFor(250)).toBe(3);
    expect(levelFor(999)).toBe(5);
    expect(levelFor(1000)).toBe(6);
  });

  it("have a name each, and keep the last name past the end of the list", () => {
    expect(levelName(1)).toBe("Scout");
    expect(levelName(LEVEL_NAMES.length)).toBe("Trailblazer");
    expect(levelName(42)).toBe("Trailblazer");
    expect(levelName(0)).toBe("Scout");
  });
});

describe("cleanWeeklyGoal", () => {
  it("keeps a whole number from 1 to 30, as a number or as the text the browser stored", () => {
    expect(cleanWeeklyGoal(7)).toBe(7);
    expect(cleanWeeklyGoal("7")).toBe(7);
    expect(cleanWeeklyGoal(" 12 ")).toBe(12);
    expect(cleanWeeklyGoal(1)).toBe(1);
    expect(cleanWeeklyGoal(30)).toBe(30);
  });

  it("falls back to the default for anything else", () => {
    for (const bad of [0, 31, -2, 3.5, "3.5", "abc", "", "  ", null, undefined, Number.NaN, {}]) {
      expect(cleanWeeklyGoal(bad)).toBe(DEFAULT_WEEKLY_GOAL);
    }
  });
});

describe("progressInputFrom", () => {
  it("counts a live application as sent, and as far along as its status", () => {
    const got = progressInputFrom(
      rows({
        applications: [
          { id: "a", status: "Applied", appliedAt: at("2026-12-10T09:00:00Z") },
          // Its date was never recorded: still sent, but on no particular day.
          { id: "b", status: "Interview", appliedAt: null },
          { id: "c", status: "Offer", appliedAt: at("2026-12-02T09:00:00Z") },
          { id: "d", status: "Responded", appliedAt: at("2026-12-03T09:00:00Z") },
        ],
      }),
    );

    expect(got.sent).toBe(4);
    expect(got.sentAt).toEqual([
      at("2026-12-10T09:00:00Z"),
      at("2026-12-02T09:00:00Z"),
      at("2026-12-03T09:00:00Z"),
    ]);
    expect(got.replies).toBe(3);
    expect(got.interviews).toBe(2);
    expect(got.offers).toBe(1);
  });

  it("lets a settled application keep the furthest status its history shows", () => {
    const got = progressInputFrom(
      rows({
        applications: [
          { id: "a", status: "Rejected", appliedAt: at("2026-11-20T09:00:00Z") },
          // Sent before dates were recorded: its history says so.
          { id: "b", status: "Discarded", appliedAt: null },
        ],
        events: [
          status("a", "Applied"),
          status("a", "Interview"),
          status("a", "Rejected"),
          status("b", "Applied"),
          status("b", "Discarded"),
        ],
      }),
    );

    expect(got.sent).toBe(2);
    expect(got.sentAt).toEqual([at("2026-11-20T09:00:00Z")]);
    expect(got.replies).toBe(1);
    expect(got.interviews).toBe(1);
    expect(got.offers).toBe(0);
  });

  it("counts nothing for a suggestion that was only ever dismissed", () => {
    const got = progressInputFrom(
      rows({
        applications: [{ id: "a", status: "Discarded", appliedAt: null }],
        events: [status("a", "Discarded")],
      }),
    );

    expect(got.sent).toBe(0);
    expect(got.replies).toBe(0);
  });

  it("takes the points back when a status set by mistake is undone", () => {
    const got = progressInputFrom(
      rows({
        applications: [
          // Marked Interview by mistake, then put back to Applied.
          { id: "a", status: "Applied", appliedAt: at("2026-12-10T09:00:00Z") },
          // Marked Applied by mistake, then put back to Evaluated.
          { id: "b", status: "Evaluated", appliedAt: at("2026-12-11T09:00:00Z") },
        ],
        events: [status("a", "Interview"), status("a", "Applied"), status("b", "Applied")],
      }),
    );

    expect(got.sent).toBe(1);
    expect(got.interviews).toBe(0);
    expect(got.replies).toBe(0);
  });

  it("counts every follow-up, and one referral request a job, dated by its first copy", () => {
    const got = progressInputFrom(
      rows({
        events: [
          { applicationId: "a", kind: "follow_up", toStatus: null, at: at("2026-12-15T09:00:00Z") },
          { applicationId: "a", kind: "follow_up", toStatus: null, at: at("2026-12-22T09:00:00Z") },
          {
            applicationId: "a",
            kind: "referral_draft",
            toStatus: null,
            at: at("2026-12-18T09:00:00Z"),
          },
          {
            applicationId: "a",
            kind: "referral_draft",
            toStatus: null,
            at: at("2026-12-16T09:00:00Z"),
          },
          {
            applicationId: "b",
            kind: "referral_draft",
            toStatus: null,
            at: at("2026-12-19T09:00:00Z"),
          },
        ],
        resumes: [at("2026-12-20T09:00:00Z")],
        onboarded: true,
      }),
    );

    expect(got.followUps).toEqual([at("2026-12-15T09:00:00Z"), at("2026-12-22T09:00:00Z")]);
    expect(got.referrals).toEqual([at("2026-12-16T09:00:00Z"), at("2026-12-19T09:00:00Z")]);
    expect(got.tailored).toEqual([at("2026-12-20T09:00:00Z")]);
    expect(got.onboarded).toBe(true);
    // Every logged action makes its day an active one.
    expect(got.activity).toHaveLength(5);
  });
});

describe("buildProgress", () => {
  it("adds up the points, in the order the breakdown shows them, leaving out what isn't done", () => {
    const view = buildProgress(
      input({
        onboarded: true,
        sent: 2,
        replies: 1,
        interviews: 1,
        followUps: [at("2026-12-01T09:00:00Z")],
        referrals: [at("2026-12-02T09:00:00Z")],
        tailored: [at("2026-12-03T09:00:00Z")],
      }),
      NOW,
      null,
    );

    expect(view.breakdown).toEqual([
      { kind: "setup", label: "Profile set up", count: 1, points: POINTS.setup },
      { kind: "application", label: "Applications sent", count: 2, points: 2 * POINTS.application },
      { kind: "tailored", label: "Résumé tailored", count: 1, points: POINTS.tailored },
      { kind: "followUp", label: "Follow-up sent", count: 1, points: POINTS.followUp },
      { kind: "referral", label: "Referral request drafted", count: 1, points: POINTS.referral },
      { kind: "reply", label: "Reply received", count: 1, points: POINTS.reply },
      { kind: "interview", label: "Interview reached", count: 1, points: POINTS.interview },
    ]);
    expect(view.points).toBe(410);
    expect(view.level).toBe(3);
    expect(view.levelName).toBe("Tracker");
    expect(view.levelFloor).toBe(250);
    expect(view.nextLevelAt).toBe(450);
  });

  it("starts a new account at level 1 with nothing earned", () => {
    const view = buildProgress(input(), NOW, null);

    expect(view.points).toBe(0);
    expect(view.level).toBe(1);
    expect(view.nextLevelAt).toBe(100);
    expect(view.breakdown).toEqual([]);
    expect(view.streak).toEqual({ days: 0, best: 0, activeToday: false });
    expect(view.weekly).toEqual({ sent: 0, goal: DEFAULT_WEEKLY_GOAL });
    expect(view.milestones.every((m) => !m.earned && m.current === 0)).toBe(true);
  });

  it("counts a streak up to today, or up to yesterday while today is still open", () => {
    const upToYesterday = buildProgress(
      input({ activity: [at("2026-12-21T10:00:00Z"), at("2026-12-22T10:00:00Z")] }),
      NOW,
      null,
    );
    expect(upToYesterday.streak).toEqual({ days: 2, best: 2, activeToday: false });

    const withToday = buildProgress(
      input({
        activity: [
          at("2026-12-21T10:00:00Z"),
          at("2026-12-22T10:00:00Z"),
          at("2026-12-23T08:00:00Z"),
        ],
      }),
      NOW,
      null,
    );
    expect(withToday.streak).toEqual({ days: 3, best: 3, activeToday: true });
  });

  it("ends a streak at a missed day, and remembers the longest one", () => {
    const view = buildProgress(
      input({
        activity: [
          // Four days running, earlier in the month.
          at("2026-12-07T10:00:00Z"),
          at("2026-12-08T10:00:00Z"),
          at("2026-12-09T10:00:00Z"),
          at("2026-12-10T10:00:00Z"),
          // Then nothing until the day before yesterday: yesterday was missed.
          at("2026-12-21T10:00:00Z"),
        ],
      }),
      NOW,
      null,
    );

    expect(view.streak).toEqual({ days: 0, best: 4, activeToday: false });
  });

  it("counts a day once however much was done on it, and from any kind of action", () => {
    const view = buildProgress(
      input({
        sentAt: [at("2026-12-23T07:00:00Z"), at("2026-12-23T09:00:00Z")],
        tailored: [at("2026-12-22T09:00:00Z")],
        followUps: [at("2026-12-21T09:00:00Z")],
        referrals: [at("2026-12-20T09:00:00Z")],
      }),
      NOW,
      null,
    );

    expect(view.streak).toEqual({ days: 4, best: 4, activeToday: true });
  });

  it("ignores a date ahead of now: a wrong clock, not a day that happened", () => {
    const view = buildProgress(input({ activity: [at("2026-12-24T10:00:00Z")] }), NOW, null);

    expect(view.streak).toEqual({ days: 0, best: 0, activeToday: false });
    expect(view.week.find((d) => d.day === "2026-12-24")).toMatchObject({
      active: false,
      future: true,
    });
  });

  it("lays the week out Monday to Sunday, marking today and the days still to come", () => {
    const view = buildProgress(input({ activity: [at("2026-12-21T10:00:00Z")] }), NOW, null);

    expect(view.week.map((d) => d.name)).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
    expect(view.week.map((d) => d.day)).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
    ]);
    expect(view.week.map((d) => d.active)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(view.week.map((d) => d.today)).toEqual([false, false, true, false, false, false, false]);
    expect(view.week.map((d) => d.future)).toEqual([false, false, false, true, true, true, true]);
  });

  it("counts days in the candidate's time zone, not the server's", () => {
    // Sunday 20 December, 16:00 UTC is Monday 21 December, 01:00 in Tokyo.
    const sentAt = [at("2026-12-20T16:00:00Z")];

    const utc = buildProgress(input({ sent: 1, sentAt }), NOW, null);
    expect(utc.weekly.sent).toBe(0);
    expect(utc.week[0]).toMatchObject({ day: "2026-12-21", active: false });

    const tokyo = buildProgress(input({ sent: 1, sentAt }), NOW, "Asia/Tokyo");
    expect(tokyo.weekly.sent).toBe(1);
    expect(tokyo.week[0]).toMatchObject({ day: "2026-12-21", active: true });
  });

  it("puts today where the candidate is: already Thursday in Auckland", () => {
    // 12:00 UTC on Wednesday is 01:00 on Thursday in Auckland (UTC+13 in December).
    const view = buildProgress(input(), NOW, "Pacific/Auckland");

    expect(view.week.find((d) => d.today)).toMatchObject({ day: "2026-12-24", name: "Thursday" });
  });

  it("counts this week's applications against the goal it was given", () => {
    const view = buildProgress(
      input({
        sent: 4,
        sentAt: [
          at("2026-12-14T09:00:00Z"), // last week
          at("2026-12-21T09:00:00Z"),
          at("2026-12-22T09:00:00Z"),
          at("2026-12-23T09:00:00Z"),
        ],
      }),
      NOW,
      null,
      8,
    );

    expect(view.weekly).toEqual({ sent: 3, goal: 8 });
  });

  it("lists the milestones in a fixed order, each with how far along it is", () => {
    const view = buildProgress(
      input({
        onboarded: true,
        sent: 7,
        replies: 1,
        interviews: 4,
        followUps: [at("2026-12-01T09:00:00Z"), at("2026-12-08T09:00:00Z")],
      }),
      NOW,
      null,
    );

    expect(view.milestones.map((m) => m.id)).toEqual([
      "setup",
      "application-1",
      "application-5",
      "application-10",
      "application-25",
      "tailored-1",
      "follow-up-3",
      "referral-1",
      "streak-5",
      "reply-1",
      "interview-1",
      "interview-3",
      "offer-1",
    ]);
    const byId = Object.fromEntries(view.milestones.map((m) => [m.id, m]));
    expect(byId["application-5"]).toMatchObject({ earned: true, current: 5, target: 5 });
    expect(byId["application-10"]).toMatchObject({ earned: false, current: 7, target: 10 });
    expect(byId["follow-up-3"]).toMatchObject({ earned: false, current: 2, target: 3 });
    // Never past its target, however far beyond it the candidate is.
    expect(byId["interview-3"]).toMatchObject({ earned: true, current: 3, target: 3 });
    expect(byId["offer-1"]).toMatchObject({ earned: false, current: 0, target: 1 });
  });

  it("earns the streak milestone from the longest run, even after it has ended", () => {
    const fiveDays = ["01", "02", "03", "04", "05"].map((d) => at(`2026-12-${d}T10:00:00Z`));
    const view = buildProgress(input({ activity: fiveDays }), NOW, null);

    expect(view.streak.days).toBe(0);
    expect(view.milestones.find((m) => m.id === "streak-5")).toMatchObject({
      earned: true,
      current: 5,
    });
  });
});

describe("progressGain", () => {
  const before = buildProgress(input({ onboarded: true, sent: 4 }), NOW, null);

  it("says what was added: points, a new level, and the milestones just earned", () => {
    const after = buildProgress(input({ onboarded: true, sent: 5 }), NOW, null);

    const gain = progressGain(before, after);

    expect(gain.points).toBe(POINTS.application);
    // 300 points to 350: from level 3 (250) and still short of level 4 (450).
    expect(gain.level).toBeNull();
    expect(gain.milestones.map((m) => m.id)).toEqual(["application-5"]);
  });

  it("names the new level when one is reached", () => {
    const after = buildProgress(input({ onboarded: true, sent: 4, interviews: 2 }), NOW, null);

    const gain = progressGain(before, after);

    expect(gain.points).toBe(2 * POINTS.interview);
    expect(gain.level).toBe(4);
    expect(gain.milestones.map((m) => m.id)).toEqual(["interview-1"]);
  });

  it("celebrates nothing when points were taken back or nothing changed", () => {
    const undone = buildProgress(input({ onboarded: true, sent: 3 }), NOW, null);

    expect(progressGain(before, undone)).toEqual({ points: 0, level: null, milestones: [] });
    expect(progressGain(before, before)).toEqual({ points: 0, level: null, milestones: [] });
  });

  it("doesn't celebrate again what comes back with an undo, only counts its points", () => {
    const high = buildProgress(input({ onboarded: true, sent: 4, interviews: 2 }), NOW, null);
    const steppedBack = mostSeen(high, before);

    const back = progressGain(steppedBack, high);
    expect(back).toEqual({ points: 2 * POINTS.interview, level: null, milestones: [] });

    const higher = buildProgress(input({ onboarded: true, sent: 9, interviews: 2 }), NOW, null);
    expect(progressGain(steppedBack, higher)).toMatchObject({
      level: 5,
      milestones: [{ id: "application-5" }],
    });
  });
});
