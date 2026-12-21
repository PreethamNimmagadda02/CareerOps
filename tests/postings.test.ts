import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/db.js", () => ({
  db: {
    posting: { updateMany: vi.fn() },
    $executeRaw: vi.fn(),
  },
}));

import { Prisma } from "@prisma/client";

import { db } from "../src/lib/db.js";
import {
  CLOSE_AFTER_MISSED_SCANS,
  deactivatePostingsNotSeenSince,
  upsertPostings,
} from "../src/lib/postings.js";
import { groupKeyFor } from "../src/lib/trust.js";
import type { Job } from "../src/types.js";

const SCAN_START = new Date("2026-12-22T06:00:00Z");
const JOB: Job = {
  company: "Stripe",
  title: "Backend Engineer",
  url: "https://stripe.com/jobs/1",
  location: "Remote",
  source: "greenhouse",
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("deactivatePostingsNotSeenSince", () => {
  it("closes after two missed scans", () => {
    expect(CLOSE_AFTER_MISSED_SCANS).toBe(2);
  });

  it("counts a miss instead of closing on the first missed scan", async () => {
    vi.mocked(db.posting.updateMany)
      .mockResolvedValueOnce({ count: 5 } as never) // misses counted
      .mockResolvedValueOnce({ count: 0 } as never); // none reached the limit

    const closed = await deactivatePostingsNotSeenSince(SCAN_START, ["stripe"]);

    expect(closed).toBe(0);
    expect(vi.mocked(db.posting.updateMany).mock.calls[0][0]).toEqual({
      where: { active: true, lastSeenAt: { lt: SCAN_START }, company: { in: ["stripe"] } },
      data: { missedScans: { increment: 1 } },
    });
  });

  it("closes postings that reached two misses, stamping closedAt", async () => {
    vi.mocked(db.posting.updateMany)
      .mockResolvedValueOnce({ count: 3 } as never)
      .mockResolvedValueOnce({ count: 2 } as never);

    expect(await deactivatePostingsNotSeenSince(SCAN_START, ["stripe"])).toBe(2);

    const close = vi.mocked(db.posting.updateMany).mock.calls[1][0];
    expect(close.where).toEqual({
      active: true,
      missedScans: { gte: CLOSE_AFTER_MISSED_SCANS },
      company: { in: ["stripe"] },
    });
    expect(close.data).toEqual({ active: false, closedAt: expect.any(Date) });
  });

  it("does nothing when no board scanned successfully", async () => {
    const closed = await deactivatePostingsNotSeenSince(SCAN_START, []);

    expect(closed).toBe(0);
    expect(db.posting.updateMany).not.toHaveBeenCalled();
  });

  it("leaves both queries unscoped by company when no board list is given", async () => {
    vi.mocked(db.posting.updateMany).mockResolvedValue({ count: 0 } as never);

    await deactivatePostingsNotSeenSince(SCAN_START);

    const [count, close] = vi.mocked(db.posting.updateMany).mock.calls;
    expect(count[0].where).toEqual({ active: true, lastSeenAt: { lt: SCAN_START } });
    expect(close[0].where).toEqual({
      active: true,
      missedScans: { gte: CLOSE_AFTER_MISSED_SCANS },
    });
  });
});

describe("upsertPostings", () => {
  it("re-opens a posting the board lists again", async () => {
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);

    await upsertPostings([JOB], new Date());

    const sql = (vi.mocked(db.$executeRaw).mock.calls[0][0] as unknown as string[]).join("?");
    expect(sql).toContain('"missedScans" = 0');
    expect(sql).toContain('"closedAt" = NULL');
    expect(sql).toContain("active = true");
  });

  it("stores the publish date and the repost group key", async () => {
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);
    const postedAt = new Date("2026-11-06T15:32:55.000Z");

    await upsertPostings([{ ...JOB, postedAt }], new Date());

    const [strings, rows] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [
      string[],
      Prisma.Sql,
    ];
    const sql = strings.join("?");
    expect(sql).toContain('"postedAt", "groupKey"');
    expect(sql).toContain('"groupKey" = EXCLUDED."groupKey"');
    expect(rows.values).toEqual(expect.arrayContaining([postedAt, groupKeyFor(JOB)]));
  });

  it("keeps a known publish date when a later scan has none", async () => {
    // Review Focus 2
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);

    await upsertPostings([JOB], new Date()); // no postedAt

    const [strings, rows] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [
      string[],
      Prisma.Sql,
    ];
    expect(strings.join("?")).toContain(
      '"postedAt" = COALESCE(EXCLUDED."postedAt", "Posting"."postedAt")',
    );
    expect(rows.values).toContain(null);
  });

  it("does not fail a batch over a job with no title", async () => {
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);

    await expect(upsertPostings([{ ...JOB, title: undefined as never }], new Date())).resolves.toBe(
      1,
    );

    const [, rows] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [string[], Prisma.Sql];
    expect(rows.values).toContain("");
  });
});
