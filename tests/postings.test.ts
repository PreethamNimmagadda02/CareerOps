import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/db.js", () => ({
  db: {
    posting: { updateMany: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
  },
}));

import { Prisma } from "@prisma/client";

import { db } from "../src/lib/db.js";
import {
  CLOSE_AFTER_MISSED_SCANS,
  backfillGroupKeys,
  closeUnconfirmedPostings,
  deactivatePostingsNotSeenSince,
  getActivePostings,
  refreshPostingTrust,
  upsertPostings,
} from "../src/lib/postings.js";
import {
  OPEN_ENDED_JD_PATTERN,
  OPEN_ENDED_TITLE_PATTERN,
  OPEN_ENDED_JD_WORLD_PATTERN,
  OPEN_ENDED_TITLE_WORLD_PATTERN,
  REPOST_MIN_GAP_DAYS,
  REPOST_RUN_GAP_DAYS,
  SQL_FOLD_FROM,
  SQL_FOLD_TO,
  groupKeyFor,
} from "../src/lib/trust.js";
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

describe("closeUnconfirmedPostings", () => {
  const DAY_BEFORE_SCAN = new Date("2026-12-21T06:00:00Z");
  const TWO_DAYS_BEFORE_SCAN = new Date("2026-12-20T06:00:00Z");
  const unseen = (url: string, lastSeenAt = new Date("2026-12-21T00:00:00Z")) => ({
    url,
    company: "Acme",
    source: "https://board.test/acme",
    lastSeenAt,
  });
  const nobodyAnswers = async () => ({ open: [], unanswered: [] });

  /** The store has `open` active postings, and the scan that just ran listed `listed` of them. */
  function corpus(open: number, listed: number, notSeen: ReturnType<typeof unseen>[] = []): void {
    vi.mocked(db.posting.count).mockImplementation((async (query: {
      where: { lastSeenAt?: unknown };
    }) => (query.where.lastSeenAt ? listed : open)) as never);
    vi.mocked(db.posting.findMany).mockResolvedValue(notSeen as never);
    vi.mocked(db.posting.updateMany).mockImplementation((async (query: {
      where: { url: { in: string[] } };
    }) => ({ count: query.where.url.in.length })) as never);
  }

  /** The links each kind of update was given. */
  function updated(): { closed: string[]; kept: string[] } {
    const calls = vi.mocked(db.posting.updateMany).mock.calls.map(([query]) => query);
    const urls = (active: boolean) =>
      calls
        .filter((q) => (q.data.active === false) === active)
        .flatMap((q) => (q.where?.url as { in: string[] }).in);
    return { closed: urls(true), kept: urls(false) };
  }

  it("closes the open postings no scan has listed for 24 hours, stamping closedAt", async () => {
    corpus(100, 90, [unseen("a"), unseen("b")]);

    expect(await closeUnconfirmedPostings(SCAN_START, nobodyAnswers)).toEqual({
      closed: 2,
      stillOpen: 0,
    });

    expect(vi.mocked(db.posting.findMany).mock.calls[0]?.[0]?.where).toEqual({
      active: true,
      lastSeenAt: { lt: DAY_BEFORE_SCAN },
    });
    expect(vi.mocked(db.posting.updateMany).mock.calls).toEqual([
      [
        {
          where: { url: { in: ["a", "b"] }, active: true, lastSeenAt: { lt: DAY_BEFORE_SCAN } },
          data: { active: false, closedAt: expect.any(Date) },
        },
      ],
    ]);
  });

  it("keeps a posting its board says is open, and counts that as seen by this scan", async () => {
    corpus(100, 90, [unseen("open"), unseen("gone")]);

    const result = await closeUnconfirmedPostings(SCAN_START, async () => ({
      open: ["open"],
      unanswered: [],
    }));

    expect(result).toEqual({ closed: 1, stillOpen: 1 });
    expect(updated()).toEqual({ closed: ["gone"], kept: ["open"] });
    const kept = vi.mocked(db.posting.updateMany).mock.calls.find(([q]) => q.data.active !== false);
    expect(kept?.[0].data).toEqual({ lastSeenAt: SCAN_START, missedScans: 0 });
  });

  it("waits for a board that didn't answer, until the posting is 48 hours unlisted", async () => {
    corpus(100, 90, [
      unseen("older", new Date(TWO_DAYS_BEFORE_SCAN.getTime() - 1)),
      unseen("just 48 hours", TWO_DAYS_BEFORE_SCAN),
      unseen("newer"),
    ]);

    const result = await closeUnconfirmedPostings(SCAN_START, async (postings) => ({
      open: [],
      unanswered: postings.map((p) => p.url),
    }));

    expect(result).toEqual({ closed: 1, stillOpen: 0 });
    expect(updated()).toEqual({ closed: ["older"], kept: [] });
  });

  it("asks about the postings unlisted longest first", async () => {
    corpus(100, 90, [unseen("a")]);
    const ask = vi.fn(nobodyAnswers);

    await closeUnconfirmedPostings(SCAN_START, ask);

    expect(vi.mocked(db.posting.findMany).mock.calls[0]?.[0]?.orderBy).toEqual({
      lastSeenAt: "asc",
    });
    expect(ask).toHaveBeenCalledWith([expect.objectContaining(unseen("a"))]);
  });

  it("names at most 1,000 postings in one statement", async () => {
    const urls = Array.from({ length: 2_500 }, (_, i) => `job-${i}`);
    corpus(
      10_000,
      7_500,
      urls.map((url) => unseen(url)),
    );

    expect(await closeUnconfirmedPostings(SCAN_START, nobodyAnswers)).toMatchObject({
      closed: 2_500,
    });

    const sizes = vi
      .mocked(db.posting.updateMany)
      .mock.calls.map(([q]) => (q.where?.url as { in: string[] }).in.length);
    expect(sizes).toEqual([1_000, 1_000, 500]);
    expect(updated().closed).toEqual(urls);
  });

  it("takes what the scan listed to be the open postings stamped with its start or later", async () => {
    corpus(100, 90);

    await closeUnconfirmedPostings(SCAN_START, nobodyAnswers);

    const wheres = vi.mocked(db.posting.count).mock.calls.map(([query]) => query?.where);
    expect(wheres).toContainEqual({ active: true });
    expect(wheres).toContainEqual({ active: true, lastSeenAt: { gte: SCAN_START } });
  });

  it("asks and closes nothing when the scan listed less than half of the open postings", async () => {
    corpus(100, 49, [unseen("a")]);
    const ask = vi.fn(nobodyAnswers);

    expect(await closeUnconfirmedPostings(SCAN_START, ask)).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    expect(db.posting.updateMany).not.toHaveBeenCalled();
  });

  it("still closes when the scan listed exactly half of the open postings", async () => {
    corpus(100, 50, [unseen("a")]);

    expect(await closeUnconfirmedPostings(SCAN_START, nobodyAnswers)).toMatchObject({ closed: 1 });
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

  it("keeps a known publish date when a later scan has none or a later one", async () => {
    // Review Focus 2. LEAST ignores a null, and a board can't re-stamp a later date.
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);

    await upsertPostings([JOB], new Date()); // no postedAt

    const [strings, rows] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [
      string[],
      Prisma.Sql,
    ];
    expect(strings.join("?")).toContain(
      '"postedAt" = LEAST(EXCLUDED."postedAt", "Posting"."postedAt")',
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

describe("the trust pass", () => {
  const NOW = new Date("2026-12-22T12:00:00Z");
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
  const A = "00000000-0000-4000-8000-00000000000a";
  const B = "00000000-0000-4000-8000-00000000000b";
  const P1 = "00000000-0000-4000-8000-000000000001";
  const P2 = "00000000-0000-4000-8000-000000000002";
  const STALE_CO = "Most of this company's listings are over 3 months old";

  const sqlOf = (call: unknown[]) => (call[0] as unknown as string[]).join("?");
  const p1 = (id: string) => ({
    id,
    company: "Stripe",
    listedSince: ago(150),
    reposts: 3,
    openEnded: false,
    trustLevel: null,
    trustReasons: null,
  });
  const p2 = {
    id: P2,
    company: "Stripe",
    listedSince: ago(3),
    reposts: 0,
    openEnded: false,
    trustLevel: "high",
    trustReasons: [],
  };

  /** Routes $queryRaw results by SQL text, so the order of the calls doesn't matter. */
  function mockQueries(results: {
    backfill?: unknown[];
    company?: unknown[];
    pass?: unknown[];
    levels?: unknown[];
  }) {
    vi.mocked(db.$queryRaw).mockImplementation((async (...args: unknown[]) => {
      const sql = sqlOf(args);
      if (sql.includes("\"groupKey\" = ''")) return results.backfill ?? [];
      if (sql.includes("GROUP BY company")) return results.company ?? [];
      if (sql.includes("PARTITION BY")) return results.pass ?? [];
      if (sql.includes('GROUP BY "trustLevel"')) return results.levels ?? [];
      throw new Error(`unexpected query: ${sql}`);
    }) as never);
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);
  }

  it("fills group keys for postings saved before this release, skipping titles that normalise to nothing", async () => {
    mockQueries({
      backfill: [
        {
          id: A,
          company: "Stripe",
          title: "Legal Entity Controller (R-1001)",
          location: "Bangalore",
        },
        { id: B, company: "Acme", title: "R-12345", location: "" },
      ],
    });

    expect(await backfillGroupKeys()).toBe(1);

    const [, values] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [string[], Prisma.Sql];
    expect(values.values).toEqual([A, "Stripe|legal entity controller|bangalore"]);
  });

  it("assesses every active posting and writes only the changed ones", async () => {
    mockQueries({
      company: [{ company: "Stripe", active: 4, old: 3 }],
      pass: [p1(P1), p2],
      levels: [
        { level: "high", count: 1 },
        { level: "low", count: 1 },
      ],
    });

    expect(await refreshPostingTrust(NOW)).toEqual({
      assessed: 2,
      changed: 1,
      backfilled: 0,
      levels: { high: 1, medium: 0, low: 1 },
    });

    const pass = vi
      .mocked(db.$queryRaw)
      .mock.calls.find((call) => sqlOf(call).includes("PARTITION BY"))!;
    expect(pass.slice(1)).toEqual(
      expect.arrayContaining([
        REPOST_MIN_GAP_DAYS,
        REPOST_RUN_GAP_DAYS,
        OPEN_ENDED_TITLE_PATTERN,
        OPEN_ENDED_JD_PATTERN,
      ]),
    );
    expect(sqlOf(pass)).toContain("translate(p.title, ");
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, values] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [
      string[],
      Prisma.Sql,
    ];
    expect(strings.join("?")).toContain('"trustReasons" = v.reasons::jsonb');
    expect(values.values).toEqual([
      P1,
      "low",
      JSON.stringify(["Listed for 5 months", "Posted again 3 times", STALE_CO]),
    ]);
  });

  it("dates every posting by the earlier of its publish and first-seen dates", async () => {
    mockQueries({ company: [{ company: "Stripe", active: 4, old: 3 }], pass: [p2] });

    await refreshPostingTrust(NOW);

    const calls = vi.mocked(db.$queryRaw).mock.calls.map(sqlOf);
    const company = calls.find((sql) => sql.includes("GROUP BY company"))!;
    const pass = calls.find((sql) => sql.includes("PARTITION BY"))!;
    for (const sql of [company, pass]) {
      expect(sql).toContain('LEAST("postedAt", "firstSeenAt")');
      expect(sql).not.toContain('COALESCE("postedAt", "firstSeenAt")');
    }
  });

  it("writes changes 500 rows at a time", async () => {
    mockQueries({
      company: [{ company: "Stripe", active: 4, old: 3 }],
      pass: Array.from({ length: 501 }, (_, i) =>
        p1(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`),
      ),
    });

    expect(await refreshPostingTrust(NOW)).toMatchObject({ assessed: 501, changed: 501 });
    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it("writes nothing when nothing changed", async () => {
    mockQueries({ company: [{ company: "Stripe", active: 4, old: 3 }], pass: [p2] });

    expect(await refreshPostingTrust(NOW)).toMatchObject({ assessed: 1, changed: 0 });
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it("reports how many postings were newly grouped and how many active ones sit at each level", async () => {
    mockQueries({
      backfill: [
        { id: A, company: "Stripe", title: "Legal Entity Controller", location: "Bangalore" },
        { id: B, company: "Acme", title: "R-12345", location: "" },
      ],
      levels: [
        { level: "high", count: 5 },
        { level: "medium", count: 2 },
        { level: null, count: 1 },
      ],
    });

    expect(await refreshPostingTrust(NOW)).toEqual({
      assessed: 0,
      changed: 0,
      backfilled: 1,
      levels: { high: 5, medium: 2, low: 0 },
    });
    const levels = vi
      .mocked(db.$queryRaw)
      .mock.calls.map(sqlOf)
      .find((sql) => sql.includes('GROUP BY "trustLevel"'))!;
    expect(levels).toContain("WHERE active");
    expect(levels).toContain("::int");
  });
});

describe("getActivePostings", () => {
  it("lists every active posting by default", async () => {
    vi.mocked(db.posting.findMany).mockResolvedValue([]);

    await getActivePostings();

    expect(vi.mocked(db.posting.findMany).mock.calls[0][0]?.where).toEqual({ active: true });
  });

  it("always lists them in one order, so two scans keep the same one of two links", async () => {
    vi.mocked(db.posting.findMany).mockResolvedValue([]);

    await getActivePostings();

    expect(vi.mocked(db.posting.findMany).mock.calls[0][0]?.orderBy).toEqual([
      { firstSeenAt: "asc" },
      { url: "asc" },
    ]);
  });

  it("leaves out low-trust postings but keeps ones not rated yet", async () => {
    vi.mocked(db.posting.findMany).mockResolvedValue([]);

    await getActivePostings({ excludeLowTrust: true });

    expect(vi.mocked(db.posting.findMany).mock.calls[0][0]?.where).toEqual({
      active: true,
      OR: [{ trustLevel: null }, { trustLevel: { not: "low" } }],
    });
  });

  it("lists every active posting when low-trust ones are explicitly kept", async () => {
    vi.mocked(db.posting.findMany).mockResolvedValue([]);

    await getActivePostings({ excludeLowTrust: false });

    expect(vi.mocked(db.posting.findMany).mock.calls[0][0]?.where).toEqual({ active: true });
  });

  it("returns the fields the matchers read, and nothing else", async () => {
    vi.mocked(db.posting.findMany).mockResolvedValue([
      { ...JOB, trustLevel: "high", jd: "a long description" },
    ] as never);

    expect(await getActivePostings({ excludeLowTrust: true })).toEqual([JOB]);
    expect(vi.mocked(db.posting.findMany).mock.calls[0][0]?.select).toEqual({
      company: true,
      title: true,
      url: true,
      location: true,
      source: true,
    });
  });
});

describe("the open-ended wording in other languages reaches the trust query", () => {
  it("folds accents in SQL, then matches the title and description wording", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([] as never);
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);

    await refreshPostingTrust(new Date("2026-12-22T12:00:00Z"));

    const pass = vi
      .mocked(db.$queryRaw)
      .mock.calls.find((call) =>
        (call[0] as unknown as string[]).join("?").includes("PARTITION BY"),
      )!;
    expect(pass.slice(1)).toEqual(
      expect.arrayContaining([
        OPEN_ENDED_TITLE_WORLD_PATTERN,
        OPEN_ENDED_JD_WORLD_PATTERN,
        "\u00a0" + SQL_FOLD_FROM,
        " " + SQL_FOLD_TO,
      ]),
    );
  });
});
