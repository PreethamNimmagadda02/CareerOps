import { describe, expect, it } from "vitest";

import {
  hasMoreMatches,
  ALERTS_POLL_MS,
  ALERTS_TICK_MS,
  alertsFromPoll,
  badgeText,
  foundAgo,
  MARKED_SEEN_ANNOUNCEMENT,
  nextPollAction,
  stripSummary,
} from "../web/lib/alerts-view.ts";
import type { AlertItemView } from "../web/lib/types.ts";

const NOW = new Date("2026-12-22T12:00:00Z");
const ago = (ms: number) => foundAgo(new Date(NOW.getTime() - ms), NOW);

describe("alerts view helpers", () => {
  it("says how long ago a match was found, in plain words", () => {
    expect(ago(30_000)).toBe("found just now");
    expect(ago(-60_000)).toBe("found just now"); // clock skew
    expect(ago(60_000)).toBe("found 1 minute ago");
    expect(ago(59 * 60_000 + 59_000)).toBe("found 59 minutes ago");
    expect(ago(3_600_000)).toBe("found 1 hour ago");
    expect(ago(5 * 3_600_000 + 59 * 60_000)).toBe("found 5 hours ago");
    expect(ago(86_400_000)).toBe("found 1 day ago");
    expect(ago(3 * 86_400_000)).toBe("found 3 days ago");
    expect(ago(29 * 86_400_000)).toBe("found 29 days ago");
  });

  it("shows the date once a match is 30 days old, as the listing age does", () => {
    expect(ago(30 * 86_400_000)).toBe("found 22 Nov 2026");
  });

  it("dates an old match in the user's time zone", () => {
    const foundAt = new Date("2026-11-21T20:00:00Z");
    expect(foundAgo(foundAt, NOW, "Asia/Tokyo")).toBe("found 22 Nov 2026");
    expect(foundAgo(foundAt, NOW)).toBe("found 21 Nov 2026");
    const recent = new Date(NOW.getTime() - 5 * 3_600_000);
    expect(foundAgo(recent, NOW, "Asia/Tokyo")).toBe("found 5 hours ago");
  });

  it("doesn't date a match whose time can't be read", () => {
    const bad = new Date("garbage");
    expect(foundAgo(bad, NOW)).toBe("found earlier");
    expect(foundAgo(bad, NOW, "Asia/Tokyo")).toBe("found earlier");
    expect(foundAgo(new Date("2026-11-21T20:00:00Z"), bad)).toBe("found earlier");
  });

  it("hides the badge at zero and caps it at 99+", () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(1)).toBe("1");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
  });

  it("polls every 5 minutes, only while the tab is visible", () => {
    const t = NOW.getTime();
    expect(ALERTS_POLL_MS).toBe(300_000);
    expect(ALERTS_TICK_MS).toBe(30_000);
    expect(nextPollAction("hidden", null, t)).toBe("wait");
    expect(nextPollAction("visible", null, t)).toBe("fetch");
    expect(nextPollAction("visible", t - 299_999, t)).toBe("wait");
    expect(nextPollAction("visible", t - 300_000, t)).toBe("fetch");
    expect(nextPollAction("hidden", t - 900_000, t)).toBe("wait");
  });

  it("sums up the strip", () => {
    expect(stripSummary(1, 1)).toBe("1 new match since your last visit");
    expect(stripSummary(3, 3)).toBe("3 new matches since your last visit");
    expect(stripSummary(14, 10)).toBe(
      "14 new matches since your last visit · showing the newest 10",
    );
  });

  it("announces a cleared list in the words of the button that cleared it", () => {
    expect(MARKED_SEEN_ANNOUNCEMENT).toBe("Marked all new matches as seen.");
  });

  it("stores a poll's count and list together, empties both when signed out, and keeps both on errors", () => {
    const item: AlertItemView = {
      id: "a1",
      company: "Acme",
      role: "Staff Engineer",
      url: "https://jobs.example.com/a1",
      score: 4.3,
      recommendation: "APPLY_NOW",
      foundAt: "2026-12-22T07:00:00.000Z",
    };

    expect(alertsFromPoll(200, { count: 14, items: [item] })).toEqual({
      count: 14,
      items: [item],
    });
    expect(alertsFromPoll(401, null)).toEqual({ count: 0, items: [] });
    // null means "keep what's shown".
    expect(alertsFromPoll(500, null)).toBeNull();
    expect(alertsFromPoll(503, null)).toBeNull();
    // A count is never stored without the list it belongs to, or the other way round.
    expect(alertsFromPoll(200, { count: 3 })).toBeNull();
    expect(alertsFromPoll(200, { items: [item] })).toBeNull();
    expect(alertsFromPoll(200, null)).toBeNull();
  });
});

describe("hasMoreMatches", () => {
  it("is true when a poll finds more than the one before it", () => {
    expect(hasMoreMatches(3, 4)).toBe(true);
    expect(hasMoreMatches(0, 1)).toBe(true);
  });

  it("is false when nothing new was found", () => {
    expect(hasMoreMatches(4, 4)).toBe(false);
    expect(hasMoreMatches(4, 0)).toBe(false);
  });

  it("is false for the first answer, which has nothing to be compared with", () => {
    expect(hasMoreMatches(null, 8)).toBe(false);
    expect(hasMoreMatches(null, null)).toBe(false);
  });
});
