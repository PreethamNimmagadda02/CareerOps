import { beforeEach, describe, expect, it, vi } from "vitest";

// The job queue's rules, with Postgres, Redis and ECS stood in for. Mocks are
// shared at the top and reset in `beforeEach`, so a later test can use another
// `db.job` method without changing the setup.

vi.mock("../src/lib/db.js", () => ({
  db: {
    job: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));
vi.mock("../src/lib/job-signal.js", () => ({ notifyJobQueued: vi.fn() }));
vi.mock("../src/lib/worker-scaling.js", () => ({ ensureWorkerRunning: vi.fn() }));

import { db } from "../src/lib/db.js";
import { notifyJobQueued } from "../src/lib/job-signal.js";
import {
  cancelBackgroundJobs,
  claimNextJob,
  enqueueJob,
  hasLiveJob,
  latestActiveJobForUser,
  latestJobForTarget,
  startUserJob,
  stopUserJobs,
} from "../src/lib/jobs.js";
import { ensureWorkerRunning } from "../src/lib/worker-scaling.js";

const ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";
const QUEUED_JOB = { id: "j2", userId: "u1", command: "evaluate:all", status: "Queued" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(db.job.findFirst).mockResolvedValue(null);
  vi.mocked(db.job.updateMany).mockResolvedValue({ count: 0 });
  vi.mocked(db.job.create).mockResolvedValue(QUEUED_JOB as never);
  vi.mocked(db.$queryRaw).mockResolvedValue([]);
});

describe("latestActiveJobForUser", () => {
  it("ignores background refreshes and per-job commands when looking for the user's run", async () => {
    await latestActiveJobForUser("u1");

    expect(db.job.findFirst).toHaveBeenCalledWith({
      where: {
        userId: "u1",
        status: { in: ["Queued", "Running"] },
        command: { notIn: ["refresh", "tailor", "render-cv"] },
      },
      orderBy: { createdAt: "desc" },
    });
  });
});

describe("enqueueJob", () => {
  it("stores the target with the job", async () => {
    vi.mocked(db.job.create).mockResolvedValue({ id: "j1" } as never);
    await enqueueJob("u1", "tailor" as never, ID); // registered as a PipelineCommand in Task 8
    expect(vi.mocked(db.job.create).mock.calls[0][0]).toStrictEqual({
      data: { userId: "u1", command: "tailor", target: ID },
    });
  });

  it("adds no target key to other jobs", async () => {
    vi.mocked(db.job.create).mockResolvedValue({ id: "j2" } as never);
    await enqueueJob("u1", "scan");
    expect(vi.mocked(db.job.create).mock.calls[0][0]).toStrictEqual({
      data: { userId: "u1", command: "scan" },
    });
  });
});

describe("latestJobForTarget", () => {
  it("finds the newest per-job command for one application", async () => {
    await latestJobForTarget("u1", ID);
    expect(vi.mocked(db.job.findFirst).mock.calls[0][0]).toEqual({
      where: { userId: "u1", target: ID, command: { in: ["tailor", "render-cv"] } },
      orderBy: { createdAt: "desc" },
    });
  });
});

describe("cancelBackgroundJobs", () => {
  it("cancels a queued refresh now and flags a running one, and counts both", async () => {
    vi.mocked(db.job.updateMany)
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 2 });

    expect(await cancelBackgroundJobs("u1")).toBe(3);

    expect(db.job.updateMany).toHaveBeenNthCalledWith(1, {
      where: { userId: "u1", command: { in: ["refresh"] }, status: "Queued" },
      data: { status: "Canceled", finishedAt: expect.any(Date) },
    });
    expect(db.job.updateMany).toHaveBeenNthCalledWith(2, {
      where: { userId: "u1", command: { in: ["refresh"] }, status: "Running" },
      data: { cancelRequested: true },
    });
  });

  it("returns 0 when the user has no refresh to cancel", async () => {
    expect(await cancelBackgroundJobs("u1")).toBe(0);
  });
});

describe("stopUserJobs", () => {
  const NOW = new Date("2026-12-23T10:00:00Z");

  it("cancels every queued job and flags every running one, whatever the command", async () => {
    vi.mocked(db.job.updateMany)
      .mockResolvedValueOnce({ count: 2 })
      .mockResolvedValueOnce({ count: 1 });

    expect(await stopUserJobs("u1", NOW)).toBe(3);

    expect(db.job.updateMany).toHaveBeenNthCalledWith(1, {
      where: { userId: "u1", status: "Queued" },
      data: { status: "Canceled", finishedAt: NOW },
    });
    expect(db.job.updateMany).toHaveBeenNthCalledWith(2, {
      where: { userId: "u1", status: "Running" },
      data: { cancelRequested: true },
    });
  });
});

describe("hasLiveJob", () => {
  const NOW = new Date("2026-12-23T10:00:00Z");

  it("counts only a running job whose worker checked in within 30 seconds", async () => {
    vi.mocked(db.job.findFirst).mockResolvedValue({ id: "j1" } as never);

    expect(await hasLiveJob("u1", NOW)).toBe(true);

    expect(db.job.findFirst).toHaveBeenCalledWith({
      where: {
        userId: "u1",
        status: "Running",
        heartbeatAt: { gt: new Date("2026-12-23T09:59:30Z") },
      },
      select: { id: true },
    });
  });

  it("is false when there is no such job", async () => {
    expect(await hasLiveJob("u1", NOW)).toBe(false);
  });
});

describe("startUserJob", () => {
  it("reattaches the user to their own run", async () => {
    vi.mocked(db.job.findFirst).mockResolvedValue({
      id: "j1",
      command: "scan",
      status: "Running",
    } as never);

    expect(await startUserJob("u1", "scan")).toMatchObject({ job: { id: "j1" }, reused: true });

    expect(db.job.updateMany).not.toHaveBeenCalled();
    expect(db.job.create).not.toHaveBeenCalled();
    expect(notifyJobQueued).not.toHaveBeenCalled();
    expect(ensureWorkerRunning).not.toHaveBeenCalled();
  });

  it("cancels the user's background refresh before queuing their run", async () => {
    await startUserJob("u1", "evaluate:all");

    expect(db.job.updateMany).toHaveBeenNthCalledWith(1, {
      where: { userId: "u1", command: { in: ["refresh"] }, status: "Queued" },
      data: { status: "Canceled", finishedAt: expect.any(Date) },
    });
    expect(db.job.updateMany).toHaveBeenNthCalledWith(2, {
      where: { userId: "u1", command: { in: ["refresh"] }, status: "Running" },
      data: { cancelRequested: true },
    });
    expect(db.job.create).toHaveBeenCalledWith({ data: { userId: "u1", command: "evaluate:all" } });
    expect(vi.mocked(db.job.updateMany).mock.invocationCallOrder[1]).toBeLessThan(
      vi.mocked(db.job.create).mock.invocationCallOrder[0] as number,
    );
  });

  it("returns the queued job as new, and wakes a worker for it", async () => {
    const result = await startUserJob("u1", "evaluate:all");

    expect(result).toEqual({ job: QUEUED_JOB, reused: false });
    expect(notifyJobQueued).toHaveBeenCalledTimes(1);
    expect(ensureWorkerRunning).toHaveBeenCalledTimes(1);
  });
});

describe("claimNextJob", () => {
  it("claims per-job commands first and background refreshes last", async () => {
    await claimNextJob();

    const [strings, ...values] = vi.mocked(db.$queryRaw).mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join("?").replace(/\s+/g, " ")).toMatch(
      /ORDER BY \(command = ANY\(\?::text\[\]\)\) DESC, \(command = ANY\(\?::text\[\]\)\) ASC, "createdAt" ASC/,
    );
    // The per-job list fills the first placeholder, the background list the second.
    expect(values).toContainEqual(["tailor", "render-cv"]);
    expect(values).toContainEqual(["refresh"]);
    expect(values.findIndex((v) => Array.isArray(v) && v[0] === "tailor")).toBeLessThan(
      values.findIndex((v) => Array.isArray(v) && v[0] === "refresh"),
    );
  });

  it("returns null when the queue is empty", async () => {
    expect(await claimNextJob()).toBeNull();
  });

  it("returns the job it claimed", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ id: "j1" }]);
    expect(await claimNextJob()).toEqual({ id: "j1" });
  });
});
