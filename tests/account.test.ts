import { beforeEach, describe, expect, it, vi } from "vitest";

// Deleting and exporting one user's account, with Postgres, S3 and DynamoDB stood
// in for. Every deletion step records its name in `order` once it has finished, so
// a test can check that the steps run one after another in the order the plan
// fixes. Setting `fail.at` makes the step at that position in the run reject once.

const { order, fail } = vi.hoisted(() => ({ order: [] as string[], fail: { at: -1 } }));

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
vi.mock("../src/lib/profile-store.js", () => ({
  getStoredProfile: vi.fn(),
  deleteProfile: vi.fn(),
}));
vi.mock("../src/lib/jobs.js", () => ({ stopUserJobs: vi.fn(), hasLiveJob: vi.fn() }));
vi.mock("../src/lib/alerts.js", () => ({ setAlertsEnabled: vi.fn() }));

import { deleteAccount, EXPORT_ABOUT, exportAccount, exportFilename } from "../src/lib/account.js";
import { setAlertsEnabled } from "../src/lib/alerts.js";
import { deleteCV, getCV } from "../src/lib/cv-store.js";
import { db } from "../src/lib/db.js";
import { hasLiveJob, stopUserJobs } from "../src/lib/jobs.js";
import { deleteUserObjects, listUserObjects } from "../src/lib/minio.js";
import { deleteProfile, getStoredProfile } from "../src/lib/profile-store.js";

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

/** Every deletion step, in the order a successful run takes them. */
const STEPS = [
  "setAlertsEnabled",
  "stopUserJobs",
  "hasLiveJob",
  "stopUserJobs",
  "deleteUserObjects",
  "deleteProfile",
  "deleteCV",
  "user.deleteMany",
];

/**
 * A mock that resolves to `value` and records its name, unless it is the step at
 * position `fail.at` in the run: that one rejects, records nothing, and clears
 * `fail.at` so a retry succeeds.
 */
function step<T>(fn: unknown, name: string, value: T): void {
  vi.mocked(fn as (...args: unknown[]) => Promise<T>).mockImplementation(async () => {
    if (order.length === fail.at) {
      fail.at = -1;
      throw new Error(`${name} failed`);
    }
    order.push(name);
    return value;
  });
}

/** Every stand-in: the database, the file store, DynamoDB, alerts and jobs. */
function allFakes(): unknown[] {
  const models = [
    db.user,
    db.account,
    db.application,
    db.applicationEvent,
    db.tailoredResume,
    db.job,
    db.posting,
    db.portal,
    db.employerSponsorship,
  ];
  return [
    ...models.flatMap((model) => Object.values(model)),
    db.$executeRaw,
    db.$queryRaw,
    listUserObjects,
    deleteUserObjects,
    getStoredProfile,
    deleteProfile,
    getCV,
    deleteCV,
    stopUserJobs,
    hasLiveJob,
    setAlertsEnabled,
  ];
}

/** A clock that moves only when the code sleeps. */
function movingClock(start: string) {
  let t = Date.parse(start);
  return {
    now: () => new Date(t),
    sleep: vi.fn(async (ms: number) => {
      t += ms;
    }),
  };
}

const iso = (calls: unknown[][]) => calls.map(([, at]) => (at as Date).toISOString());

/** Ids that could widen a delete or an export beyond one user. */
const UNSAFE_IDS: unknown[] = [undefined, "", "a b", "u1/../u2"];

beforeEach(() => {
  vi.resetAllMocks();
  order.length = 0;
  fail.at = -1;

  step(setAlertsEnabled, "setAlertsEnabled", undefined);
  step(stopUserJobs, "stopUserJobs", 0);
  step(hasLiveJob, "hasLiveJob", false);
  step(deleteUserObjects, "deleteUserObjects", 2);
  step(deleteProfile, "deleteProfile", undefined);
  step(deleteCV, "deleteCV", undefined);
  step(db.user.deleteMany, "user.deleteMany", { count: 1 });

  vi.mocked(db.user.findUnique).mockResolvedValue(USER_ROW as never);
  vi.mocked(db.account.findMany).mockResolvedValue([SIGN_IN] as never);
  vi.mocked(getStoredProfile).mockResolvedValue(PROFILE as never);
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

    expect(order).toEqual(STEPS);
    expect(setAlertsEnabled).toHaveBeenCalledWith("u1", false);
    expect(deleteUserObjects).toHaveBeenCalledWith("u1");
    expect(deleteProfile).toHaveBeenCalledWith("u1");
    expect(deleteCV).toHaveBeenCalledWith("u1");
    expect(db.user.deleteMany).toHaveBeenCalledWith({ where: { id: "u1" } });
  });

  it.each(UNSAFE_IDS)("refuses the user id %j before any step", async (id) => {
    await expect(deleteAccount(id as string, FAST)).rejects.toThrow("Unsafe user id");

    for (const fn of allFakes()) expect(fn).not.toHaveBeenCalled();
  });

  it("reads the clock again for every check", async () => {
    vi.mocked(hasLiveJob)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const clock = movingClock("2026-12-23T10:00:00Z");

    await deleteAccount("u1", { waitMs: 5_000, pollMs: 1_000, ...clock });

    expect(iso(vi.mocked(hasLiveJob).mock.calls)).toEqual([
      "2026-12-23T10:00:00.000Z",
      "2026-12-23T10:00:01.000Z",
      "2026-12-23T10:00:02.000Z",
    ]);
  });

  it("stops jobs again after the wait, for a run queued from another tab meanwhile", async () => {
    vi.mocked(hasLiveJob).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const clock = movingClock("2026-12-23T10:00:00Z");

    expect(await deleteAccount("u1", { waitMs: 5_000, pollMs: 1_000, ...clock })).toBe("deleted");

    expect(iso(vi.mocked(stopUserJobs).mock.calls)).toEqual([
      "2026-12-23T10:00:00.000Z",
      "2026-12-23T10:00:01.000Z",
    ]);
    const second = vi.mocked(stopUserJobs).mock.invocationCallOrder[1] as number;
    expect(second).toBeGreaterThan(vi.mocked(hasLiveJob).mock.invocationCallOrder.at(-1) as number);
    expect(second).toBeLessThan(vi.mocked(deleteUserObjects).mock.invocationCallOrder[0] as number);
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
    expect(stopUserJobs).toHaveBeenCalledTimes(1);
    for (const fn of [deleteUserObjects, deleteProfile, deleteCV, db.user.deleteMany])
      expect(fn).not.toHaveBeenCalled();
  });

  it.each(STEPS.slice(0, -1).map((name, at) => [at, name] as const))(
    "keeps the account row when step %i (%s) fails, and a retry finishes",
    async (at, name) => {
      fail.at = at;

      await expect(deleteAccount("u1", FAST)).rejects.toThrow(`${name} failed`);
      expect(order).toEqual(STEPS.slice(0, at)); // nothing after the failed step ran
      expect(db.user.deleteMany).not.toHaveBeenCalled();

      order.length = 0;
      expect(await deleteAccount("u1", FAST)).toBe("deleted"); // the retry runs every step again
      expect(order).toEqual(STEPS);
      expect(db.user.deleteMany).toHaveBeenCalledTimes(1);
    },
  );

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

  it.each(UNSAFE_IDS)("refuses the user id %j before reading anything", async (id) => {
    await expect(exportAccount(id as string, NOW)).rejects.toThrow("Unsafe user id");

    for (const fn of allFakes()) expect(fn).not.toHaveBeenCalled();
  });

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
    expect(getStoredProfile).toHaveBeenCalledWith("u1", { consistent: true });
    expect(getCV).toHaveBeenCalledWith("u1", { consistent: true });
    expect(listUserObjects).toHaveBeenCalledWith("u1");
  });

  it("exports an account with no profile, CV or rows yet", async () => {
    vi.mocked(getStoredProfile).mockResolvedValue(null);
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
