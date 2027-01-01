import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "../../src/lib/db.js";
import { parseEligibility } from "../../src/lib/eligibility.js";
import type { JobFacts } from "../../src/lib/job-facts.js";
import {
  countPostingsNeedingFacts,
  dropCachedJDs,
  getPostingFacts,
  getPostingsNeedingFacts,
  markPostingFactsTried,
  setPostingFacts,
  setPostingJD,
} from "../../src/lib/postings.js";

/**
 * Job facts beside their posting, against real Postgres: the queue's order puts NULLs first, a
 * JSON column that is empty is not the JSON value null, and a late answer is told from a current
 * one by comparing the description in the database.
 */

const RUN = randomUUID();
const urls: string[] = [];

const JD = "We need 5+ years of Go. You will run our PostgreSQL fleet. Remote within India.";
const FACTS: JobFacts = {
  kind: "Backend engineering",
  field: "software",
  level: "senior",
  required: ["Go", "PostgreSQL"],
  preferred: [],
  model: "m1",
};
const ELIGIBILITY = parseEligibility(
  `## ELIGIBILITY
SPONSORSHIP: UNKNOWN — none
WORK_AUTHORIZATION: NONE — none
MIN_YEARS: 5 — "5+ years of Go"
CLEARANCE: NO — none
REMOTE_SCOPE: India — "Remote within India"
LANGUAGES: NONE — none`,
  JD,
);

interface Seed {
  firstSeenAt?: Date;
  jd?: string | null;
  facts?: JobFacts;
  factsAt?: Date | null;
  active?: boolean;
}

async function posting(name: string, seed: Seed = {}): Promise<string> {
  const url = `https://jobs.test/${RUN}/${name}`;
  await db.posting.create({
    data: {
      url,
      company: "e2e-facts",
      title: "Backend Engineer",
      location: "Bengaluru",
      ...seed,
      facts: seed.facts as object | undefined,
    },
  });
  urls.push(url);
  return url;
}

const day = (n: number) => new Date(Date.UTC(2026, 10, n));
/** This file's postings in the order the queue gives them; the database may hold others. */
const queued = async (triedBefore?: Date) =>
  (await getPostingsNeedingFacts(100_000, triedBefore))
    .map((p) => p.url)
    .filter((url) => urls.includes(url));
const stored = (url: string) =>
  db.posting.findUniqueOrThrow({
    where: { url },
    select: { jd: true, facts: true, factsAt: true, eligibility: true },
  });

beforeAll(async () => {
  await db.$connect();
  expect(ELIGIBILITY?.minYears.value).toBe(5);
});

afterAll(async () => {
  await db.posting.deleteMany({ where: { url: { in: urls } } });
  await db.$disconnect();
});

describe("getPostingsNeedingFacts (live)", () => {
  it("queues open postings with a description and no facts, never-tried first", async () => {
    const tried = await posting("tried", { jd: JD, factsAt: day(20), firstSeenAt: day(1) });
    const never = await posting("never", { jd: JD, firstSeenAt: day(5) });
    const neverOlder = await posting("never-older", { jd: JD, firstSeenAt: day(2) });
    await posting("no-description");
    await posting("has-facts", { jd: JD, facts: FACTS, factsAt: day(3) });
    await posting("closed", { jd: JD, active: false });

    expect(await queued()).toEqual([neverOlder, never, tried]);
  });

  it("hands over what the prompt needs", async () => {
    const url = await posting("whole", { jd: JD });
    const mine = (await getPostingsNeedingFacts(100_000)).find((p) => p.url === url);
    expect(mine).toEqual({
      url,
      company: "e2e-facts",
      title: "Backend Engineer",
      location: "Bengaluru",
      jd: JD,
    });
  });

  it("leaves out the ones tried since the given time, and keeps the ones never tried", async () => {
    const never = await posting("due-never", { jd: JD });
    const longAgo = await posting("due-long-ago", { jd: JD, factsAt: day(10) });
    const since = await posting("due-since", { jd: JD, factsAt: day(14) });
    const due = await queued(day(14));
    expect(due.filter((url) => [never, longAgo, since].includes(url))).toEqual([never, longAgo]);
  });

  it("gives no more than the limit", async () => {
    await posting("limit-a", { jd: JD });
    await posting("limit-b", { jd: JD });
    expect(await getPostingsNeedingFacts(1)).toHaveLength(1);
    expect(await getPostingsNeedingFacts(0)).toEqual([]);
  });
});

describe("countPostingsNeedingFacts (live)", () => {
  it("counts the open postings that have a description and no facts", async () => {
    const before = await countPostingsNeedingFacts();
    await posting("count-me", { jd: JD });
    await posting("count-tried", { jd: JD, factsAt: day(20) });
    await posting("count-no-description");
    await posting("count-has-facts", { jd: JD, facts: FACTS, factsAt: day(3) });
    await posting("count-closed", { jd: JD, active: false });

    expect(await countPostingsNeedingFacts()).toBe(before + 2);
  });
});

describe("setPostingFacts (live)", () => {
  it("stores facts and eligibility, and says so", async () => {
    const url = await posting("store", { jd: JD });
    expect(await setPostingFacts(url, JD, FACTS, ELIGIBILITY)).toBe(true);

    expect((await stored(url)).factsAt).toBeInstanceOf(Date);
    expect((await getPostingFacts([url])).get(url)).toEqual({ facts: FACTS, minYears: 5 });
    expect(await queued()).not.toContain(url);
  });

  it("does not store facts read from a text since replaced", async () => {
    const url = await posting("late", { jd: "the old text" });
    await setPostingJD(url, "the new text");

    expect(await setPostingFacts(url, "the old text", FACTS, ELIGIBILITY)).toBe(false);
    const row = await stored(url);
    expect(row.facts).toBeNull();
    expect(row.eligibility).toBeNull();
  });

  it("keeps stored eligibility when a reading has none", async () => {
    const url = await posting("no-eligibility", { jd: JD });
    await setPostingFacts(url, JD, FACTS, ELIGIBILITY);
    await setPostingFacts(url, JD, { ...FACTS, level: "lead" }, null);

    expect((await getPostingFacts([url])).get(url)).toEqual({
      facts: { ...FACTS, level: "lead" },
      minYears: 5,
    });
  });

  it("says no for a link no posting has", async () => {
    expect(await setPostingFacts(`https://jobs.test/${RUN}/nobody`, JD, FACTS, null)).toBe(false);
  });
});

describe("markPostingFactsTried (live)", () => {
  it("sends a posting whose facts couldn't be read to the back of the queue", async () => {
    const first = await posting("queue-first", { jd: JD, firstSeenAt: day(3) });
    const second = await posting("queue-second", { jd: JD, firstSeenAt: day(4) });
    const before = (await queued()).filter((url) => url === first || url === second);
    expect(before).toEqual([first, second]);

    await markPostingFactsTried(first);

    const after = (await queued()).filter((url) => url === first || url === second);
    expect(after).toEqual([second, first]);
  });

  it("leaves a posting that has its facts as it is", async () => {
    const url = await posting("tried-with-facts", { jd: JD, facts: FACTS, factsAt: day(3) });
    await markPostingFactsTried(url);
    expect((await stored(url)).factsAt).toEqual(day(3));
  });
});

describe("a description that changes (live)", () => {
  it("clears facts and eligibility when the description changes", async () => {
    const url = await posting("changes", { jd: JD });
    await setPostingFacts(url, JD, FACTS, ELIGIBILITY);

    await setPostingJD(url, `${JD} Now with Rust.`);

    const row = await stored(url);
    expect(row.jd).toBe(`${JD} Now with Rust.`);
    expect(row.facts).toBeNull();
    expect(row.factsAt).toBeNull();
    expect(row.eligibility).toBeNull();
    expect(await queued()).toContain(url);
  });

  it("keeps them when the same text is stored again", async () => {
    const url = await posting("same", { jd: JD });
    await setPostingFacts(url, JD, FACTS, ELIGIBILITY);

    await setPostingJD(url, JD);

    expect((await getPostingFacts([url])).get(url)).toEqual({ facts: FACTS, minYears: 5 });
  });

  it("clears them when a cached page that was no description is forgotten", async () => {
    const url = await posting("forgotten", { jd: "Just a moment..." });
    await setPostingFacts(url, "Just a moment...", FACTS, ELIGIBILITY);

    await dropCachedJDs(300, (jd) => jd !== "Just a moment...");

    const row = await stored(url);
    expect(row.jd).toBeNull();
    expect(row.facts).toBeNull();
    expect(row.factsAt).toBeNull();
    expect(row.eligibility).toBeNull();
  });
});

describe("getPostingFacts (live)", () => {
  it("gives what is stored for each link that has a posting", async () => {
    const withFacts = await posting("read-with", { jd: JD });
    await setPostingFacts(withFacts, JD, FACTS, ELIGIBILITY);
    const without = await posting("read-without", { jd: JD });
    const missing = `https://jobs.test/${RUN}/read-missing`;

    const found = await getPostingFacts([withFacts, without, missing]);

    expect(found.get(withFacts)).toEqual({ facts: FACTS, minYears: 5 });
    expect(found.get(without)).toEqual({ facts: null, minYears: null });
    expect(found.has(missing)).toBe(false);
    expect(await getPostingFacts([])).toEqual(new Map());
  });

  it("reads more links than fit one statement", async () => {
    const url = await posting("read-many", { jd: JD });
    await setPostingFacts(url, JD, FACTS, null);
    const many = [...Array.from({ length: 1200 }, (_, i) => `https://jobs.test/${RUN}/x${i}`), url];
    expect((await getPostingFacts(many)).get(url)?.facts).toEqual(FACTS);
  });
});
