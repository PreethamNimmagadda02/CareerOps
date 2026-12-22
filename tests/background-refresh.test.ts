import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `refreshUser` is what the worker runs for one user in the background: match
// the shared corpus, then score what's left of the day's 20. Matching and
// scoring are mocked here (their own tests cover them); these tests cover what
// refreshUser decides: whether to run, how many to score, and what it says.
// `enqueueBackgroundRefresh` is the queueing side the shared scan calls: who
// gets a refresh, and that the worker is nudged once afterwards.
//
// Nothing here reaches Postgres, DynamoDB, Redis, ECS, a browser or an AI provider.

const m = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  createMany: vi.fn(),
  count: vi.fn(),
  notifyJobQueued: vi.fn(),
  ensureWorkerRunning: vi.fn(),
  matchNewPostingsForUser: vi.fn(),
  evaluatePending: vi.fn(),
  resolveEvaluateProvider: vi.fn(),
  latestActiveJobForUser: vi.fn(),
}));

vi.mock("../src/lib/db.js", () => ({
  db: {
    user: { findUnique: m.findUnique, findMany: m.findMany },
    job: { createMany: m.createMany },
    application: { count: m.count },
  },
}));
vi.mock("../src/lib/job-signal.js", () => ({ notifyJobQueued: m.notifyJobQueued }));
vi.mock("../src/lib/worker-scaling.js", () => ({ ensureWorkerRunning: m.ensureWorkerRunning }));
vi.mock("../src/lib/jobs.js", () => ({ latestActiveJobForUser: m.latestActiveJobForUser }));
vi.mock("../src/lib/user-match.js", () => ({ matchNewPostingsForUser: m.matchNewPostingsForUser }));
vi.mock("../src/lib/evaluate-run.js", () => ({
  evaluatePending: m.evaluatePending,
  resolveEvaluateProvider: m.resolveEvaluateProvider,
}));

import {
  ACTIVE_WINDOW_DAYS,
  BACKGROUND_SCORE_DAILY_CAP,
  backgroundScoreLimit,
  countEvaluatedSince,
  DAY_MS,
  enqueueBackgroundRefresh,
  refreshCandidateWhere,
  refreshUser,
} from "../src/lib/background-refresh.js";

const NOW = new Date("2026-12-22T12:00:00Z");
const A_DAY_BEFORE = new Date("2026-12-21T12:00:00Z");

let lines: string[];
const output = () => lines.join("\n");

beforeEach(() => {
  vi.resetAllMocks();
  lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    for (const l of String(chunk).split("\n").slice(0, -1)) lines.push(l);
    return true;
  });
  m.findUnique.mockResolvedValue({ alertsEnabled: true });
  m.latestActiveJobForUser.mockResolvedValue(null);
  m.count.mockResolvedValue(7);
  m.matchNewPostingsForUser.mockResolvedValue({
    status: "ok",
    shortlist: [],
    added: 3,
    pruned: 0,
  });
  m.evaluatePending.mockResolvedValue({
    status: "done",
    evaluated: 4,
    skipped: 0,
    unreadable: 0,
    errors: 0,
  });
  m.resolveEvaluateProvider.mockReturnValue({ missingKeyWarning: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("backgroundScoreLimit", () => {
  it("allows 20 a day, minus what was scored in the last 24 hours", () => {
    expect(BACKGROUND_SCORE_DAILY_CAP).toBe(20);
    expect(backgroundScoreLimit(0)).toBe(20);
    expect(backgroundScoreLimit(7)).toBe(13);
    expect(backgroundScoreLimit(19)).toBe(1);
    expect(backgroundScoreLimit(20)).toBe(0);
    expect(backgroundScoreLimit(35)).toBe(0);
  });
});

describe("countEvaluatedSince", () => {
  it("counts one user's rows scored since a time", async () => {
    m.count.mockResolvedValue(5);
    expect(await countEvaluatedSince("u1", NOW)).toBe(5);
    expect(m.count).toHaveBeenCalledWith({ where: { userId: "u1", evaluatedAt: { gte: NOW } } });
  });
});

describe("refreshUser", () => {
  it("matches without low-trust postings, then scores what's left of the day's 20", async () => {
    const result = await refreshUser("u1", NOW, { concurrency: 12 });

    // A scan that found nothing active must not delete the user's matches.
    expect(m.matchNewPostingsForUser).toHaveBeenCalledWith("u1", {
      skipLowTrust: true,
      skipPruneWhenEmpty: true,
    });
    expect(m.count).toHaveBeenCalledWith({
      where: { userId: "u1", evaluatedAt: { gte: A_DAY_BEFORE } },
    });
    // Discarded, Rejected and SKIP rows can't become new matches, so they don't
    // use up the day's scoring.
    expect(m.evaluatePending).toHaveBeenCalledWith("u1", {
      limit: 13,
      newestFirst: true,
      skipUnreadable: true,
      skipClosedOut: true,
      concurrency: 12,
    });
    expect(result).toEqual({ status: "done", added: 3, scoreLimit: 13, evaluated: 4 });
    expect(output()).toContain("🔔 Background refresh for new matches");
    expect(output()).toContain("🎯 Scoring up to 13 new job(s) (daily limit 20).");
  });

  it("looks back exactly one day", () => {
    expect(DAY_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("matches before it counts and scores, so a run scores what it just added", async () => {
    await refreshUser("u1", NOW);

    const order = (fn: { mock: { invocationCallOrder: number[] } }) =>
      fn.mock.invocationCallOrder[0] as number;
    expect(order(m.matchNewPostingsForUser)).toBeLessThan(order(m.count));
    expect(order(m.count)).toBeLessThan(order(m.evaluatePending));
  });

  it("scores one more once only 19 were scored in the last 24 hours", async () => {
    m.count.mockResolvedValue(19);
    const result = await refreshUser("u1", NOW);
    expect(m.evaluatePending).toHaveBeenCalledWith("u1", expect.objectContaining({ limit: 1 }));
    expect(result.scoreLimit).toBe(1);
  });

  it("scores nothing once 20 were scored in the last 24 hours", async () => {
    m.count.mockResolvedValue(20);

    const result = await refreshUser("u1", NOW);

    expect(m.evaluatePending).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "done", added: 3, scoreLimit: 0, evaluated: 0 });
    expect(output()).toContain(
      "⏸️  Daily scoring limit reached (20 scored in the last 24 hours) — the rest wait for a later run.",
    );
  });

  it("still matches when the day's scoring is used up, and doesn't look for an API key", async () => {
    m.count.mockResolvedValue(35);
    await refreshUser("u1", NOW);
    expect(m.matchNewPostingsForUser).toHaveBeenCalledTimes(1);
    expect(m.resolveEvaluateProvider).not.toHaveBeenCalled();
  });

  it("does nothing when automatic matching was switched off after the job was queued", async () => {
    m.findUnique.mockResolvedValue({ alertsEnabled: false });

    const result = await refreshUser("u1", NOW);

    expect(result).toEqual({ status: "alerts_off", added: 0, scoreLimit: 0, evaluated: 0 });
    expect(m.findUnique).toHaveBeenCalledWith({
      where: { id: "u1" },
      select: { alertsEnabled: true },
    });
    expect(m.matchNewPostingsForUser).not.toHaveBeenCalled();
    expect(m.count).not.toHaveBeenCalled();
    expect(m.evaluatePending).not.toHaveBeenCalled();
    expect(output()).toContain("🔕 Automatic matching is off for this account — nothing to do.");
  });

  it("does nothing for a user that no longer exists", async () => {
    m.findUnique.mockResolvedValue(null);

    expect((await refreshUser("gone", NOW)).status).toBe("alerts_off");

    expect(m.matchNewPostingsForUser).not.toHaveBeenCalled();
    expect(m.evaluatePending).not.toHaveBeenCalled();
  });

  it("steps aside when the user has their own run going", async () => {
    m.latestActiveJobForUser.mockResolvedValue({ id: "j9", command: "scan" });

    const result = await refreshUser("u1", NOW);

    expect(result).toEqual({ status: "stepped_aside", added: 0, scoreLimit: 0, evaluated: 0 });
    expect(m.latestActiveJobForUser).toHaveBeenCalledWith("u1");
    expect(m.matchNewPostingsForUser).not.toHaveBeenCalled();
    expect(m.count).not.toHaveBeenCalled();
    expect(m.evaluatePending).not.toHaveBeenCalled();
    expect(output()).toContain(
      "⏭️  A run the user started is in progress — skipping this background refresh.",
    );
  });

  it("looks for the user's run only once it knows automatic matching is on", async () => {
    m.findUnique.mockResolvedValue({ alertsEnabled: false });

    await refreshUser("u1", NOW);

    expect(m.latestActiveJobForUser).not.toHaveBeenCalled();
  });

  it("still scores when matching preferences are missing, and says so", async () => {
    m.matchNewPostingsForUser.mockResolvedValue({
      status: "not_ready",
      missing: ["Add at least one job title"],
    });

    const result = await refreshUser("u1", NOW);

    expect(m.evaluatePending).toHaveBeenCalled();
    expect(result).toMatchObject({ status: "done", added: 0, evaluated: 4 });
    expect(lines).toContain(
      "⚠️  Matching skipped for user u1: not_ready (Add at least one job title)",
    );
  });

  it("says why scoring didn't run, naming the user, when the profile isn't ready", async () => {
    m.evaluatePending.mockResolvedValue({
      status: "not_ready",
      missing: ["Upload your CV", "Add your name"],
    });

    const result = await refreshUser("u1", NOW);

    expect(result).toEqual({ status: "done", added: 3, scoreLimit: 13, evaluated: 0 });
    expect(lines).toContain(
      "⚠️  Scoring skipped for user u1: not_ready (Upload your CV, Add your name)",
    );
  });

  it("says so when there is nothing left to score", async () => {
    m.evaluatePending.mockResolvedValue({ status: "nothing_to_do" });

    const result = await refreshUser("u1", NOW);

    expect(result.evaluated).toBe(0);
    expect(lines).toContain("ℹ️  Scoring skipped for user u1: nothing_to_do");
  });

  it("logs nothing about a skipped step when both steps ran", async () => {
    await refreshUser("u1", NOW);
    expect(output()).not.toContain("skipped for user");
  });

  it("lets the environment pick the model: it passes neither a model nor a provider", async () => {
    await refreshUser("u1", NOW, { concurrency: 3 });

    const options = m.evaluatePending.mock.calls[0]?.[1] as object;
    expect(options).not.toHaveProperty("model");
    expect(options).not.toHaveProperty("provider");
    expect(m.resolveEvaluateProvider).toHaveBeenCalledWith();
  });

  it("warns, naming the user, when there is no API key, and still scores", async () => {
    m.resolveEvaluateProvider.mockReturnValue({
      missingKeyWarning: [
        "⚠️  No API key found. Set NVIDIA_API_KEY in .env or env.",
        "   Get a key.",
      ],
    });

    const result = await refreshUser("u1", NOW);

    expect(lines).toContain("⚠️  No API key found. Set NVIDIA_API_KEY in .env or env.");
    expect(lines).toContain("   Get a key.");
    expect(lines).toContain("   (background refresh for user u1)");
    expect(m.evaluatePending).toHaveBeenCalledTimes(1);
    expect(result.evaluated).toBe(4);
    // The warning comes before the scoring it is about.
    expect(output().indexOf("No API key found")).toBeLessThan(output().indexOf("Scoring up to"));
  });

  it("says nothing about a key when there is one", async () => {
    await refreshUser("u1", NOW);
    expect(output()).not.toContain("API key");
  });

  it("lets a failed scoring run surface, as the evaluate CLI does", async () => {
    m.evaluatePending.mockRejectedValue(new Error("All 3 evaluation attempts failed"));
    await expect(refreshUser("u1", NOW)).rejects.toThrow("All 3 evaluation attempts failed");
  });
});

describe("refreshCandidateWhere: one test per rule", () => {
  const where = refreshCandidateWhere(NOW);

  it("picks only onboarded users", () => {
    expect(where.onboardedAt).toEqual({ not: null });
  });

  it("picks only users with automatic matching on", () => {
    expect(where.alertsEnabled).toBe(true);
  });

  it("picks only users active in the last 14 days", () => {
    expect(ACTIVE_WINDOW_DAYS).toBe(14);
    expect(where.lastActiveAt).toEqual({ gte: new Date("2026-12-08T12:00:00Z") });
  });

  it("skips users with a queued or running job, except a per-job one", () => {
    expect(where.jobs).toEqual({
      none: { status: { in: ["Queued", "Running"] }, command: { notIn: ["tailor", "render-cv"] } },
    });
  });

  it("counts the 14 days back from the time it is given", () => {
    const later = refreshCandidateWhere(new Date("2027-01-10T00:00:00Z"));
    expect(later.lastActiveAt).toEqual({ gte: new Date("2026-12-27T00:00:00Z") });
  });

  it("says nothing else: no other rule narrows who is picked", () => {
    expect(Object.keys(where).sort()).toEqual([
      "alertsEnabled",
      "jobs",
      "lastActiveAt",
      "onboardedAt",
    ]);
  });
});

describe("enqueueBackgroundRefresh", () => {
  it("queues one refresh per picked user in a single insert, then starts the worker once", async () => {
    m.findMany.mockResolvedValue([{ id: "u1" }, { id: "u2" }]);
    m.createMany.mockResolvedValue({ count: 2 });

    expect(await enqueueBackgroundRefresh(NOW)).toEqual({ queued: 2 });

    expect(m.findMany).toHaveBeenCalledWith({
      where: refreshCandidateWhere(NOW),
      select: { id: true },
    });
    expect(m.createMany).toHaveBeenCalledTimes(1);
    expect(m.createMany).toHaveBeenCalledWith({
      data: [
        { userId: "u1", command: "refresh" },
        { userId: "u2", command: "refresh" },
      ],
    });
    expect(m.notifyJobQueued).toHaveBeenCalledTimes(1);
    expect(m.ensureWorkerRunning).toHaveBeenCalledTimes(1);
  });

  it("queues the jobs before it nudges the worker", async () => {
    m.findMany.mockResolvedValue([{ id: "u1" }]);
    m.createMany.mockResolvedValue({ count: 1 });

    await enqueueBackgroundRefresh(NOW);

    const first = (fn: { mock: { invocationCallOrder: number[] } }) =>
      fn.mock.invocationCallOrder[0] as number;
    expect(first(m.createMany)).toBeLessThan(first(m.notifyJobQueued));
    expect(first(m.notifyJobQueued)).toBeLessThan(first(m.ensureWorkerRunning));
  });

  it("reports what was inserted, not what was picked", async () => {
    m.findMany.mockResolvedValue([{ id: "u1" }, { id: "u2" }, { id: "u3" }]);
    m.createMany.mockResolvedValue({ count: 3 });
    expect((await enqueueBackgroundRefresh(NOW)).queued).toBe(3);
  });

  it("queues nothing and starts no worker when nobody qualifies", async () => {
    m.findMany.mockResolvedValue([]);

    expect(await enqueueBackgroundRefresh(NOW)).toEqual({ queued: 0 });

    expect(m.createMany).not.toHaveBeenCalled();
    expect(m.notifyJobQueued).not.toHaveBeenCalled();
    expect(m.ensureWorkerRunning).not.toHaveBeenCalled();
  });

  it("throws without starting a worker when the insert fails", async () => {
    m.findMany.mockResolvedValue([{ id: "u1" }]);
    m.createMany.mockRejectedValue(new Error("db down"));

    await expect(enqueueBackgroundRefresh(NOW)).rejects.toThrow("db down");

    expect(m.notifyJobQueued).not.toHaveBeenCalled();
    expect(m.ensureWorkerRunning).not.toHaveBeenCalled();
  });

  it("throws when the lookup fails, and inserts nothing", async () => {
    m.findMany.mockRejectedValue(new Error("db down"));

    await expect(enqueueBackgroundRefresh(NOW)).rejects.toThrow("db down");

    expect(m.createMany).not.toHaveBeenCalled();
    expect(m.ensureWorkerRunning).not.toHaveBeenCalled();
  });
});
