import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TailoredCv } from "../src/lib/tailor.js";
import { TAILOR_ERRORS } from "../src/lib/tailor.js";

// The store is a set of conditional writes. Nothing here reaches Postgres: the
// client is a stand-in, and the tests read the `where` and `data` it was given.

const m = vi.hoisted(() => ({
  create: vi.fn(),
  updateMany: vi.fn(),
  findFirst: vi.fn(),
  appFindFirst: vi.fn(),
  appUpdateMany: vi.fn(),
  transaction: vi.fn(),
  // The writes inside an interactive transaction go through `tx`, not `db`.
  txUpdateMany: vi.fn(),
  txAppUpdateMany: vi.fn(),
  latestJobForTarget: vi.fn(),
}));

vi.mock("../src/lib/db.js", () => ({
  db: {
    tailoredResume: {
      create: m.create,
      updateMany: m.updateMany,
      findFirst: m.findFirst,
    },
    application: { findFirst: m.appFindFirst, updateMany: m.appUpdateMany },
    $transaction: m.transaction,
  },
}));
vi.mock("../src/lib/jobs.js", () => ({ latestJobForTarget: m.latestJobForTarget }));

import {
  TAILOR_STUCK_MS,
  getApplicationLocation,
  getOwnedApplication,
  getTailoredResume,
  markTailorFailed,
  markTailorReady,
  reconcileTailoredResume,
  saveTailorDraft,
  saveUserDraft,
  startTailoring,
  stuckMessage,
} from "../src/lib/tailored-resume-store.js";

const USER_ID = "user-1";
const APP_ID = "0b6f7a52-5c1e-4f2f-9d6e-1d6f3f4a9a01";
const NOW = new Date("2026-12-22T12:00:00.000Z");
const OLD = new Date(NOW.getTime() - 3_600_000);

const P2002 = new Prisma.PrismaClientKnownRequestError("dup", {
  code: "P2002",
  clientVersion: "7",
});

const VERIFIED: TailoredCv = {
  summary: { text: "Backend engineer.", source: "summary", flags: [] },
  experience: [
    {
      source: 0,
      highlights: [
        { text: "Cut p99 latency by 40%.", source: "experience[0].highlights[0]", flags: [] },
      ],
    },
  ],
  skills: ["TypeScript"],
};

const tx = {
  tailoredResume: { updateMany: m.txUpdateMany },
  application: { updateMany: m.txAppUpdateMany },
};

beforeEach(() => {
  vi.resetAllMocks();
  m.updateMany.mockResolvedValue({ count: 1 });
  m.appUpdateMany.mockResolvedValue({ count: 1 });
  m.txUpdateMany.mockResolvedValue({ count: 1 });
  m.txAppUpdateMany.mockResolvedValue({ count: 1 });
  // The callback form: run it with the transaction client.
  m.transaction.mockImplementation(async (run: (client: typeof tx) => Promise<unknown>) => run(tx));
});

describe("getOwnedApplication", () => {
  it("reads only the signed-in user's row, and only the columns the worker needs", async () => {
    const row = { id: APP_ID, company: "Acme", role: "Engineer" };
    m.appFindFirst.mockResolvedValue(row);

    expect(await getOwnedApplication(USER_ID, APP_ID)).toBe(row);

    expect(m.appFindFirst.mock.calls[0][0]).toEqual({
      where: { id: APP_ID, userId: USER_ID },
      select: {
        id: true,
        company: true,
        role: true,
        score: true,
        scoreNumeric: true,
        url: true,
        jdText: true,
        reportName: true,
      },
    });
  });

  it("returns null for another user's application", async () => {
    m.appFindFirst.mockResolvedValue(null);
    expect(await getOwnedApplication("someone-else", APP_ID)).toBeNull();
  });
});

describe("getApplicationLocation", () => {
  it("reads the application's location for the paper size", async () => {
    m.appFindFirst.mockResolvedValue({ location: "  Berlin, Germany " });

    expect(await getApplicationLocation("u1", "a1")).toBe("Berlin, Germany");

    expect(m.appFindFirst).toHaveBeenCalledWith({
      where: { id: "a1", userId: "u1" },
      select: { location: true },
    });
  });

  it("is null when the location is unknown or the application isn't the user's", async () => {
    for (const row of [null, { location: null }, { location: "  " }]) {
      m.appFindFirst.mockResolvedValue(row);
      expect(await getApplicationLocation("u1", "a1"), JSON.stringify(row)).toBeNull();
    }
  });
});

describe("getTailoredResume", () => {
  it("reads the row for this user and application", async () => {
    const row = { status: "draft" };
    m.findFirst.mockResolvedValue(row);

    expect(await getTailoredResume(USER_ID, APP_ID)).toBe(row);
    expect(m.findFirst.mock.calls[0][0]).toEqual({
      where: { userId: USER_ID, applicationId: APP_ID },
    });
  });
});

describe("startTailoring", () => {
  it("starts tailoring with a new drafting row", async () => {
    expect(await startTailoring(USER_ID, APP_ID, NOW)).toBe("started");
    expect(m.create.mock.calls[0][0]).toEqual({
      data: { userId: USER_ID, applicationId: APP_ID, status: "drafting", createdAt: NOW },
    });
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("restarts a finished row and resets when the draft started", async () => {
    m.create.mockRejectedValueOnce(P2002);
    m.updateMany.mockResolvedValueOnce({ count: 1 });

    expect(await startTailoring(USER_ID, APP_ID, NOW)).toBe("started");

    expect(m.updateMany.mock.calls[0][0]).toEqual({
      where: {
        userId: USER_ID,
        applicationId: APP_ID,
        status: { in: ["draft", "ready", "failed"] },
      },
      data: {
        status: "drafting",
        draft: Prisma.DbNull,
        error: null,
        approvedAt: null,
        createdAt: NOW,
      },
    });
  });

  it("reports busy while a draft or PDF is being made", async () => {
    m.create.mockRejectedValueOnce(P2002);
    m.updateMany.mockResolvedValueOnce({ count: 0 });

    expect(await startTailoring(USER_ID, APP_ID, NOW)).toBe("busy");
  });

  it("lets any other database error through instead of calling it busy", async () => {
    const down = new Error("connection refused");
    m.create.mockRejectedValueOnce(down);

    await expect(startTailoring(USER_ID, APP_ID, NOW)).rejects.toBe(down);
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("lets a different Prisma error code through", async () => {
    const other = new Prisma.PrismaClientKnownRequestError("fk", {
      code: "P2003",
      clientVersion: "7",
    });
    m.create.mockRejectedValueOnce(other);

    await expect(startTailoring(USER_ID, APP_ID, NOW)).rejects.toBe(other);
    expect(m.updateMany).not.toHaveBeenCalled();
  });
});

describe("saveTailorDraft", () => {
  it("moves a drafting row to draft", async () => {
    expect(await saveTailorDraft(USER_ID, APP_ID, VERIFIED)).toBe(true);
    expect(m.updateMany.mock.calls[0][0]).toEqual({
      where: { userId: USER_ID, applicationId: APP_ID, status: "drafting" },
      data: { draft: VERIFIED, status: "draft", error: null },
    });
  });

  it("returns false when the row is no longer drafting", async () => {
    m.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await saveTailorDraft(USER_ID, APP_ID, VERIFIED)).toBe(false);
  });
});

describe("saveUserDraft", () => {
  it("approving moves the draft to rendering and stamps approvedAt", async () => {
    expect(await saveUserDraft(USER_ID, APP_ID, VERIFIED, true, NOW)).toBe("saved");
    expect(m.updateMany.mock.calls[0][0].data).toEqual({
      draft: VERIFIED,
      status: "rendering",
      error: null,
      approvedAt: NOW,
    });
  });

  it("saving without approval moves a ready row back to draft", async () => {
    expect(await saveUserDraft(USER_ID, APP_ID, VERIFIED, false, NOW)).toBe("saved");
    expect(m.updateMany.mock.calls[0][0].data).toEqual({
      draft: VERIFIED,
      status: "draft",
      error: null,
    });
  });

  it("writes only to a row that isn't being drafted or rendered", async () => {
    await saveUserDraft(USER_ID, APP_ID, VERIFIED, true, NOW);
    expect(m.updateMany.mock.calls[0][0].where).toEqual({
      userId: USER_ID,
      applicationId: APP_ID,
      status: { in: ["draft", "ready", "failed"] },
    });
  });

  it("reports busy when the row is being drafted or rendered", async () => {
    m.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await saveUserDraft(USER_ID, APP_ID, VERIFIED, true, NOW)).toBe("busy");
  });
});

describe("markTailorFailed", () => {
  it("fails the row only while it is still in the state the caller saw", async () => {
    await markTailorFailed(USER_ID, APP_ID, TAILOR_ERRORS.aiFailed, "drafting");
    expect(m.updateMany.mock.calls[0][0]).toEqual({
      where: { userId: USER_ID, applicationId: APP_ID, status: "drafting" },
      data: { status: "failed", error: TAILOR_ERRORS.aiFailed },
    });
  });
});

describe("markTailorReady", () => {
  it("marks ready and sets Application.pdf to ✅ in one transaction", async () => {
    expect(await markTailorReady(USER_ID, APP_ID, "cv/user-1/x.pdf")).toBe(true);

    expect(m.transaction).toHaveBeenCalledTimes(1);
    expect(m.txUpdateMany.mock.calls[0][0]).toEqual({
      where: { userId: USER_ID, applicationId: APP_ID, status: "rendering" },
      data: { status: "ready", pdfKey: "cv/user-1/x.pdf", error: null },
    });
    expect(m.txAppUpdateMany.mock.calls[0][0]).toEqual({
      where: { id: APP_ID, userId: USER_ID },
      data: { pdf: "✅" },
    });
    // Both writes ran inside the transaction, not on the shared client.
    expect(m.updateMany).not.toHaveBeenCalled();
    expect(m.appUpdateMany).not.toHaveBeenCalled();
  });

  it("leaves Application.pdf alone when the row has moved on", async () => {
    m.txUpdateMany.mockResolvedValueOnce({ count: 0 });

    expect(await markTailorReady(USER_ID, APP_ID, "cv/user-1/x.pdf")).toBe(false);

    expect(m.txUpdateMany).toHaveBeenCalledTimes(1);
    expect(m.txAppUpdateMany).not.toHaveBeenCalled();
    expect(m.appUpdateMany).not.toHaveBeenCalled();
  });
});

describe("scoping", () => {
  it("scopes every write to the user", async () => {
    // Both paths of startTailoring, then every other write.
    await startTailoring(USER_ID, APP_ID, NOW);
    m.create.mockRejectedValueOnce(P2002);
    await startTailoring(USER_ID, APP_ID, NOW);
    await saveTailorDraft(USER_ID, APP_ID, VERIFIED);
    await saveUserDraft(USER_ID, APP_ID, VERIFIED, true, NOW);
    await markTailorFailed(USER_ID, APP_ID, TAILOR_ERRORS.stuck, "rendering");
    await markTailorReady(USER_ID, APP_ID, "cv/user-1/x.pdf");

    expect(m.create.mock.calls.length).toBeGreaterThan(0);
    for (const [arg] of m.create.mock.calls) expect(arg.data.userId).toBe(USER_ID);
    expect(m.updateMany.mock.calls.length).toBe(4);
    for (const [arg] of m.updateMany.mock.calls) expect(arg.where.userId).toBe(USER_ID);
    // markTailorReady writes inside its transaction.
    expect(m.txUpdateMany.mock.calls.length).toBe(1);
    expect(m.txAppUpdateMany.mock.calls.length).toBe(1);
    for (const [arg] of m.txUpdateMany.mock.calls) expect(arg.where.userId).toBe(USER_ID);
    for (const [arg] of m.txAppUpdateMany.mock.calls) expect(arg.where.userId).toBe(USER_ID);
  });
});

describe("stuckMessage", () => {
  const ROW_UPDATED = new Date(NOW.getTime() - 60_000);
  const AFTER_ROW = new Date(NOW.getTime() - 30_000);
  const BEFORE_ROW = new Date(NOW.getTime() - 120_000);

  it("fails a drafting row whose job failed or was canceled", () => {
    for (const status of ["Failed", "Canceled"] as const) {
      expect(
        stuckMessage(
          { status: "drafting", updatedAt: ROW_UPDATED },
          { status, finishedAt: AFTER_ROW },
          NOW,
        ),
      ).toBe(TAILOR_ERRORS.stuck);
    }
  });

  it("fails a rendering row whose job failed", () => {
    expect(
      stuckMessage(
        { status: "rendering", updatedAt: ROW_UPDATED },
        { status: "Failed", finishedAt: AFTER_ROW },
        NOW,
      ),
    ).toBe(TAILOR_ERRORS.stuck);
  });

  it("leaves a row alone while its job is queued or running", () => {
    for (const status of ["Queued", "Running"] as const) {
      expect(
        stuckMessage({ status: "rendering", updatedAt: OLD }, { status, finishedAt: null }, NOW),
      ).toBeNull();
    }
  });

  it("fails a row with no job after 10 minutes", () => {
    expect(TAILOR_STUCK_MS).toBe(600_000);
    expect(
      stuckMessage({ status: "drafting", updatedAt: new Date(NOW.getTime() - 600_001) }, null, NOW),
    ).toBe(TAILOR_ERRORS.stuck);
    expect(
      stuckMessage({ status: "drafting", updatedAt: new Date(NOW.getTime() - 60_000) }, null, NOW),
    ).toBeNull();
  });

  it("does not fail a row at exactly 10 minutes", () => {
    expect(
      stuckMessage({ status: "drafting", updatedAt: new Date(NOW.getTime() - 600_000) }, null, NOW),
    ).toBeNull();
  });

  it("ignores rows that aren't in progress", () => {
    for (const status of ["draft", "ready", "failed"]) {
      expect(stuckMessage({ status, updatedAt: OLD }, null, NOW)).toBeNull();
      expect(
        stuckMessage({ status, updatedAt: OLD }, { status: "Failed", finishedAt: NOW }, NOW),
      ).toBeNull();
    }
  });

  it("does not blame a fresh row for an older job's failure", () => {
    expect(
      stuckMessage(
        { status: "drafting", updatedAt: NOW },
        { status: "Failed", finishedAt: BEFORE_ROW },
        NOW,
      ),
    ).toBeNull();
  });

  it("falls back to the 10-minute rule when the failed job is older than the row", () => {
    const old = { status: "Failed", finishedAt: BEFORE_ROW } as const;
    expect(
      stuckMessage({ status: "drafting", updatedAt: new Date(NOW.getTime() - 600_001) }, old, NOW),
    ).toBe(TAILOR_ERRORS.stuck);
  });

  it("treats a failed job with no finish time as no job", () => {
    const unfinished = { status: "Failed", finishedAt: null } as const;
    expect(
      stuckMessage({ status: "drafting", updatedAt: ROW_UPDATED }, unfinished, NOW),
    ).toBeNull();
  });

  it("treats a job that succeeded without moving the row as no job", () => {
    const done = { status: "Succeeded", finishedAt: AFTER_ROW } as const;
    expect(stuckMessage({ status: "drafting", updatedAt: ROW_UPDATED }, done, NOW)).toBeNull();
    expect(
      stuckMessage({ status: "drafting", updatedAt: new Date(NOW.getTime() - 600_001) }, done, NOW),
    ).toBe(TAILOR_ERRORS.stuck);
  });
});

describe("reconcileTailoredResume", () => {
  it("marks a stuck row failed only if it is still in that state", async () => {
    const updatedAt = new Date(NOW.getTime() - 60_000);
    const finishedAt = new Date(NOW.getTime() - 30_000);
    m.findFirst
      .mockResolvedValueOnce({ status: "drafting", updatedAt })
      .mockResolvedValueOnce({ status: "failed" });
    m.latestJobForTarget.mockResolvedValue({ status: "Failed", finishedAt });

    const row = await reconcileTailoredResume(USER_ID, APP_ID, NOW);

    expect(m.latestJobForTarget).toHaveBeenCalledWith(USER_ID, APP_ID);
    expect(m.updateMany.mock.calls[0][0]).toEqual({
      where: { userId: USER_ID, applicationId: APP_ID, status: "drafting" },
      data: { status: "failed", error: TAILOR_ERRORS.stuck },
    });
    expect(row).toEqual({ status: "failed" });
  });

  it("passes the job's finish time through, so an older job's failure is ignored", async () => {
    m.findFirst.mockResolvedValueOnce({ status: "drafting", updatedAt: NOW });
    m.latestJobForTarget.mockResolvedValue({
      status: "Failed",
      finishedAt: new Date(NOW.getTime() - 120_000),
    });

    const row = await reconcileTailoredResume(USER_ID, APP_ID, NOW);

    expect(m.updateMany).not.toHaveBeenCalled();
    expect(row).toEqual({ status: "drafting", updatedAt: NOW });
  });

  it("fails a rendering row from the state it was read in", async () => {
    m.findFirst
      .mockResolvedValueOnce({ status: "rendering", updatedAt: new Date(NOW.getTime() - 600_001) })
      .mockResolvedValueOnce({ status: "failed" });
    m.latestJobForTarget.mockResolvedValue(null);

    await reconcileTailoredResume(USER_ID, APP_ID, NOW);

    expect(m.updateMany.mock.calls[0][0].where).toEqual({
      userId: USER_ID,
      applicationId: APP_ID,
      status: "rendering",
    });
  });

  it("leaves a row alone while its job is still running", async () => {
    const row = { status: "rendering", updatedAt: OLD };
    m.findFirst.mockResolvedValueOnce(row);
    m.latestJobForTarget.mockResolvedValue({ status: "Running", finishedAt: null });

    expect(await reconcileTailoredResume(USER_ID, APP_ID, NOW)).toBe(row);
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("does not look up a job for a row that isn't in progress", async () => {
    const row = { status: "ready", updatedAt: OLD };
    m.findFirst.mockResolvedValueOnce(row);

    expect(await reconcileTailoredResume(USER_ID, APP_ID, NOW)).toBe(row);
    expect(m.latestJobForTarget).not.toHaveBeenCalled();
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("returns null when there is no row", async () => {
    m.findFirst.mockResolvedValueOnce(null);

    expect(await reconcileTailoredResume(USER_ID, APP_ID, NOW)).toBeNull();
    expect(m.latestJobForTarget).not.toHaveBeenCalled();
  });
});
