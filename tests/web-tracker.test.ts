import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/db.js", () => ({
  db: {
    posting: { findFirst: vi.fn() },
    application: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  },
}));
vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));

import { lookup } from "node:dns/promises";
import { Prisma } from "@prisma/client";
import { db } from "../src/lib/db.js";
import {
  addManualApplication,
  saveJobDescription,
  updateApplicationNotes,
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
  vi.mocked(db.application.findFirst).mockResolvedValue(null);
  vi.mocked(db.application.create).mockResolvedValue({ id: ROW_ID } as never);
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
