import { beforeEach, describe, expect, it, vi } from "vitest";

// Deleting and exporting one user's account, with Postgres, S3 and DynamoDB stood
// in for. Every deletion step records its name in `order`, so a test can check
// that the steps run one after another in the order the plan fixes.

const { order } = vi.hoisted(() => ({ order: [] as string[] }));

vi.mock("../src/lib/db.js", () => {
  // Shared tables: the code must never call any of these.
  const shared = () => ({ deleteMany: vi.fn(), delete: vi.fn(), updateMany: vi.fn() });
  return {
    db: {
      user: { findUnique: vi.fn(), deleteMany: vi.fn() },
      account: { findMany: vi.fn() },
      application: { findMany: vi.fn() },
      applicationEvent: { findMany: vi.fn() },
      tailoredResume: { findMany: vi.fn() },
      job: { findMany: vi.fn() },
      posting: shared(),
      portal: shared(),
      employerSponsorship: shared(),
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn(),
    },
  };
});
vi.mock("../src/lib/minio.js", () => ({ listUserObjects: vi.fn(), deleteUserObjects: vi.fn() }));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: vi.fn(), deleteCV: vi.fn() }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: vi.fn(), deleteProfile: vi.fn() }));
vi.mock("../src/lib/jobs.js", () => ({ stopUserJobs: vi.fn(), hasLiveJob: vi.fn() }));
vi.mock("../src/lib/alerts.js", () => ({ setAlertsEnabled: vi.fn() }));

import { deleteAccount, EXPORT_ABOUT, exportAccount, exportFilename } from "../src/lib/account.js";
import { setAlertsEnabled } from "../src/lib/alerts.js";
import { deleteCV, getCV } from "../src/lib/cv-store.js";
import { db } from "../src/lib/db.js";
import { hasLiveJob, stopUserJobs } from "../src/lib/jobs.js";
import { deleteUserObjects, listUserObjects } from "../src/lib/minio.js";
import { deleteProfile, getProfile } from "../src/lib/profile-store.js";

const USER_ROW = {
  id: "u1",
  name: "Ada",
  email: "ada@example.com",
  emailVerified: null,
  image: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-12-01T00:00:00Z"),
  resumeKey: "Resumes/u1/resume.pdf",
  resumeUpdatedAt: null,
  onboardedAt: null,
  alertsEnabled: true,
  alertsSeenAt: null,
  lastActiveAt: null,
  reportSeq: 3,
};
const SIGN_IN = { provider: "github", type: "oauth", providerAccountId: "42" };
const PROFILE = { candidate: { full_name: "Ada" } };
const CV = { experience: [] };
const APP = { id: "a1", userId: "u1", url: "https://example.com/job" };
const EVENT = { id: "e1", userId: "u1", applicationId: "a1", kind: "status" };
const TAILORED = { id: "t1", userId: "u1", applicationId: "a1", status: "draft" };
const JOB = { id: "j1", userId: "u1", command: "scan", status: "Succeeded" };

/** A mock that records its name each time it runs, then resolves to `value`. */
function step<T>(fn: unknown, name: string, value: T): void {
  vi.mocked(fn as (...args: unknown[]) => Promise<T>).mockImplementation(async () => {
    order.push(name);
    return value;
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  order.length = 0;

  step(setAlertsEnabled, "setAlertsEnabled", undefined);
  step(stopUserJobs, "stopUserJobs", 0);
  step(hasLiveJob, "hasLiveJob", false);
  step(deleteUserObjects, "deleteUserObjects", 2);
  step(deleteProfile, "deleteProfile", undefined);
  step(deleteCV, "deleteCV", undefined);
  step(db.user.deleteMany, "user.deleteMany", { count: 1 });

  vi.mocked(db.user.findUnique).mockResolvedValue(USER_ROW as never);
  vi.mocked(db.account.findMany).mockResolvedValue([SIGN_IN] as never);
  vi.mocked(getProfile).mockResolvedValue(PROFILE as never);
  vi.mocked(getCV).mockResolvedValue(CV as never);
  vi.mocked(db.application.findMany).mockResolvedValue([APP] as never);
  vi.mocked(db.applicationEvent.findMany).mockResolvedValue([EVENT] as never);
  vi.mocked(db.tailoredResume.findMany).mockResolvedValue([TAILORED] as never);
  vi.mocked(db.job.findMany).mockResolvedValue([JOB] as never);
  vi.mocked(listUserObjects).mockResolvedValue(["Resumes/u1/resume.pdf"]);
});

const FAST = { waitMs: 0, pollMs: 0, sleep: vi.fn(async () => {}) };

describe("deleteAccount", () => {
  it("stops runs, then deletes files, profile, CV and finally the account row", async () => {
    expect(await deleteAccount("u1", FAST)).toBe("deleted");

    expect(order).toEqual([
      "setAlertsEnabled",
      "stopUserJobs",
      "hasLiveJob",
      "deleteUserObjects",
      "deleteProfile",
      "deleteCV",
      "user.deleteMany",
    ]);
    expect(setAlertsEnabled).toHaveBeenCalledWith("u1", false);
    expect(deleteUserObjects).toHaveBeenCalledWith("u1");
    expect(deleteProfile).toHaveBeenCalledWith("u1");
    expect(deleteCV).toHaveBeenCalledWith("u1");
    expect(db.user.deleteMany).toHaveBeenCalledWith({ where: { id: "u1" } });
  });

  it("checks the jobs against its clock", async () => {
    const now = new Date("2026-12-23T10:00:00Z");

    await deleteAccount("u1", { ...FAST, now: () => now });

    expect(stopUserJobs).toHaveBeenCalledWith("u1", now);
    expect(hasLiveJob).toHaveBeenCalledWith("u1", now);
  });

  it("waits for a running job to stop before deleting anything", async () => {
    vi.mocked(hasLiveJob)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const sleep = vi.fn(async () => {});

    expect(await deleteAccount("u1", { waitMs: 5_000, pollMs: 1_000, sleep })).toBe("deleted");

    expect(sleep.mock.calls).toEqual([[1_000], [1_000]]);
    expect(vi.mocked(hasLiveJob).mock.invocationCallOrder.at(-1)).toBeLessThan(
      vi.mocked(deleteUserObjects).mock.invocationCallOrder[0] as number,
    );
  });

  it("deletes nothing and answers busy when a run is still going after the wait", async () => {
    vi.mocked(hasLiveJob).mockResolvedValue(true);
    const sleep = vi.fn(async () => {});

    expect(await deleteAccount("u1", { waitMs: 3_000, pollMs: 1_000, sleep })).toBe("busy");

    expect(hasLiveJob).toHaveBeenCalledTimes(4);
    expect(sleep).toHaveBeenCalledTimes(3);
    for (const fn of [deleteUserObjects, deleteProfile, deleteCV, db.user.deleteMany])
      expect(fn).not.toHaveBeenCalled();
  });

  it("keeps the account row when a step fails, so the user can retry", async () => {
    vi.mocked(deleteProfile).mockRejectedValueOnce(new Error("dynamo down"));

    await expect(deleteAccount("u1", FAST)).rejects.toThrow("dynamo down");
    expect(deleteCV).not.toHaveBeenCalled();
    expect(db.user.deleteMany).not.toHaveBeenCalled();

    expect(await deleteAccount("u1", FAST)).toBe("deleted"); // the retry runs every step again
    expect(deleteUserObjects).toHaveBeenCalledTimes(2);
    expect(db.user.deleteMany).toHaveBeenCalledTimes(1);
  });

  it("finishes for an account that is already gone", async () => {
    vi.mocked(db.user.deleteMany).mockResolvedValue({ count: 0 });
    vi.mocked(deleteUserObjects).mockResolvedValue(0);

    expect(await deleteAccount("u1", FAST)).toBe("deleted");
  });

  it("never touches a shared table", async () => {
    await deleteAccount("u1", FAST);

    for (const model of [db.posting, db.portal, db.employerSponsorship])
      for (const fn of Object.values(model)) expect(fn).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("exportAccount", () => {
  const NOW = new Date("2026-12-23T10:00:00Z");

  it("returns null for an account that doesn't exist", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue(null);

    expect(await exportAccount("u1", NOW)).toBeNull();
    expect(listUserObjects).not.toHaveBeenCalled();
  });

  it("gathers every section for this user only", async () => {
    expect(await exportAccount("u1", NOW)).toEqual({
      format: "careerops-export",
      version: 1,
      exportedAt: "2026-12-23T10:00:00.000Z",
      about: EXPORT_ABOUT,
      account: USER_ROW,
      signInMethods: [SIGN_IN],
      profile: PROFILE,
      cv: CV,
      applications: [APP],
      applicationEvents: [EVENT],
      tailoredResumes: [TAILORED],
      jobs: [JOB],
      storedFiles: ["Resumes/u1/resume.pdf"],
    });

    expect(db.user.findUnique).toHaveBeenCalledWith({ where: { id: "u1" } });
    expect(db.application.findMany).toHaveBeenCalledWith({
      where: { userId: "u1" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    expect(db.applicationEvent.findMany).toHaveBeenCalledWith({
      where: { userId: "u1", application: { userId: "u1" } },
      orderBy: [{ at: "asc" }, { id: "asc" }],
    });
    expect(db.tailoredResume.findMany).toHaveBeenCalledWith({
      where: { userId: "u1", application: { userId: "u1" } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    expect(getProfile).toHaveBeenCalledWith("u1", { consistent: true });
    expect(getCV).toHaveBeenCalledWith("u1", { consistent: true });
    expect(listUserObjects).toHaveBeenCalledWith("u1");
  });

  it("exports an account with no profile, CV or rows yet", async () => {
    vi.mocked(getProfile).mockResolvedValue(null);
    vi.mocked(getCV).mockResolvedValue(null);
    vi.mocked(db.application.findMany).mockResolvedValue([]);
    vi.mocked(listUserObjects).mockResolvedValue([]);

    expect(await exportAccount("u1", NOW)).toMatchObject({
      profile: null,
      cv: null,
      applications: [],
      storedFiles: [],
    });
  });

  it("reads sign-in methods without any token", async () => {
    await exportAccount("u1", NOW);

    expect(db.account.findMany).toHaveBeenCalledWith({
      where: { userId: "u1" },
      select: { provider: true, type: true, providerAccountId: true },
    });
  });

  it("leaves run logs out", async () => {
    await exportAccount("u1", NOW);

    expect(db.job.findMany).toHaveBeenCalledWith({
      where: { userId: "u1" },
      omit: { log: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  });

  it("never touches a shared table", async () => {
    await exportAccount("u1", NOW);

    for (const model of [db.posting, db.portal, db.employerSponsorship])
      for (const fn of Object.values(model)) expect(fn).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("exportFilename", () => {
  it("names the file after the UTC date", () => {
    // 23:30 UTC on the 23rd is already the 24th east of UTC (Sydney, India).
    expect(exportFilename(new Date("2026-12-23T23:30:00Z"))).toBe("careerops-data-2026-12-23.json");
  });
});
