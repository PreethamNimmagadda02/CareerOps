import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What each read answers. The reads have their own tests; here it matters what a page gets of them.
const m = vi.hoisted(() => ({
  newMatchesForUser: vi.fn(),
  readProgressRows: vi.fn(),
  latestActiveJobForUser: vi.fn(),
  loadEligibilityContext: vi.fn(),
  readApplications: vi.fn(),
  readDashboardMetrics: vi.fn(),
  getOnboardingState: vi.fn(),
  findUnique: vi.fn(),
  getProfile: vi.fn(),
  getCV: vi.fn(),
}));
vi.mock("../src/lib/alerts.ts", () => ({
  ALERT_STRIP_LIMIT: 10,
  newMatchesForUser: m.newMatchesForUser,
}));
vi.mock("../web/lib/progress-db.ts", () => ({ readProgressRows: m.readProgressRows }));
vi.mock("../src/lib/jobs.ts", () => ({ latestActiveJobForUser: m.latestActiveJobForUser }));
vi.mock("../web/lib/eligibility-view.ts", async (original) => ({
  ...(await original<typeof import("../web/lib/eligibility-view.ts")>()),
  loadEligibilityContext: m.loadEligibilityContext,
}));
vi.mock("../web/lib/tracker.ts", () => ({ readApplications: m.readApplications }));
vi.mock("../web/lib/metrics-db.ts", () => ({ readDashboardMetrics: m.readDashboardMetrics }));
vi.mock("../web/lib/onboarding.ts", () => ({ getOnboardingState: m.getOnboardingState }));
vi.mock("../src/lib/db.ts", () => ({ db: { user: { findUnique: m.findUnique } } }));
vi.mock("../src/lib/profile-store.ts", () => ({ getProfile: m.getProfile }));
vi.mock("../src/lib/cv-store.ts", () => ({ getCV: m.getCV }));

import { readAccountData } from "../web/lib/account-data.ts";
import { judgeSampleJob, readDashboardData, readShellData } from "../web/lib/page-data.ts";

const FOUND = new Date("2026-12-30T05:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.newMatchesForUser.mockResolvedValue({ count: 3, items: [{ id: "a", foundAt: FOUND }] });
  m.readProgressRows.mockResolvedValue({
    onboarded: true,
    applications: [],
    events: [],
    resumes: [],
  });
  m.latestActiveJobForUser.mockResolvedValue(null);
  m.loadEligibilityContext.mockResolvedValue({ setups: ["remote"] });
  m.readApplications.mockResolvedValue({
    applications: [{ num: "a" }],
    nextCursor: null,
    asOf: FOUND.toISOString(),
  });
  m.readDashboardMetrics.mockResolvedValue({ metrics: { total: 1 }, tabCounts: { all: 1 } });
  m.getOnboardingState.mockResolvedValue({ complete: true });
  m.findUnique.mockResolvedValue({ id: "u1", name: "Ada", resumeUpdatedAt: FOUND });
  m.getProfile.mockResolvedValue({ candidate: {} });
  m.getCV.mockResolvedValue({ skills: [] });
});
afterEach(() => vi.restoreAllMocks());

describe("readShellData", () => {
  it("gives what every page shows, as the API would send it", async () => {
    m.latestActiveJobForUser.mockResolvedValue({ id: "j1", command: "evaluate:all", log: "long" });
    const shell = await readShellData("u1", "Asia/Kolkata");
    expect(shell.alerts).toEqual({ count: 3, items: [{ id: "a", foundAt: FOUND.toISOString() }] });
    expect(shell.job).toEqual({ id: "j1", command: "evaluate:all" });
    expect(shell.progress?.weekly.goal).toBe(5);
    expect(m.newMatchesForUser).toHaveBeenCalledWith("u1", 10);
  });

  it("leaves out only the part that failed, for the browser to ask for", async () => {
    m.readProgressRows.mockRejectedValue(new Error("db down"));
    const shell = await readShellData("u1", null);
    expect(shell.progress).toBeNull();
    expect(shell.alerts?.count).toBe(3);
  });
});

describe("readDashboardData", () => {
  it("gives the first page of jobs, judged for this user, with the counts and the setup steps", async () => {
    expect(await readDashboardData("u1")).toEqual({
      applications: JSON.stringify([{ num: "a" }]),
      nextCursor: null,
      asOf: FOUND.toISOString(),
      metrics: { total: 1 },
      tabCounts: { all: 1 },
      onboarding: { complete: true },
    });
    expect(m.readApplications).toHaveBeenCalledWith("u1", {
      eligibility: { setups: ["remote"] },
    });
  });

  it("gives nothing when a part fails, so the page loads its data itself", async () => {
    m.readDashboardMetrics.mockRejectedValue(new Error("db down"));
    expect(await readDashboardData("u1")).toBeNull();
  });
});

describe("readAccountData", () => {
  it("gives the account, the profile and the CV, with dates as text", async () => {
    expect(await readAccountData("u1")).toEqual({
      user: { id: "u1", name: "Ada", resumeUpdatedAt: FOUND.toISOString() },
      profile: { candidate: {} },
      cv: { skills: [] },
    });
  });

  it("leaves a profile that can't be read out, and says when there is no account", async () => {
    m.getProfile.mockRejectedValue(new Error("bad row"));
    expect(await readAccountData("u1")).toMatchObject({ profile: null, cv: { skills: [] } });
    m.findUnique.mockResolvedValue(null);
    expect((await readAccountData("u1")).user).toBeNull();
  });
});

describe("judgeSampleJob", () => {
  it("is a job the judging reads in full: its place, its limits and its languages", () => {
    const judged = judgeSampleJob();
    expect(judged.status).toBe("check");
    expect(judged.reasons?.map((reason) => reason.quote)).toEqual(
      expect.arrayContaining(["Remote (US only)", "Fluent German"]),
    );
    expect(judged.cityNames?.names).toContain("Bangalore");
  });
});
