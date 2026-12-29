import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "../../src/lib/db.js";
import {
  dropCachedJDs,
  dropSharedJDs,
  fillPostingJDs,
  getPostingsNeedingJD,
  getPostingSources,
  markPostingJDTried,
  setPostingJD,
} from "../../src/lib/postings.js";

/**
 * The queue of postings whose description is still to be read, against real Postgres: its order
 * puts NULLs first, which only the database decides, and the clean-up of cached pages measures
 * their length in SQL.
 */

const RUN = randomUUID();
const BOARD = "https://boards-api.greenhouse.io/v1/boards/e2e-descriptions/jobs";
const urls: string[] = [];

interface Seed {
  firstSeenAt?: Date;
  jd?: string | null;
  jdFetchedAt?: Date | null;
  active?: boolean;
  source?: string;
  company?: string;
  title?: string;
  location?: string;
}

async function posting(name: string, seed: Seed = {}): Promise<string> {
  const url = `https://jobs.test/${RUN}/${name}`;
  await db.posting.create({
    data: { url, company: "e2e-descriptions", title: "Backend Engineer", ...seed },
  });
  urls.push(url);
  return url;
}

const day = (n: number) => new Date(Date.UTC(2026, 10, n));
/** This file's postings in the order the queue gives them; the database may hold others. */
const queued = async () =>
  (await getPostingsNeedingJD(1_000_000)).map((p) => p.url).filter((url) => urls.includes(url));
const stored = (url: string) =>
  db.posting.findUniqueOrThrow({ where: { url }, select: { jd: true, jdFetchedAt: true } });

beforeAll(async () => {
  await db.$connect();
});

afterAll(async () => {
  await db.posting.deleteMany({ where: { url: { in: urls } } });
  await db.$disconnect();
});

describe("getPostingsNeedingJD (live)", () => {
  it("gives the postings never tried first, then the ones tried longest ago", async () => {
    const newer = await posting("never-newer", { firstSeenAt: day(9) });
    const older = await posting("never-older", { firstSeenAt: day(2) });
    // Tried: the oldest posting of all, which used to head every run.
    const triedLately = await posting("tried-lately", {
      firstSeenAt: day(1),
      jdFetchedAt: day(20),
    });
    const triedLongAgo = await posting("tried-long-ago", {
      firstSeenAt: day(5),
      jdFetchedAt: day(12),
    });
    await posting("has-one", { firstSeenAt: day(1), jd: "x".repeat(400), jdFetchedAt: day(3) });
    await posting("closed", { firstSeenAt: day(1), active: false });

    expect(await queued()).toEqual([older, newer, triedLongAgo, triedLately]);
  });

  it("says which board each posting came from", async () => {
    const fromBoard = await posting("from-board", { source: BOARD });
    const mine = (await getPostingsNeedingJD(1_000_000)).find((p) => p.url === fromBoard);
    expect(mine).toEqual({ url: fromBoard, source: BOARD });
  });

  it("stops at the limit", async () => {
    expect(await getPostingsNeedingJD(2)).toHaveLength(2);
  });

  it("leaves out the ones tried since the given time, and keeps the ones never tried", async () => {
    const never = await posting("due-never");
    const longAgo = await posting("due-long-ago", { jdFetchedAt: day(10) });
    const since = await posting("due-since", { jdFetchedAt: day(14) });
    const due = (await getPostingsNeedingJD(1_000_000, day(14))).map((p) => p.url);
    expect(due.filter((url) => [never, longAgo, since].includes(url))).toEqual([never, longAgo]);
  });

  it("gives every posting without one when there is no limit", async () => {
    const all = await getPostingsNeedingJD();
    expect(all).toEqual(await getPostingsNeedingJD(1_000_000));
    expect(all.length).toBeGreaterThan(2);
  });
});

describe("markPostingJDTried (live)", () => {
  it("sends a posting that couldn't be read to the back of the queue", async () => {
    const first = await posting("queue-first", { firstSeenAt: day(3) });
    const second = await posting("queue-second", { firstSeenAt: day(4) });
    const before = (await queued()).filter((url) => url === first || url === second);
    expect(before).toEqual([first, second]);

    await markPostingJDTried(first);

    expect((await stored(first)).jdFetchedAt).toBeInstanceOf(Date);
    const after = (await queued()).filter((url) => url === first || url === second);
    expect(after).toEqual([second, first]);
  });

  it("leaves a posting that has its description as it is", async () => {
    const read = await posting("already-read", { jd: "x".repeat(400), jdFetchedAt: day(3) });
    await markPostingJDTried(read);
    expect(await stored(read)).toEqual({ jd: "x".repeat(400), jdFetchedAt: day(3) });
  });

  it("does nothing for a link no posting has", async () => {
    await expect(markPostingJDTried(`https://jobs.test/${RUN}/nobody`)).resolves.toBeUndefined();
  });
});

describe("getPostingSources (live)", () => {
  it("maps each link to the board it was found on, and leaves out unknown links", async () => {
    const fromBoard = await posting("source-board", { source: BOARD });
    const byHand = await posting("source-none");
    const unknown = `https://jobs.test/${RUN}/unknown`;
    const sources = await getPostingSources([fromBoard, byHand, unknown]);
    expect([...sources.entries()].sort()).toEqual(
      [
        [fromBoard, BOARD],
        [byHand, ""],
      ].sort(),
    );
    expect(await getPostingSources([])).toEqual(new Map());
  });
});

describe("fillPostingJDs (live)", () => {
  it("stores many at once, only where there is none", async () => {
    // More than one statement's worth.
    const names = Array.from({ length: 205 }, (_, i) => `fill-${i}`);
    const empty = await Promise.all(names.map((name) => posting(name)));
    const tried = await posting("fill-tried", { jdFetchedAt: day(3) });
    const read = await posting("fill-read", { jd: "x".repeat(400), jdFetchedAt: day(3) });
    const untouched = await posting("fill-untouched");
    const text = (url: string) => `It's "the" text of ${url} — 100% ünïcode; $1`;

    const saved = await fillPostingJDs(
      new Map(
        [...empty, tried, read, `https://jobs.test/${RUN}/nobody`].map((url) => [url, text(url)]),
      ),
    );

    expect(saved).toBe(206);
    for (const url of [empty[0]!, empty[204]!, tried]) {
      const row = await stored(url);
      expect(row.jd).toBe(text(url));
      expect(Math.abs(Date.now() - row.jdFetchedAt!.getTime())).toBeLessThan(60_000);
    }
    expect(await stored(read)).toEqual({ jd: "x".repeat(400), jdFetchedAt: day(3) });
    expect((await stored(untouched)).jd).toBeNull();
  });

  it("does nothing when there is nothing to store", async () => {
    expect(await fillPostingJDs(new Map())).toBe(0);
  });
});

describe("dropCachedJDs (live)", () => {
  const JUNK = "Performing security verification. ".repeat(8); // 272 characters
  const SHORT_REAL = "A short description that is real. ".repeat(8);
  const LONG = "y".repeat(3200);

  it("forgets the short cached pages the check refuses, and only those", async () => {
    const junk = await posting("drop-junk", { jd: JUNK, jdFetchedAt: day(3), firstSeenAt: day(6) });
    const real = await posting("drop-real", { jd: SHORT_REAL, jdFetchedAt: day(3) });
    // As long as the limit: never looked at, whatever it says.
    const long = await posting("drop-long", { jd: LONG, jdFetchedAt: day(3) });
    const closed = await posting("drop-closed", { jd: JUNK, jdFetchedAt: day(3), active: false });
    const none = await posting("drop-none", { firstSeenAt: day(7) });

    const seen: string[] = [];
    const dropped = await dropCachedJDs(3200, (jd) => {
      seen.push(jd);
      return !jd.startsWith("Performing security verification");
    });

    // Other files' postings may be in the database: count this file's.
    expect(dropped).toBeGreaterThanOrEqual(1);
    expect(await stored(junk)).toEqual({ jd: null, jdFetchedAt: null });
    expect(await stored(real)).toEqual({ jd: SHORT_REAL, jdFetchedAt: day(3) });
    expect(await stored(long)).toEqual({ jd: LONG, jdFetchedAt: day(3) });
    expect(await stored(closed)).toEqual({ jd: JUNK, jdFetchedAt: day(3) });
    expect(seen).toContain(JUNK);
    expect(seen).toContain(SHORT_REAL);
    expect(seen).not.toContain(LONG);
    // Read again with the postings never tried, in the order they were found.
    const order = (await queued()).filter((url) => url === junk || url === none);
    expect(order).toEqual([junk, none]);
  });

  it("forgets nothing when every page reads as a description", async () => {
    const kept = await posting("drop-kept", { jd: SHORT_REAL, jdFetchedAt: day(3) });
    expect(await dropCachedJDs(3200, () => true)).toBe(0);
    expect((await stored(kept)).jd).toBe(SHORT_REAL);
  });

  it("lets a dropped posting be read and stored again", async () => {
    const again = await posting("drop-again", { jd: JUNK, jdFetchedAt: day(3) });
    await dropCachedJDs(3200, (jd) => jd !== JUNK);
    await setPostingJD(again, SHORT_REAL);
    const row = await stored(again);
    expect(row.jd).toBe(SHORT_REAL);
    expect(row.jdFetchedAt).toBeInstanceOf(Date);
  });
});

describe("dropSharedJDs (live)", () => {
  const PAGE = `Our careers page ${RUN}. `.repeat(8);
  const ONE_JOB = `Build our API ${RUN}. `.repeat(8);

  it("forgets the text three jobs of one employer share, and nothing else", async () => {
    const cached = { jd: PAGE, jdFetchedAt: day(3) };
    const shared = [
      await posting("shared-1", { ...cached, title: "Backend Engineer" }),
      await posting("shared-2", { ...cached, title: "Product Designer" }),
      await posting("shared-3", { ...cached, title: "Accountant" }),
    ];
    const elsewhere = await posting("shared-other", { ...cached, company: "e2e-other" });
    // One job in three cities.
    const cities: string[] = [];
    for (const city of ["Berlin", "Paris", "Madrid"]) {
      const seed = { jd: ONE_JOB, jdFetchedAt: day(3), location: city };
      cities.push(await posting(`city-${city}`, seed));
    }

    // Other files' postings may be in the database: count this file's.
    expect(await dropSharedJDs()).toBeGreaterThanOrEqual(3);

    for (const url of shared) {
      const { jd, jdFetchedAt } = await stored(url);
      expect(jd).toBeNull();
      // Tried just now, so the postings never read come first.
      expect(jdFetchedAt!.getTime()).toBeGreaterThan(day(3).getTime());
    }
    expect((await stored(elsewhere)).jd).toBe(PAGE);
    for (const url of cities) expect((await stored(url)).jd).toBe(ONE_JOB);
  });
});
