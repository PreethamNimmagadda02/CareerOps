import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/db.js", () => ({
  db: {
    posting: { findFirst: vi.fn(), findMany: vi.fn() },
    application: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    applicationEvent: { create: vi.fn(), findFirst: vi.fn(), delete: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
// Only the lookup is replaced; the USCIS line wording stays real.
vi.mock("../src/lib/sponsorship.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/sponsorship.js")>()),
  sponsorHistoryFor: vi.fn(),
}));

import { lookup } from "node:dns/promises";
import { Prisma } from "@prisma/client";
import { db } from "../src/lib/db.js";
import { unknownEligibilityContext, type EligibilityFacts } from "../src/lib/eligibility.js";
import {
  sponsorHistoryFor,
  sponsorHistoryLine,
  type SponsorHistory,
} from "../src/lib/sponsorship.js";
import type { WorkSetup } from "../src/lib/work-setups.js";
import { toEligibilityView } from "../web/lib/eligibility-view.ts";
import {
  addManualApplication,
  readApplicationDetails,
  readApplications,
  recordFollowUp,
  recordReferralDraft,
  saveJobDescription,
  updateApplicationNotes,
  undoStatusChange,
  updateApplicationStatus,
} from "../web/lib/tracker.ts";

const USER = "user-1";
const ROW_ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";

/** The `where` of the first call to a mocked Prisma method. */
function firstWhere(fn: unknown): { userId?: string; url?: { in: string[] } } {
  const calls = (fn as { mock: { calls: Array<[{ where: never }]> } }).mock.calls;
  return calls[0]?.[0].where ?? {};
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(lookup).mockResolvedValue([{ address: "104.18.32.7", family: 4 }] as never);
  vi.mocked(db.posting.findFirst).mockResolvedValue(null);
  vi.mocked(db.posting.findMany).mockResolvedValue([]);
  vi.mocked(db.application.findMany).mockResolvedValue([]);
  vi.mocked(db.application.findFirst).mockResolvedValue(null);
  vi.mocked(db.application.create).mockResolvedValue({ id: ROW_ID } as never);
  vi.mocked(db.$transaction).mockImplementation((async (fn: (tx: unknown) => unknown) =>
    fn(db)) as never);
});

describe("addManualApplication", () => {
  it("finds the job in the corpus when it's pasted with tracking tags and a slash", async () => {
    const corpusUrl = "https://boards.greenhouse.io/groww/jobs/123";
    vi.mocked(db.posting.findFirst).mockResolvedValue({
      url: corpusUrl,
      company: "Groww",
      title: "Backend Engineer",
      location: "Bengaluru",
    } as never);

    const result = await addManualApplication({
      userId: USER,
      url: `${corpusUrl}/?utm_source=linkedin&utm_medium=social`,
    });

    expect(result).toEqual({ ok: true, id: ROW_ID });
    expect(firstWhere(db.posting.findFirst).url?.in).toContain(corpusUrl);
    expect(db.application.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          url: corpusUrl,
          company: "Groww",
          role: "Backend Engineer",
          location: "Bengaluru",
          manual: true,
        }),
      }),
    );
  });

  it("marks a hand-added job chosen from the start", async () => {
    vi.mocked(db.posting.findFirst).mockResolvedValue(null);

    const result = await addManualApplication({
      userId: USER,
      url: "https://jobs.example.com/9",
      company: "Acme",
      role: "Backend Engineer",
    });

    // In the set the AI scores before the next time the list's fits are worked out.
    expect(result).toEqual({ ok: true, id: ROW_ID });
    expect(db.application.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ manual: true, chosen: true }) }),
    );
  });

  it("refuses a job the candidate already tracks under another form of the link", async () => {
    vi.mocked(db.application.findFirst).mockResolvedValue({ id: "existing" } as never);

    const result = await addManualApplication({
      userId: USER,
      url: "https://jobs.example.com/1/?utm_source=x",
      company: "Acme",
      role: "Engineer",
    });

    expect(result).toMatchObject({ ok: false, status: 409 });
    const where = firstWhere(db.application.findFirst);
    expect(where.userId).toBe(USER);
    expect(where.url?.in).toEqual(
      expect.arrayContaining(["https://jobs.example.com/1", "https://jobs.example.com/1/"]),
    );
    expect(db.application.create).not.toHaveBeenCalled();
  });

  it("turns two simultaneous adds of one link into 'already tracking', not a crash", async () => {
    vi.mocked(db.application.create).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
      }),
    );
    const result = await addManualApplication({
      userId: USER,
      url: "https://jobs.example.com/2",
      company: "Acme",
      role: "Engineer",
    });
    expect(result).toMatchObject({ ok: false, status: 409 });
  });

  it("refuses links into a private network before touching the database", async () => {
    vi.mocked(lookup).mockResolvedValue([{ address: "10.0.0.5", family: 4 }] as never);
    for (const url of [
      "http://169.254.169.254/latest/meta-data/",
      "https://intranet.example.com/jobs/1",
    ]) {
      const result = await addManualApplication({ userId: USER, url, company: "A", role: "B" });
      expect(result, url).toMatchObject({ ok: false, status: 400 });
      expect(!result.ok && result.error, url).toMatch(/private network/);
    }
    expect(db.posting.findFirst).not.toHaveBeenCalled();
    expect(db.application.create).not.toHaveBeenCalled();
  });

  it("stores a pasted description, and LinkedIn links as the job's own page", async () => {
    await addManualApplication({
      userId: USER,
      url: "https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4012345678",
      company: "Acme",
      role: "Engineer",
      jdText: "  We build payments infrastructure.  ",
    });
    expect(db.application.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          url: "https://www.linkedin.com/jobs/view/4012345678",
          jdText: "We build payments infrastructure.",
        }),
      }),
    );
  });

  it("stamps the row with the day in the user's time zone", async () => {
    // 20:00 UTC on 22 Dec is already 23 Dec in India (UTC+5:30).
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T20:00:00Z") });
    try {
      const add = (timeZone?: string) =>
        addManualApplication({
          userId: USER,
          url: "https://jobs.example.com/3",
          company: "Acme",
          role: "Engineer",
          timeZone,
        });

      await add("Asia/Kolkata");
      await add();

      const rows = vi.mocked(db.application.create).mock.calls;
      expect(rows[0]?.[0].data).toMatchObject({ date: "2026-12-23" });
      expect(rows[1]?.[0].data).toMatchObject({ date: "2026-12-22" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("notes and pasted descriptions", () => {
  it("only ever update the signed-in user's own row", async () => {
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 0 } as never);
    expect(await updateApplicationNotes({ userId: "someone-else", num: ROW_ID, notes: "hi" })).toBe(
      false,
    );
    expect(db.application.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ROW_ID, userId: "someone-else" } }),
    );
  });

  it("treat a malformed id as not found instead of sending it to Postgres", async () => {
    expect(await updateApplicationNotes({ userId: USER, num: "not-a-uuid", notes: "hi" })).toBe(
      false,
    );
    expect(
      await saveJobDescription({ userId: USER, num: "1 OR 1=1", jdText: "x".repeat(300) }),
    ).toBe(false);
    expect(db.application.updateMany).not.toHaveBeenCalled();
  });

  it("saving a pasted description clears the 'couldn't read' marker", async () => {
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as never);
    expect(await saveJobDescription({ userId: USER, num: ROW_ID, jdText: " text " })).toBe(true);
    expect(db.application.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ROW_ID, userId: USER },
        data: expect.objectContaining({ jdText: "text", jdError: null }),
      }),
    );
  });
});

describe("status changes", () => {
  const D1 = new Date("2026-12-01T10:00:00.000Z");
  const D2 = new Date("2026-12-05T10:00:00.000Z");

  const EVENT = "7d1f0a52-5b8e-4d0b-9a44-1c2d3e4f5a6b";
  const OLDER_EVENT = "1a1f0a52-5b8e-4d0b-9a44-1c2d3e4f5a6b";

  beforeEach(() => {
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as never);
    vi.mocked(db.applicationEvent.create).mockResolvedValue({ id: EVENT } as never);
  });

  /** What `findFirst` finds for the row being moved. */
  function rowIs(row: { status: string; appliedAt: Date | null }) {
    vi.mocked(db.application.findFirst).mockResolvedValue({
      id: ROW_ID,
      scoreNumeric: 4.3,
      recommendation: "APPLY_NOW",
      ...row,
    } as never);
  }

  /** The one `application.updateMany` call. */
  function theUpdate(): { where: Record<string, unknown>; data: Record<string, unknown> } {
    const calls = vi.mocked(db.application.updateMany).mock.calls;
    expect(calls).toHaveLength(1);
    return calls[0]?.[0] as { where: Record<string, unknown>; data: Record<string, unknown> };
  }
  const updateData = () => theUpdate().data;

  it("stamps appliedAt the first time a job moves to Applied and logs the change with its grade", async () => {
    rowIs({ status: "Evaluated", appliedAt: null });

    const result = await updateApplicationStatus({
      userId: USER,
      num: ROW_ID,
      newStatus: "Applied",
    });

    expect(result).toEqual({ status: "Applied", appliedAt: expect.any(Date), changeId: EVENT });
    // The write is limited to this user's row, in the status that was read, and
    // only lands if nobody stamped the applied date in the meantime.
    expect(theUpdate().where).toEqual({
      id: ROW_ID,
      userId: USER,
      status: "Evaluated",
      appliedAt: null,
    });
    expect(updateData()).toEqual({ status: "Applied", appliedAt: expect.any(Date) });
    expect(db.applicationEvent.create).toHaveBeenCalledTimes(1);
    expect(vi.mocked(db.applicationEvent.create).mock.calls[0]?.[0].data).toEqual({
      userId: USER,
      applicationId: ROW_ID,
      kind: "status",
      fromStatus: "Evaluated",
      toStatus: "Applied",
      scoreNumeric: 4.3,
      recommendation: "APPLY_NOW",
      // The date the job got, so that taking the change back knows whose date it is.
      at: updateData().appliedAt,
    });
    expect(result?.appliedAt).toEqual(updateData().appliedAt);
  });

  it("keeps the first applied date when the job moves on to Interview", async () => {
    rowIs({ status: "Applied", appliedAt: D1 });

    const result = await updateApplicationStatus({
      userId: USER,
      num: ROW_ID,
      newStatus: "Interview",
    });

    expect(result).toEqual({ status: "Interview", appliedAt: D1, changeId: EVENT });
    expect(updateData()).not.toHaveProperty("appliedAt");
    expect(updateData()).toMatchObject({ status: "Interview" });
    // Not a first apply, so the write doesn't wait on the applied date.
    expect(theUpdate().where).toEqual({ id: ROW_ID, userId: USER, status: "Applied" });
    expect(vi.mocked(db.applicationEvent.create).mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: "Applied",
      toStatus: "Interview",
    });
  });

  it("doesn't invent a date for a job already applied to before dates were tracked", async () => {
    // Applied before `appliedAt` existed: the status says so, the date is blank.
    rowIs({ status: "Applied", appliedAt: null });

    const result = await updateApplicationStatus({
      userId: USER,
      num: ROW_ID,
      newStatus: "Interview",
    });

    expect(result).toEqual({ status: "Interview", appliedAt: null, changeId: EVENT });
    expect(updateData()).not.toHaveProperty("appliedAt");
    expect(updateData()).toMatchObject({ status: "Interview" });
    expect(theUpdate().where).toEqual({ id: ROW_ID, userId: USER, status: "Applied" });
    expect(vi.mocked(db.applicationEvent.create).mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: "Applied",
      toStatus: "Interview",
    });
  });

  it("keeps appliedAt when a job is moved back to Evaluated", async () => {
    rowIs({ status: "Applied", appliedAt: D1 });

    const result = await updateApplicationStatus({
      userId: USER,
      num: ROW_ID,
      newStatus: "Evaluated",
    });

    expect(result).toEqual({ status: "Evaluated", appliedAt: D1, changeId: EVENT });
    expect(updateData()).not.toHaveProperty("appliedAt");
    expect(vi.mocked(db.applicationEvent.create).mock.calls[0]?.[0].data).toMatchObject({
      fromStatus: "Applied",
      toStatus: "Evaluated",
    });
  });

  it("does not stamp appliedAt for a move that isn't an application (Evaluated to Rejected)", async () => {
    rowIs({ status: "Evaluated", appliedAt: null });

    const result = await updateApplicationStatus({
      userId: USER,
      num: ROW_ID,
      newStatus: "Rejected",
    });

    expect(result).toEqual({ status: "Rejected", appliedAt: null, changeId: EVENT });
    expect(updateData()).not.toHaveProperty("appliedAt");
    expect(db.applicationEvent.create).toHaveBeenCalledTimes(1);
  });

  it("writes nothing when the status is unchanged", async () => {
    rowIs({ status: "Applied", appliedAt: D1 });

    const result = await updateApplicationStatus({
      userId: USER,
      num: ROW_ID,
      newStatus: "Applied",
    });

    expect(result).toEqual({ status: "Applied", appliedAt: D1, changeId: null });
    expect(db.application.updateMany).not.toHaveBeenCalled();
    expect(db.applicationEvent.create).not.toHaveBeenCalled();
  });

  it("only touches the signed-in user's row", async () => {
    vi.mocked(db.application.findFirst).mockResolvedValue(null);

    const result = await updateApplicationStatus({
      userId: "someone-else",
      num: ROW_ID,
      newStatus: "Applied",
    });

    expect(result).toBeNull();
    expect(db.application.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ROW_ID, userId: "someone-else" } }),
    );
    expect(db.application.updateMany).not.toHaveBeenCalled();
    expect(db.applicationEvent.create).not.toHaveBeenCalled();
  });

  it("treats a malformed id as not found instead of sending it to Postgres", async () => {
    const result = await updateApplicationStatus({
      userId: USER,
      num: "not-a-uuid",
      newStatus: "Applied",
    });

    expect(result).toBeNull();
    expect(db.application.findFirst).not.toHaveBeenCalled();
  });

  it("lets a real database error through instead of calling the job missing", async () => {
    rowIs({ status: "Evaluated", appliedAt: null });
    vi.mocked(db.$transaction).mockRejectedValue(new Error("connection lost"));

    await expect(
      updateApplicationStatus({ userId: USER, num: ROW_ID, newStatus: "Applied" }),
    ).rejects.toThrow("connection lost");
  });

  it("logs nothing when another request changed the status first", async () => {
    vi.mocked(db.application.findFirst)
      .mockResolvedValueOnce({
        id: ROW_ID,
        status: "Evaluated",
        appliedAt: null,
        scoreNumeric: 4.3,
        recommendation: "APPLY_NOW",
      } as never)
      .mockResolvedValueOnce({ status: "Interview", appliedAt: D2 } as never);
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 0 } as never);

    const result = await updateApplicationStatus({
      userId: USER,
      num: ROW_ID,
      newStatus: "Applied",
    });

    expect(db.applicationEvent.create).not.toHaveBeenCalled();
    // Says what the job is now: the caller asked for another status.
    expect(result).toEqual({ status: "Interview", appliedAt: D2, changeId: null });
    expect(vi.mocked(db.application.findFirst).mock.calls[1]?.[0]).toMatchObject({
      where: { id: ROW_ID, userId: USER },
    });
  });

  describe("taking a change back", () => {
    const undo = (over: Partial<Parameters<typeof undoStatusChange>[0]> = {}) =>
      undoStatusChange({ userId: USER, num: ROW_ID, changeId: EVENT, ...over });

    /** The job's newest status change; none when the history is empty. */
    function newestChangeIs(change?: {
      id?: string;
      fromStatus: string | null;
      toStatus: string;
      at: Date;
    }) {
      vi.mocked(db.applicationEvent.findFirst).mockResolvedValue(
        (change ? { id: EVENT, ...change } : null) as never,
      );
    }

    /** Nothing was written, and the answer says what the job is now. */
    async function leavesItAlone(now: { status: string; appliedAt: Date | null }) {
      expect(await undo()).toEqual({ undone: false, ...now });
      expect(db.application.updateMany).not.toHaveBeenCalled();
      expect(db.applicationEvent.delete).not.toHaveBeenCalled();
    }

    it("puts a mistaken Applied back, with the date it left and its line in the history", async () => {
      rowIs({ status: "Applied", appliedAt: D2 });
      newestChangeIs({ fromStatus: "Evaluated", toStatus: "Applied", at: D2 });

      expect(await undo()).toEqual({ undone: true, status: "Evaluated", appliedAt: null });
      expect(theUpdate()).toEqual({
        where: { id: ROW_ID, userId: USER, status: "Applied" },
        data: { status: "Evaluated", appliedAt: null },
      });
      expect(db.applicationEvent.delete).toHaveBeenCalledWith({ where: { id: EVENT } });
      expect(vi.mocked(db.applicationEvent.findFirst).mock.calls[0]?.[0]).toMatchObject({
        where: { applicationId: ROW_ID, userId: USER, kind: "status" },
        orderBy: { at: "desc" },
      });
    });

    it("keeps an applied date that an older change gave", async () => {
      rowIs({ status: "Applied", appliedAt: D1 });
      newestChangeIs({ fromStatus: "Evaluated", toStatus: "Applied", at: D2 });

      expect(await undo()).toEqual({ undone: true, status: "Evaluated", appliedAt: D1 });
      expect(updateData()).toEqual({ status: "Evaluated" });
    });

    it("leaves the job alone when it was changed again since", async () => {
      rowIs({ status: "Interview", appliedAt: D1 });
      newestChangeIs({ id: OLDER_EVENT, fromStatus: "Applied", toStatus: "Interview", at: D2 });
      await leavesItAlone({ status: "Interview", appliedAt: D1 });
    });

    it("leaves the job alone when its status isn't the one the change gave", async () => {
      rowIs({ status: "Discarded", appliedAt: D1 });
      newestChangeIs({ fromStatus: "Evaluated", toStatus: "Applied", at: D2 });
      await leavesItAlone({ status: "Discarded", appliedAt: D1 });
    });

    it("leaves the job alone when the change doesn't say what came before, or is gone", async () => {
      rowIs({ status: "Applied", appliedAt: D1 });
      newestChangeIs({ fromStatus: null, toStatus: "Applied", at: D2 });
      await leavesItAlone({ status: "Applied", appliedAt: D1 });
      newestChangeIs();
      await leavesItAlone({ status: "Applied", appliedAt: D1 });
    });

    it("keeps the history when another request changes the job at that moment", async () => {
      rowIs({ status: "Applied", appliedAt: D2 });
      newestChangeIs({ fromStatus: "Evaluated", toStatus: "Applied", at: D2 });
      vi.mocked(db.application.updateMany).mockResolvedValue({ count: 0 } as never);

      expect(await undo()).toMatchObject({ undone: false });
      expect(db.applicationEvent.delete).not.toHaveBeenCalled();
    });

    it("finds only the signed-in user's jobs", async () => {
      vi.mocked(db.application.findFirst).mockResolvedValue(null);
      expect(await undo({ userId: "someone-else" })).toBeNull();
      expect(db.application.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: ROW_ID, userId: "someone-else" } }),
      );
      vi.mocked(db.application.findFirst).mockClear();
      expect(await undo({ num: "not-a-uuid" })).toBeNull();
      expect(db.application.findFirst).not.toHaveBeenCalled();
    });
  });

  it("returns null when the job was deleted mid-change", async () => {
    vi.mocked(db.application.findFirst)
      .mockResolvedValueOnce({
        id: ROW_ID,
        status: "Evaluated",
        appliedAt: null,
        scoreNumeric: 4.3,
        recommendation: "APPLY_NOW",
      } as never)
      .mockResolvedValueOnce(null);
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 0 } as never);

    const result = await updateApplicationStatus({
      userId: USER,
      num: ROW_ID,
      newStatus: "Applied",
    });

    expect(result).toBeNull();
    expect(db.applicationEvent.create).not.toHaveBeenCalled();
  });
});

describe("follow-ups and copied referral drafts", () => {
  /** What `findFirst` finds when the job's grade is read for the log. */
  function gradeIs(grade: { scoreNumeric: number | null; recommendation: string | null }) {
    vi.mocked(db.application.findFirst).mockResolvedValue({ id: ROW_ID, ...grade } as never);
  }

  /** The one `application.updateMany` call. */
  function theUpdate(): { where: Record<string, unknown>; data: Record<string, unknown> } {
    const calls = vi.mocked(db.application.updateMany).mock.calls;
    expect(calls).toHaveLength(1);
    return calls[0]?.[0] as { where: Record<string, unknown>; data: Record<string, unknown> };
  }

  describe("recordFollowUp", () => {
    beforeEach(() => {
      vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as never);
    });

    it("recording a follow-up stamps the date and logs it", async () => {
      gradeIs({ scoreNumeric: 4.3, recommendation: "APPLY_NOW" });

      const result = await recordFollowUp({ userId: USER, num: ROW_ID, action: "done" });

      // Only this user's Applied row is stamped, and the date returned is the one stored.
      expect(theUpdate().where).toEqual({ id: ROW_ID, userId: USER, status: "Applied" });
      expect(theUpdate().data).toEqual({ lastFollowUpAt: expect.any(Date) });
      expect(result).toBe(theUpdate().data.lastFollowUpAt);
      // The grade is read for the user's own row.
      expect(db.application.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: ROW_ID, userId: USER } }),
      );
      expect(db.applicationEvent.create).toHaveBeenCalledTimes(1);
      expect(vi.mocked(db.applicationEvent.create).mock.calls[0]?.[0].data).toEqual({
        userId: USER,
        applicationId: ROW_ID,
        kind: "follow_up",
        fromStatus: null,
        toStatus: null,
        scoreNumeric: 4.3,
        recommendation: "APPLY_NOW",
      });
    });

    it("dismissing a nudge stamps the date without logging an outcome", async () => {
      const result = await recordFollowUp({ userId: USER, num: ROW_ID, action: "dismiss" });

      expect(result).toBeInstanceOf(Date);
      expect(theUpdate().where).toEqual({ id: ROW_ID, userId: USER, status: "Applied" });
      expect(theUpdate().data).toEqual({ lastFollowUpAt: result });
      expect(db.applicationEvent.create).not.toHaveBeenCalled();
    });

    it("a follow-up on a job that isn't Applied does nothing", async () => {
      vi.mocked(db.application.updateMany).mockResolvedValue({ count: 0 } as never);

      for (const action of ["done", "dismiss"] as const) {
        expect(await recordFollowUp({ userId: USER, num: ROW_ID, action })).toBeNull();
      }
      expect(db.applicationEvent.create).not.toHaveBeenCalled();
    });

    it("never touches another user's job", async () => {
      vi.mocked(db.application.updateMany).mockResolvedValue({ count: 0 } as never);

      expect(
        await recordFollowUp({ userId: "someone-else", num: ROW_ID, action: "done" }),
      ).toBeNull();
      expect(theUpdate().where).toEqual({
        id: ROW_ID,
        userId: "someone-else",
        status: "Applied",
      });
      expect(db.applicationEvent.create).not.toHaveBeenCalled();
    });

    it("lets a real database error through instead of calling the job missing", async () => {
      vi.mocked(db.$transaction).mockRejectedValue(new Error("connection lost"));

      await expect(recordFollowUp({ userId: USER, num: ROW_ID, action: "done" })).rejects.toThrow(
        "connection lost",
      );
    });
  });

  describe("recordReferralDraft", () => {
    it("a copied referral draft is logged for the user's own row only", async () => {
      gradeIs({ scoreNumeric: 4.3, recommendation: "APPLY_NOW" });

      expect(await recordReferralDraft({ userId: USER, num: ROW_ID })).toBe(true);

      expect(db.application.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: ROW_ID, userId: USER } }),
      );
      expect(db.applicationEvent.create).toHaveBeenCalledTimes(1);
      expect(vi.mocked(db.applicationEvent.create).mock.calls[0]?.[0].data).toEqual({
        userId: USER,
        applicationId: ROW_ID,
        kind: "referral_draft",
        fromStatus: null,
        toStatus: null,
        scoreNumeric: 4.3,
        recommendation: "APPLY_NOW",
      });
    });

    it("logs nothing when the user has no such job", async () => {
      vi.mocked(db.application.findFirst).mockResolvedValue(null);

      expect(await recordReferralDraft({ userId: "someone-else", num: ROW_ID })).toBe(false);

      expect(db.application.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: ROW_ID, userId: "someone-else" } }),
      );
      expect(db.applicationEvent.create).not.toHaveBeenCalled();
    });
  });

  it("both reject a malformed id without querying", async () => {
    expect(await recordFollowUp({ userId: USER, num: "not-a-uuid", action: "done" })).toBeNull();
    expect(await recordFollowUp({ userId: USER, num: "1 OR 1=1", action: "dismiss" })).toBeNull();
    expect(await recordReferralDraft({ userId: USER, num: "not-a-uuid" })).toBe(false);

    expect(db.application.findFirst).not.toHaveBeenCalled();
    expect(db.application.updateMany).not.toHaveBeenCalled();
    expect(db.applicationEvent.create).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("readApplications: the list and a job's details", () => {
  const EVALUATED = {
    id: ROW_ID,
    userId: USER,
    status: "Evaluated",
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
  };
  const DIMENSION = { key: "skills", label: "Skills", weight: 0.4, score: 4, reason: "Go" };

  it("leaves out what only an opened job shows, and doesn't read it", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([EVALUATED] as never);
    const { applications } = await readApplications(USER);
    const hidden = ["archetype", "tldr", "remote", "comp", "insights", "scoredText"];
    expect(vi.mocked(db.application.findMany).mock.calls[0]?.[0]).toMatchObject({
      omit: Object.fromEntries(hidden.map((name) => [name, true])),
    });
    for (const name of [...hidden, "dimensions", "gaps", "recommendationNote"]) {
      expect(applications[0]).not.toHaveProperty(name);
    }
  });

  it("gives up to 500 jobs at once, and says where the next ones start", async () => {
    const rows = Array.from({ length: 501 }, (_, i) => ({ ...EVALUATED, id: `job-${i}` }));
    vi.mocked(db.application.findMany).mockResolvedValue(rows as never);
    const page = await readApplications(USER);
    expect(page.applications).toHaveLength(500);
    expect(page.nextCursor).toBe("job-499");
  });

  it("gives only this user's jobs scored since a time, as rows of the same shape", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([EVALUATED] as never);
    const [row] = (await readApplications(USER)).applications;
    const scoredSince = new Date("2026-12-31T00:10:00.000Z");
    const page = await readApplications(USER, { scoredSince });
    expect(page.applications).toEqual([row]);
    const [all, narrowed] = vi.mocked(db.application.findMany).mock.calls.map(([args]) => args);
    expect(all?.where).toEqual({ userId: USER });
    expect(narrowed).toEqual({
      ...all,
      where: { userId: USER, evaluatedAt: { gte: scoredSince } },
    });
  });

  it("says what to ask from next: a little before it began to read", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T00:10:05.000Z") });
    vi.mocked(db.application.findMany).mockImplementation((async () => {
      vi.setSystemTime(new Date("2026-12-31T00:10:09.000Z"));
      return [];
    }) as never);
    const page = await readApplications(USER);
    vi.useRealTimers();
    expect(page.asOf).toBe("2026-12-31T00:10:00.000Z");
  });

  it("reads one job's details, only for the user it belongs to", async () => {
    vi.mocked(db.application.findFirst).mockResolvedValue({
      archetype: "Platform engineer",
      tldr: "Builds the payments platform.",
      remote: null,
      comp: "€90k",
      insights: { dimensions: [DIMENSION], gaps: ["No Kotlin"], recommendationNote: "Strong fit" },
    } as never);
    expect(await readApplicationDetails(USER, ROW_ID)).toEqual({
      archetype: "Platform engineer",
      tldr: "Builds the payments platform.",
      remote: null,
      comp: "€90k",
      dimensions: [DIMENSION],
      gaps: ["No Kotlin"],
      recommendationNote: "Strong fit",
    });
    expect(firstWhere(db.application.findFirst)).toEqual({ id: ROW_ID, userId: USER });
  });

  it("gives empty details for a job with none stored, and null for one that isn't theirs", async () => {
    const none = { archetype: null, tldr: null, remote: null, comp: null };
    vi.mocked(db.application.findFirst).mockResolvedValue({ ...none, insights: "broken" } as never);
    expect(await readApplicationDetails(USER, ROW_ID)).toEqual({
      ...none,
      dimensions: [],
      gaps: [],
      recommendationNote: null,
    });
    vi.mocked(db.application.findFirst).mockResolvedValue(null);
    expect(await readApplicationDetails(USER, ROW_ID)).toBeNull();
  });
});

describe("readApplications: dates and the taken-down notice", () => {
  const APPLIED = new Date("2026-12-09T10:00:00.000Z");
  const FOLLOWED_UP = new Date("2026-12-16T10:00:00.000Z");

  /** A stored job row with just enough fields for `readApplications`. */
  function row(id: string, url: string | null, extra: Record<string, unknown> = {}) {
    return {
      id,
      userId: USER,
      url,
      status: "Applied",
      manual: false,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      appliedAt: null,
      lastFollowUpAt: null,
      ...extra,
    };
  }

  /** The tracker finds the page of jobs, then looks them up on the employers' boards. */
  function pageIs(rows: Array<ReturnType<typeof row>>) {
    vi.mocked(db.application.findMany).mockResolvedValue(rows as never);
  }

  it("shows when a tracked job was taken down", async () => {
    const url = "https://boards.greenhouse.io/groww/jobs/123";
    const closedAt = new Date("2026-12-12T08:30:00.000Z");
    pageIs([row("a1", url)]);
    vi.mocked(db.posting.findMany).mockResolvedValue([
      { url, active: false, closedAt, lastSeenAt: new Date("2026-12-05T00:00:00.000Z") },
    ] as never);

    const { applications } = await readApplications(USER);

    expect(applications[0]?.postingClosedAt).toBe(closedAt.toISOString());
  });

  it("sends the other names of the job's city, for the search box", async () => {
    pageIs([
      row("a1", null, { location: "München, Deutschland" }),
      row("a2", null, { location: "Austin, TX" }),
      row("a3", null),
    ]);

    const { applications } = await readApplications(USER);

    expect(applications.map((app) => app.cityNames)).toEqual([
      { names: ["Munich", "Muenchen"] },
      undefined,
      undefined,
    ]);
    // Nothing is sent at all for a job with nothing to add.
    expect(JSON.stringify(applications[1])).not.toContain("cityNames");
  });

  it.each<[WorkSetup[] | undefined, string | null, boolean]>([
    [["hybrid"], "Berlin", true],
    [["remote", "on_site"], "Berlin", true],
    [["hybrid"], "Berlin (Hybrid)", false],
    [["hybrid"], "Remote - Germany", false],
    [["hybrid"], null, false],
    // It makes no difference to someone who wants both, or neither.
    [["hybrid", "on_site"], "Berlin", false],
    [["remote"], "Berlin", false],
    [undefined, "Berlin", false],
  ])("for someone who wants %j, says of %j that its setup isn't stated: %s", async (...given) => {
    const [setups, location, unstated] = given;
    pageIs([row("a1", null, { location })]);

    const eligibility = { ...unknownEligibilityContext(), setups };
    const { applications } = await readApplications(USER, { eligibility });

    expect(applications[0]?.setupUnstated).toBe(unstated);
  });

  it("sends the other places a job is open in, without anything that isn't one", async () => {
    const berlin = { url: "https://boards.greenhouse.io/acme/jobs/2", place: "Berlin" };
    pageIs([
      row("a1", null, { otherPlaces: [berlin, { url: "javascript:alert(1)", place: "Rome" }] }),
      row("a2", null),
    ]);

    const { applications } = await readApplications(USER);

    expect(applications.map((app) => app.otherPlaces)).toEqual([[berlin], []]);
  });

  it("falls back to the last time it was seen for postings closed before this release", async () => {
    const url = "https://boards.greenhouse.io/groww/jobs/456";
    const lastSeenAt = new Date("2026-11-20T06:00:00.000Z");
    pageIs([row("a1", url)]);
    vi.mocked(db.posting.findMany).mockResolvedValue([
      { url, active: false, closedAt: null, lastSeenAt },
    ] as never);

    const { applications } = await readApplications(USER);

    expect(applications[0]?.postingClosedAt).toBe(lastSeenAt.toISOString());
  });

  it("never shows a job as taken down while its posting is still listed", async () => {
    const url = "https://boards.greenhouse.io/groww/jobs/789";
    pageIs([row("a1", url)]);
    vi.mocked(db.posting.findMany).mockResolvedValue([
      {
        url,
        active: true,
        closedAt: new Date("2026-12-01T00:00:00.000Z"),
        lastSeenAt: new Date("2026-12-20T00:00:00.000Z"),
        postedAt: null,
        firstSeenAt: new Date("2026-12-01T00:00:00.000Z"),
        trustLevel: null,
        trustReasons: null,
      },
    ] as never);

    const { applications } = await readApplications(USER);

    expect(applications[0]?.postingClosedAt).toBeNull();
  });

  it("a hand-added job outside the corpus never shows as taken down", async () => {
    pageIs([row("a1", "https://jobs.example.com/1", { manual: true, appliedAt: APPLIED })]);
    vi.mocked(db.posting.findMany).mockResolvedValue([]);

    const { applications } = await readApplications(USER);

    expect(applications[0]).toMatchObject({
      postingClosedAt: null,
      appliedAt: APPLIED.toISOString(),
    });
  });

  it("returns the applied and follow-up dates, or null when there are none", async () => {
    pageIs([row("a1", null, { appliedAt: APPLIED, lastFollowUpAt: FOLLOWED_UP }), row("a2", null)]);

    const { applications } = await readApplications(USER);

    expect(applications[0]).toMatchObject({
      appliedAt: APPLIED.toISOString(),
      lastFollowUpAt: FOLLOWED_UP.toISOString(),
    });
    expect(applications[1]).toMatchObject({ appliedAt: null, lastFollowUpAt: null });
  });

  it("looks up postings once per page, not once per row", async () => {
    pageIs([
      row("a1", "https://boards.greenhouse.io/groww/jobs/1"),
      row("a2", "https://boards.greenhouse.io/groww/jobs/2"),
      row("a3", null),
      row("a4", ""),
      row("a5", "https://boards.greenhouse.io/groww/jobs/1"),
    ]);

    await readApplications(USER);

    expect(db.posting.findMany).toHaveBeenCalledTimes(1);
    expect(db.posting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          url: {
            in: [
              "https://boards.greenhouse.io/groww/jobs/1",
              "https://boards.greenhouse.io/groww/jobs/2",
            ],
          },
        },
      }),
    );
  });

  it("skips the posting lookup when no job on the page has a link", async () => {
    pageIs([row("a1", null), row("a2", "")]);

    const { applications } = await readApplications(USER);

    expect(db.posting.findMany).not.toHaveBeenCalled();
    expect(applications.map((a) => a.postingClosedAt)).toEqual([null, null]);
  });

  // P5-D8: the row's Tailor button and download icon. The last PDF downloads whenever a key is
  // stored, whatever the status (P5-FW-I1), and the page reads each résumé's status and key,
  // never its draft.
  it("returns each job's tailored-résumé status and whether its PDF downloads", async () => {
    pageIs([
      row("a1", null, { tailoredResume: { status: "ready", pdfKey: "cv/u/a.pdf" } }),
      row("a2", null),
      row("a3", null, { tailoredResume: { status: "draft", pdfKey: "cv/u/a.pdf" } }),
      row("a4", null, { tailoredResume: { status: "drafting", pdfKey: null } }),
      row("a5", null, { tailoredResume: { status: "failed", pdfKey: "cv/u/a.pdf" } }),
      row("a6", null, { tailoredResume: { status: "ready", pdfKey: null } }),
    ]);

    const { applications } = await readApplications(USER);

    expect(
      applications.map(({ tailorStatus, tailoredPdf }) => ({ tailorStatus, tailoredPdf })),
    ).toEqual([
      { tailorStatus: "ready", tailoredPdf: true },
      { tailorStatus: null, tailoredPdf: false },
      { tailorStatus: "draft", tailoredPdf: true },
      { tailorStatus: "drafting", tailoredPdf: false },
      { tailorStatus: "failed", tailoredPdf: true },
      { tailorStatus: "ready", tailoredPdf: false },
    ]);
    expect(db.application.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: { tailoredResume: { select: { status: true, pdfKey: true } } },
      }),
    );
  });

  describe("listing trust", () => {
    const url = "https://boards.greenhouse.io/groww/jobs/321";
    const P = new Date("2026-08-01T00:00:00.000Z");
    const F = new Date("2026-10-15T00:00:00.000Z");
    const L = new Date("2026-12-20T00:00:00.000Z");

    /** A posting row as `readApplications` reads it, with its trust columns. */
    function postingRow(extra: Record<string, unknown>) {
      return {
        url,
        active: true,
        closedAt: null,
        lastSeenAt: L,
        postedAt: P,
        firstSeenAt: F,
        trustLevel: "low",
        trustReasons: ["Listed for 5 months", "Posted again 3 times"],
        ...extra,
      };
    }

    it("returns the listing's trust with a tracked job whose posting is open", async () => {
      vi.mocked(db.application.findMany).mockResolvedValue([
        {
          id: "a1",
          userId: USER,
          url,
          status: "Applied",
          manual: false,
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
          appliedAt: null,
          lastFollowUpAt: null,
        },
      ] as never);
      vi.mocked(db.posting.findMany).mockResolvedValue([postingRow({})] as never);

      const { applications } = await readApplications(USER);

      expect(applications[0]).toMatchObject({
        trustLevel: "low",
        trustReasons: ["Listed for 5 months", "Posted again 3 times"],
        postingPostedAt: P.toISOString(),
        postingFirstSeenAt: F.toISOString(),
      });
      expect(db.posting.findMany).toHaveBeenCalledTimes(1);
      expect(vi.mocked(db.posting.findMany).mock.calls[0]?.[0]).toMatchObject({
        select: expect.objectContaining({
          postedAt: true,
          firstSeenAt: true,
          trustLevel: true,
          trustReasons: true,
        }),
      });
    });

    it("shows no trust for a taken-down posting or a job outside the corpus", async () => {
      const expectedNone = {
        trustLevel: null,
        trustReasons: [],
        postingPostedAt: null,
        postingFirstSeenAt: null,
      };

      vi.mocked(db.application.findMany).mockResolvedValue([
        {
          id: "a1",
          userId: USER,
          url,
          status: "Applied",
          manual: false,
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
          appliedAt: null,
          lastFollowUpAt: null,
        },
      ] as never);
      vi.mocked(db.posting.findMany).mockResolvedValue([
        postingRow({ active: false, closedAt: L }),
      ] as never);
      expect((await readApplications(USER)).applications[0]).toMatchObject(expectedNone);

      vi.mocked(db.posting.findMany).mockResolvedValue([]);
      expect((await readApplications(USER)).applications[0]).toMatchObject(expectedNone);
    });

    it("drops trust values it doesn't recognise", async () => {
      vi.mocked(db.application.findMany).mockResolvedValue([
        {
          id: "a1",
          userId: USER,
          url,
          status: "Applied",
          manual: false,
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
          appliedAt: null,
          lastFollowUpAt: null,
        },
      ] as never);

      vi.mocked(db.posting.findMany).mockResolvedValue([
        postingRow({ trustLevel: "unknown", trustReasons: [1, "Posted again once", null] }),
      ] as never);
      const withBadLevel = (await readApplications(USER)).applications[0];
      expect(withBadLevel).toMatchObject({ trustLevel: null, trustReasons: ["Posted again once"] });

      vi.mocked(db.posting.findMany).mockResolvedValue([
        postingRow({ trustLevel: "high", trustReasons: {} }),
      ] as never);
      const withObjectReasons = (await readApplications(USER)).applications[0];
      expect(withObjectReasons).toMatchObject({ trustLevel: "high", trustReasons: [] });
    });
  });

  describe("eligibility", () => {
    const QUOTE = "We are unable to sponsor work visas";
    const FACTS: EligibilityFacts = {
      sponsorship: { value: "no", quote: QUOTE },
      workAuthorization: { value: [], quote: null },
      minYears: { value: null, quote: null },
      clearance: { value: false, quote: null },
      remoteScope: { value: "anywhere", quote: null },
      languages: { value: [], quote: null },
    };
    const STRIPE: SponsorHistory = {
      employerName: "STRIPE, INC.",
      fiscalYear: 2025,
      initialApprovals: 140,
      continuingApprovals: 300,
    };
    const NEEDS = { rights: { countries: [], known: true }, languages: [], home: ["US"] };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("returns eligibility with each job and looks up USCIS once per page", async () => {
      pageIs([
        row("a1", null, { company: "Stripe", eligibility: FACTS }),
        row("a2", null, { company: "Acme" }),
      ]);
      vi.mocked(sponsorHistoryFor).mockResolvedValue(new Map([["Stripe", STRIPE]]));

      const { applications } = await readApplications(USER, { eligibility: NEEDS });

      expect(sponsorHistoryFor).toHaveBeenCalledTimes(1);
      expect(sponsorHistoryFor).toHaveBeenCalledWith(["Stripe", "Acme"], "US");
      expect(applications[0]?.eligibility).toEqual(toEligibilityView(FACTS, NEEDS, null, STRIPE));
      expect(applications[1]?.eligibility).toEqual(toEligibilityView(null, NEEDS, null, null));
      expect(applications[0]?.eligibility).toMatchObject({
        status: "blocked",
        sponsorHistory: sponsorHistoryLine(STRIPE),
      });
      expect(applications[1]?.eligibility).toBeNull();
    });

    it("doesn't look up USCIS for users who don't need sponsorship", async () => {
      pageIs([row("a1", null, { company: "Stripe", eligibility: FACTS })]);

      const noNeed = await readApplications(USER, {
        eligibility: { rights: { countries: ["IN"], known: true }, languages: [], home: ["IN"] },
      });
      const unknown = await readApplications(USER, {
        eligibility: unknownEligibilityContext(),
      });
      const unspecified = await readApplications(USER);

      expect(sponsorHistoryFor).not.toHaveBeenCalled();
      // The same stored facts are judged for each user's own need.
      expect(noNeed.applications[0]?.eligibility).toMatchObject({ status: "ok" });
      expect(unknown.applications[0]?.eligibility).toMatchObject({ status: "check" });
      expect(unspecified.applications[0]?.eligibility).toMatchObject({ status: "check" });
    });

    it("looks up USCIS only for the jobs the candidate needs a sponsor for", async () => {
      const onsite = { ...FACTS, remoteScope: { value: "not_remote", quote: null } };
      pageIs([
        row("a1", null, { company: "Stripe", eligibility: onsite, location: "Austin, TX" }),
        row("a2", null, { company: "Infosys", eligibility: onsite, location: "Bengaluru" }),
      ]);
      vi.mocked(sponsorHistoryFor).mockResolvedValue(new Map([["Stripe", STRIPE]]));
      const indian = { rights: { countries: ["IN"], known: true }, languages: [], home: ["IN"] };

      const { applications } = await readApplications(USER, { eligibility: indian });

      expect(sponsorHistoryFor).toHaveBeenCalledTimes(1);
      expect(sponsorHistoryFor).toHaveBeenCalledWith(["Stripe"], "US");
      expect(applications[0]?.eligibility).toMatchObject({
        status: "blocked",
        sponsorHistory: sponsorHistoryLine(STRIPE),
      });
      expect(applications[1]?.eligibility).toMatchObject({ status: "ok", sponsorHistory: null });
    });

    it("looks up sponsor data once per job country", async () => {
      // An H-1B holder at home in the US: no right to work anywhere of their own.
      const onsite = { ...FACTS, remoteScope: { value: "not_remote", quote: null } };
      pageIs([
        row("a1", null, { company: "Stripe", eligibility: onsite, location: "Austin, TX" }),
        row("a2", null, { company: "Acme", eligibility: onsite, location: "London" }),
        row("a3", null, { company: "Globex", eligibility: onsite }),
      ]);
      const history = (
        country: string,
        source: string,
        employerName: string,
        fiscalYear: number,
      ): SponsorHistory => ({
        country,
        source,
        employerName,
        fiscalYear,
        initialApprovals: 12,
        continuingApprovals: 30,
      });
      const lists = new Map([
        [
          "US",
          new Map([
            ["Stripe", { ...STRIPE, country: "US", source: "uscis-h1b" }],
            ["Globex", history("US", "uscis-h1b", "GLOBEX CORP", 2024)],
            ["Acme", history("US", "uscis-h1b", "ACME INC", 2023)],
          ]),
        ],
        [
          "GB",
          new Map([
            ["Acme", history("GB", "uk-register", "Acme Ltd", 2026)],
            ["Stripe", history("GB", "uk-register", "Stripe Payments UK Ltd", 2026)],
          ]),
        ],
      ]);
      // Each country answers with its whole list, so a job only gets its own country's line
      // when the answers are kept apart by country.
      vi.mocked(sponsorHistoryFor).mockImplementation(
        async (_companies, country) => lists.get(country) ?? new Map(),
      );

      const { applications } = await readApplications(USER, { eligibility: NEEDS });

      expect(sponsorHistoryFor).toHaveBeenCalledTimes(2);
      expect(sponsorHistoryFor).toHaveBeenCalledWith(["Stripe", "Globex"], "US");
      expect(sponsorHistoryFor).toHaveBeenCalledWith(["Acme"], "GB");
      const line = (country: string, company: string) =>
        sponsorHistoryLine(lists.get(country)?.get(company) as SponsorHistory);
      expect(applications.map((a) => a.eligibility?.sponsorHistory)).toEqual([
        line("US", "Stripe"),
        line("GB", "Acme"),
        line("US", "Globex"),
      ]);
      expect(applications[1]?.eligibility?.sponsorHistory).toBe(
        "On the United Kingdom register of licensed visa sponsors (2026)",
      );
      // The US job that won't sponsor blocks with the quote, and shows the H-1B line.
      expect(applications[0]?.eligibility).toMatchObject({
        status: "blocked",
        reasons: [{ level: "blocked", text: "Can't sponsor visas", quote: QUOTE }],
        sponsorHistory:
          "This company got 140 new H-1B approvals in FY2025 (USCIS, whole company — not this role)",
      });
    });

    it("reads a US territory's jobs from the US list", async () => {
      // An H-1B holder at home in the US. Puerto Rico has its own country code, but H-1B
      // approvals cover it, and they are stored under US.
      const onsite = { ...FACTS, remoteScope: { value: "not_remote", quote: null } };
      pageIs([
        row("a1", null, { company: "Stripe", eligibility: onsite, location: "Austin, TX" }),
        row("a2", null, {
          company: "Acme",
          eligibility: onsite,
          location: "San Juan, Puerto Rico",
        }),
      ]);
      const ACME: SponsorHistory = {
        country: "US",
        source: "uscis-h1b",
        employerName: "ACME INC",
        fiscalYear: 2024,
        initialApprovals: 3,
        continuingApprovals: 9,
      };
      const us = new Map([
        ["Stripe", { ...STRIPE, country: "US", source: "uscis-h1b" }],
        ["Acme", ACME],
      ]);
      vi.mocked(sponsorHistoryFor).mockImplementation(async (_companies, country) =>
        country === "US" ? us : new Map(),
      );

      const { applications } = await readApplications(USER, { eligibility: NEEDS });

      expect(sponsorHistoryFor).toHaveBeenCalledTimes(1);
      expect(sponsorHistoryFor).toHaveBeenCalledWith(["Stripe", "Acme"], "US");
      expect(applications.map((a) => a.eligibility?.sponsorHistory)).toEqual([
        sponsorHistoryLine(STRIPE),
        "This company got 3 new H-1B approvals in FY2024 (USCIS, whole company — not this role)",
      ]);
    });

    it("reads the US list for a job whose country can't be placed, as before", async () => {
      // An H-1B holder whose profile names no country, so where they live is unknown.
      const h1bNoHome = { rights: { countries: [], known: true }, languages: [], home: [] };
      pageIs([
        row("a1", null, { company: "Stripe", eligibility: FACTS }),
        row("a2", null, { company: "Acme", eligibility: FACTS, location: "Multiple Locations" }),
      ]);
      const ACME: SponsorHistory = { ...STRIPE, employerName: "ACME INC", initialApprovals: 0 };
      const us = new Map([
        ["Stripe", STRIPE],
        ["Acme", ACME],
      ]);
      vi.mocked(sponsorHistoryFor).mockImplementation(async (_companies, country) =>
        country === "US" ? us : new Map(),
      );

      const { applications } = await readApplications(USER, { eligibility: h1bNoHome });

      expect(sponsorHistoryFor).toHaveBeenCalledTimes(1);
      expect(sponsorHistoryFor).toHaveBeenCalledWith(["Stripe", "Acme"], "US");
      expect(applications.map((a) => a.eligibility)).toEqual([
        expect.objectContaining({ status: "blocked", sponsorHistory: sponsorHistoryLine(STRIPE) }),
        expect.objectContaining({
          status: "blocked",
          sponsorHistory:
            "This company got no new H-1B approvals in FY2025 (USCIS, whole company — not this role)",
        }),
      ]);
    });

    it("still lists jobs when the USCIS lookup fails", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      pageIs([
        row("a1", null, { company: "Stripe", eligibility: FACTS }),
        row("a2", null, { company: "Acme", eligibility: FACTS }),
      ]);
      vi.mocked(sponsorHistoryFor).mockRejectedValue(new TypeError("db down"));

      const { applications } = await readApplications(USER, { eligibility: NEEDS });

      expect(applications).toHaveLength(2);
      expect(applications.map((a) => a.eligibility?.sponsorHistory)).toEqual([null, null]);
      expect(applications.map((a) => a.eligibility?.status)).toEqual(["blocked", "blocked"]);
      expect(log).toHaveBeenCalledTimes(1);
      // The id and the error's name: no country, which would say where the user needs a sponsor.
      expect(log.mock.calls[0]?.join(" ")).toBe(
        `[tracker] sponsor lookup failed for user ${USER}: TypeError`,
      );
    });
  });
});
