import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `refreshUser` is what the worker runs for one user in the background: match
// the shared corpus, score the best fits, then write the best ones' reports. All
// three are mocked here (their own tests cover them); these tests cover what
// refreshUser decides: whether to run, how much to do, and what it says.
// `enqueueBackgroundRefresh` is the queueing side the shared scan calls: who
// gets a refresh, and that the worker is nudged once afterwards.
//
// Nothing here reaches Postgres, ECS, a browser or an AI provider.

const m = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  createMany: vi.fn(),
  writeBestReports: vi.fn(),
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
  },
}));
vi.mock("../src/lib/worker-scaling.js", () => ({ ensureWorkerRunning: m.ensureWorkerRunning }));
vi.mock("../src/lib/jobs.js", () => ({ latestActiveJobForUser: m.latestActiveJobForUser }));
vi.mock("../src/lib/user-match.js", () => ({ matchNewPostingsForUser: m.matchNewPostingsForUser }));
vi.mock("../src/lib/evaluate-run.js", () => ({
  evaluatePending: m.evaluatePending,
  resolveEvaluateProvider: m.resolveEvaluateProvider,
}));
vi.mock("../src/lib/report-run.js", () => ({ writeBestReports: m.writeBestReports }));

import {
  ACTIVE_WINDOW_DAYS,
  enqueueBackgroundRefresh,
  refreshCandidateWhere,
  refreshUser,
} from "../src/lib/background-refresh.js";

const NOW = new Date("2026-12-22T12:00:00Z");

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
  m.writeBestReports.mockResolvedValue({ written: 2, failed: 0 });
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

describe("refreshUser", () => {
  const order = (fn: { mock: { invocationCallOrder: number[] } }) =>
    fn.mock.invocationCallOrder[0] as number;

  it("matches, scores at most the 50 best fits, then writes at most 10 reports", async () => {
    const result = await refreshUser("u1");

    // A scan that found nothing active must not delete the user's matches.
    expect(m.matchNewPostingsForUser).toHaveBeenCalledWith("u1", {
      skipLowTrust: true,
      skipPruneWhenEmpty: true,
    });
    // Discarded, Rejected and SKIP rows can't become new matches, so they don't
    // use up the run's scores.
    expect(m.evaluatePending).toHaveBeenCalledWith("u1", {
      limit: 50,
      newestFirst: true,
      skipUnreadable: true,
      skipClosedOut: true,
    });
    expect(m.writeBestReports).toHaveBeenCalledWith("u1", { limit: 10 });
    expect(result).toEqual({ status: "done", added: 3, evaluated: 4, reports: 2 });
    expect(output()).toContain("🔔 Background refresh for new matches");
    expect(output()).toContain("🎯 Scoring up to 50 new job(s).");
    // A run scores what it just added, and the reports are about the new scores.
    expect(order(m.matchNewPostingsForUser)).toBeLessThan(order(m.evaluatePending));
    expect(order(m.evaluatePending)).toBeLessThan(order(m.writeBestReports));
  });

  it("writes reports when there was nothing left to score", async () => {
    m.evaluatePending.mockResolvedValue({ status: "nothing_to_do" });
    expect(await refreshUser("u1")).toMatchObject({ evaluated: 0, reports: 2 });
  });

  it("keeps the scores when the reports fail", async () => {
    m.writeBestReports.mockRejectedValue(new Error("MinIO unavailable"));
    expect(await refreshUser("u1")).toEqual({ status: "done", added: 3, evaluated: 4, reports: 0 });
    expect(lines).toContain("⚠️  Reports skipped for user u1: MinIO unavailable");
  });

  it("does nothing when automatic matching was switched off after the job was queued", async () => {
    m.findUnique.mockResolvedValue({ alertsEnabled: false });

    const result = await refreshUser("u1");

    expect(result).toEqual({ status: "alerts_off", added: 0, evaluated: 0, reports: 0 });
    expect(m.findUnique).toHaveBeenCalledWith({
      where: { id: "u1" },
      select: { alertsEnabled: true },
    });
    expect(m.matchNewPostingsForUser).not.toHaveBeenCalled();
    expect(m.writeBestReports).not.toHaveBeenCalled();
    expect(m.evaluatePending).not.toHaveBeenCalled();
    expect(output()).toContain("🔕 Automatic matching is off for this account — nothing to do.");
  });

  it("does nothing for a user that no longer exists", async () => {
    m.findUnique.mockResolvedValue(null);

    expect((await refreshUser("gone")).status).toBe("alerts_off");

    expect(m.matchNewPostingsForUser).not.toHaveBeenCalled();
    expect(m.evaluatePending).not.toHaveBeenCalled();
  });

  it("steps aside when the user has their own run going", async () => {
    m.latestActiveJobForUser.mockResolvedValue({ id: "j9", command: "scan:fallback" });

    const result = await refreshUser("u1");

    expect(result).toEqual({ status: "stepped_aside", added: 0, evaluated: 0, reports: 0 });
    expect(m.latestActiveJobForUser).toHaveBeenCalledWith("u1");
    expect(m.matchNewPostingsForUser).not.toHaveBeenCalled();
    expect(m.writeBestReports).not.toHaveBeenCalled();
    expect(m.evaluatePending).not.toHaveBeenCalled();
    expect(output()).toContain(
      "⏭️  A run the user started is in progress — skipping this background refresh.",
    );
  });

  it("looks for the user's run only once it knows automatic matching is on", async () => {
    m.findUnique.mockResolvedValue({ alertsEnabled: false });

    await refreshUser("u1");

    expect(m.latestActiveJobForUser).not.toHaveBeenCalled();
  });

  it("still scores when matching preferences are missing, and says so", async () => {
    m.matchNewPostingsForUser.mockResolvedValue({
      status: "not_ready",
      missing: ["Add at least one job title"],
    });

    const result = await refreshUser("u1");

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

    const result = await refreshUser("u1");

    expect(result).toEqual({ status: "done", added: 3, evaluated: 0, reports: 0 });
    expect(lines).toContain(
      "⚠️  Scoring skipped for user u1: not_ready (Upload your CV, Add your name)",
    );
    // A report needs the same details.
    expect(m.writeBestReports).not.toHaveBeenCalled();
  });

  it("says so when there is nothing left to score", async () => {
    m.evaluatePending.mockResolvedValue({ status: "nothing_to_do" });

    const result = await refreshUser("u1");

    expect(result.evaluated).toBe(0);
    expect(lines).toContain("ℹ️  Scoring skipped for user u1: nothing_to_do");
  });

  it("logs nothing about a skipped step when both steps ran", async () => {
    await refreshUser("u1");
    expect(output()).not.toContain("skipped for user");
  });

  it("lets the environment pick the model: it passes neither a model nor a provider", async () => {
    await refreshUser("u1");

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

    const result = await refreshUser("u1");

    expect(lines).toContain("⚠️  No API key found. Set NVIDIA_API_KEY in .env or env.");
    expect(lines).toContain("   Get a key.");
    expect(lines).toContain("   (background refresh for user u1)");
    expect(m.evaluatePending).toHaveBeenCalledTimes(1);
    expect(result.evaluated).toBe(4);
    // The warning comes before the scoring it is about.
    expect(output().indexOf("No API key found")).toBeLessThan(output().indexOf("Scoring up to"));
  });

  it("says nothing about a key when there is one", async () => {
    await refreshUser("u1");
    expect(output()).not.toContain("API key");
  });

  it("lets a failed scoring run surface, as the evaluate CLI does", async () => {
    m.evaluatePending.mockRejectedValue(new Error("All 3 evaluation attempts failed"));
    await expect(refreshUser("u1")).rejects.toThrow("All 3 evaluation attempts failed");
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

  it("skips users with a queued or running job, except one about a job, or writing reports", () => {
    expect(where.jobs).toEqual({
      none: {
        status: { in: ["Queued", "Running"] },
        command: { notIn: ["tailor", "render-cv", "report", "reports"] },
      },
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
    expect(m.ensureWorkerRunning).toHaveBeenCalledTimes(1);
  });

  it("queues the jobs before it starts the worker", async () => {
    m.findMany.mockResolvedValue([{ id: "u1" }]);
    m.createMany.mockResolvedValue({ count: 1 });

    await enqueueBackgroundRefresh(NOW);

    const first = (fn: { mock: { invocationCallOrder: number[] } }) =>
      fn.mock.invocationCallOrder[0] as number;
    expect(first(m.createMany)).toBeLessThan(first(m.ensureWorkerRunning));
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
    expect(m.ensureWorkerRunning).not.toHaveBeenCalled();
  });

  it("throws without starting a worker when the insert fails", async () => {
    m.findMany.mockResolvedValue([{ id: "u1" }]);
    m.createMany.mockRejectedValue(new Error("db down"));

    await expect(enqueueBackgroundRefresh(NOW)).rejects.toThrow("db down");

    expect(m.ensureWorkerRunning).not.toHaveBeenCalled();
  });

  it("throws when the lookup fails, and inserts nothing", async () => {
    m.findMany.mockRejectedValue(new Error("db down"));

    await expect(enqueueBackgroundRefresh(NOW)).rejects.toThrow("db down");

    expect(m.createMany).not.toHaveBeenCalled();
    expect(m.ensureWorkerRunning).not.toHaveBeenCalled();
  });
});
