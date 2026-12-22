import { beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres: the SQL itself is checked against a live
// database in the plan's last task. These tests pin what is asked and what comes back.
vi.mock("../src/lib/db.js", () => ({
  db: { $queryRaw: vi.fn(), user: { updateMany: vi.fn() } },
}));

import { db } from "../src/lib/db.js";
import {
  ALERT_STRIP_LIMIT,
  LAST_ACTIVE_BUMP_MS,
  markAlertsSeen,
  newMatchesForUser,
  setAlertsEnabled,
  touchLastActive,
} from "../src/lib/alerts.js";

const NOW = new Date("2026-12-22T12:00:00Z");

/** The SQL text of the first query, with each bound value shown as "?". */
const sql = () =>
  (vi.mocked(db.$queryRaw).mock.calls[0][0] as unknown as TemplateStringsArray).join("?");

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(db.$queryRaw).mockResolvedValue([]);
});

describe("newMatchesForUser", () => {
  it("shows ten jobs in the strip", () => {
    expect(ALERT_STRIP_LIMIT).toBe(10);
  });

  it("returns the newest items and the full count", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([
      {
        id: "a1",
        company: "Acme",
        role: "SWE",
        url: "u",
        score: 4.4,
        recommendation: "APPLY_NOW",
        foundAt: NOW,
        total: 14n,
      },
    ]);

    expect(await newMatchesForUser("u1", 10)).toEqual({
      count: 14,
      items: [
        {
          id: "a1",
          company: "Acme",
          role: "SWE",
          url: "u",
          score: 4.4,
          recommendation: "APPLY_NOW",
          foundAt: NOW,
        },
      ],
    });
  });

  it("returns zero when nothing is new", async () => {
    expect(await newMatchesForUser("u1", 10)).toEqual({ count: 0, items: [] });
  });

  it("keeps an unscored match's null grade", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([
      {
        id: "a2",
        company: "Beta",
        role: "PM",
        url: "v",
        score: null,
        recommendation: "APPLY_WITH_TWEAKS",
        foundAt: NOW,
        total: 1n,
      },
    ]);

    const { items } = await newMatchesForUser("u1", 10);

    expect(items[0].score).toBeNull();
  });

  it("checks every rule of 'new', counting unrated postings and rows as not low and not blocked", async () => {
    await newMatchesForUser("u1", 10);

    for (const part of [
      'JOIN "Posting" p ON p.url = a.url',
      'a."evaluatedAt" > COALESCE(u."alertsSeenAt", u."onboardedAt")',
      "a.recommendation IN ('APPLY_NOW', 'APPLY_WITH_TWEAKS')",
      "a.status = 'Evaluated'",
      "a.\"eligibilityStatus\" IS DISTINCT FROM 'blocked'",
      "NOT a.manual",
      "p.active",
      "p.\"trustLevel\" IS DISTINCT FROM 'low'",
    ]) {
      expect(sql()).toContain(part);
    }
  });

  it("asks for this user's rows only, newest found first", async () => {
    await newMatchesForUser("u1", 10);

    expect(sql()).toContain('a."userId" = ?');
    expect(sql()).toContain('ORDER BY a."createdAt" DESC, a.id DESC');
    expect(vi.mocked(db.$queryRaw).mock.calls[0].slice(1)).toEqual(["u1", 10]);
  });

  it("keeps the page between 1 and 50", async () => {
    await newMatchesForUser("u1", 500);
    await newMatchesForUser("u1", 0);
    await newMatchesForUser("u1", -3);
    await newMatchesForUser("u1", 2.9);

    const taken = vi.mocked(db.$queryRaw).mock.calls.map((call) => call[2]);
    expect(taken).toEqual([50, 1, 1, 2]);
  });

  it("falls back to the strip size when the limit isn't a number", async () => {
    await newMatchesForUser("u1", NaN);

    // A NaN would otherwise reach Postgres as the bound LIMIT.
    expect(vi.mocked(db.$queryRaw).mock.calls[0][2]).toBe(10);
  });
});

describe("touchLastActive", () => {
  it("bumps lastActiveAt only when it is unset or over an hour old", async () => {
    vi.mocked(db.user.updateMany).mockResolvedValue({ count: 1 });

    expect(await touchLastActive("u1", NOW)).toBe(true);

    expect(LAST_ACTIVE_BUMP_MS).toBe(3_600_000);
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: "u1",
        OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: new Date("2026-12-22T11:00:00Z") } }],
      },
      data: { lastActiveAt: NOW },
    });
  });

  it("returns false when the last bump was recent, and when there is no such user", async () => {
    vi.mocked(db.user.updateMany).mockResolvedValue({ count: 0 });

    expect(await touchLastActive("u1", NOW)).toBe(false);
  });
});

describe("markAlertsSeen", () => {
  it("marks everything seen as of now", async () => {
    vi.mocked(db.user.updateMany).mockResolvedValue({ count: 1 });

    await markAlertsSeen("u1", NOW);

    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { alertsSeenAt: NOW },
    });
  });

  it("does not throw for a user that doesn't exist", async () => {
    vi.mocked(db.user.updateMany).mockResolvedValue({ count: 0 });

    await expect(markAlertsSeen("ghost", NOW)).resolves.toBeUndefined();
  });
});

describe("setAlertsEnabled", () => {
  it("switches automatic matching for one user", async () => {
    vi.mocked(db.user.updateMany).mockResolvedValue({ count: 1 });

    await setAlertsEnabled("u1", false);

    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { alertsEnabled: false },
    });
  });

  it("switches it back on", async () => {
    vi.mocked(db.user.updateMany).mockResolvedValue({ count: 1 });

    await setAlertsEnabled("u1", true);

    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { alertsEnabled: true },
    });
  });

  it("does not throw for a user that doesn't exist", async () => {
    vi.mocked(db.user.updateMany).mockResolvedValue({ count: 0 });

    await expect(setAlertsEnabled("ghost", false)).resolves.toBeUndefined();
  });
});
