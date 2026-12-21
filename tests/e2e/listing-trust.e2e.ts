/**
 * Listing trust against real Postgres. The unit tests mock the database, so
 * this is what checks the raw SQL: the repost gap, and the wording pattern
 * under Postgres `~*` (line breaks and non-breaking spaces between words).
 */
import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { db } from "../../src/lib/db.js";
import { refreshPostingTrust, setPostingJD, upsertPostings } from "../../src/lib/postings.js";
import type { Job } from "../../src/types.js";

const RUN = randomUUID();
const DAY_MS = 86_400_000;
const FUTURE_OPENINGS = "Asks for applicants for future openings";

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);
const companyFor = (tag: string) => `e2e-trust-${RUN}-${tag}`;
const job = (
  company: string,
  title: string,
  location: string,
  postedAt: Date | null = null,
): Job => ({
  company,
  title,
  location,
  url: `https://e2e.example/${randomUUID()}`,
  source: "e2e",
  postedAt,
});

async function trustOf(url: string) {
  const row = await db.posting.findUniqueOrThrow({
    where: { url },
    select: { trustLevel: true, trustReasons: true },
  });
  return { level: row.trustLevel, reasons: row.trustReasons };
}

afterAll(async () => {
  await db.posting.deleteMany({ where: { company: { startsWith: `e2e-trust-${RUN}` } } });
  await db.$disconnect();
});

describe("listing trust (live Postgres)", () => {
  it("rates every active posting, counting a repost of a closed link", async () => {
    const now = new Date();
    const company = companyFor("all");

    // A was saved before this release: no group key yet, and its link has closed.
    const A = await db.posting.create({
      data: {
        url: `https://e2e.example/${randomUUID()}`,
        company,
        title: "Legal Entity Controller (R-1001)",
        location: "Bangalore",
        source: "e2e",
        active: false,
        postedAt: daysBefore(now, 800),
      },
    });
    const B = job(company, "Legal Entity Controller", "Bangalore ", daysBefore(now, 22));
    const C = job(company, "Backend Engineer", "Remote", daysBefore(now, 3));
    const D = job(company, "Platform Engineer", "Remote");
    const E = job(company, "Data Engineer", "Remote", daysBefore(now, 5));
    const F = job(company, "Site Reliability Engineer", "Remote", daysBefore(now, 4));
    const G = job(company, "Frontend Engineer", "Remote", daysBefore(now, 2));
    await upsertPostings([B, C, D, E, F, G], now);
    await setPostingJD(C.url, "…join our talent\npool…");
    await setPostingJD(E.url, "Evergreen Health is hiring a data engineer.");
    await setPostingJD(F.url, "This is an evergreen requisition.");
    await setPostingJD(G.url, "join our talent\u00a0pool for future roles");

    await refreshPostingTrust(now);

    const keys = await db.posting.findMany({
      where: { url: { in: [A.url, B.url] } },
      select: { groupKey: true },
    });
    expect(keys[0].groupKey).not.toBe("");
    expect(keys[0].groupKey).toBe(keys[1].groupKey);

    expect(await trustOf(B.url)).toEqual({
      level: "low",
      reasons: ["Listed for 2 years", "Posted again once"],
    });
    for (const medium of [C, F, G]) {
      expect(await trustOf(medium.url)).toEqual({ level: "medium", reasons: [FUTURE_OPENINGS] });
    }
    for (const high of [D, E]) {
      expect(await trustOf(high.url)).toEqual({ level: "high", reasons: [] });
    }
    expect((await trustOf(A.url)).level).toBeNull();

    expect((await refreshPostingTrust(now)).changed).toBe(0);
  });

  it("two openings listed 3 days apart are not a repost", async () => {
    const now = new Date();
    const company = companyFor("apart-3");
    const first = job(company, "Support Engineer", "Remote", daysBefore(now, 10));
    const second = job(company, "Support Engineer", "Remote", daysBefore(now, 7));
    await upsertPostings([first, second], now);

    await refreshPostingTrust(now);

    expect(await trustOf(first.url)).toEqual({ level: "high", reasons: [] });
    expect(await trustOf(second.url)).toEqual({ level: "high", reasons: [] });
  });

  it("a listing 20 days after the first counts as a repost", async () => {
    const now = new Date();
    const company = companyFor("apart-20");
    const first = job(company, "Support Engineer", "Remote", daysBefore(now, 30));
    const second = job(company, "Support Engineer", "Remote", daysBefore(now, 10));
    await upsertPostings([first, second], now);

    await refreshPostingTrust(now);

    for (const posting of [first, second]) {
      expect(await trustOf(posting.url)).toEqual({
        level: "medium",
        reasons: ["Posted again once"],
      });
    }
  });

  it("a listing exactly 14 days after the first counts; 13 days does not", async () => {
    const now = new Date();
    const company = companyFor("boundary");
    const at14 = [
      job(company, "Security Engineer", "Remote", daysBefore(now, 40)),
      job(company, "Security Engineer", "Remote", daysBefore(now, 26)),
    ];
    const at13 = [
      job(company, "Network Engineer", "Remote", daysBefore(now, 40)),
      job(company, "Network Engineer", "Remote", daysBefore(now, 27)),
    ];
    await upsertPostings([...at14, ...at13], now);

    await refreshPostingTrust(now);

    for (const posting of at14) {
      expect(await trustOf(posting.url)).toEqual({
        level: "medium",
        reasons: ["Posted again once"],
      });
    }
    for (const posting of at13) {
      expect(await trustOf(posting.url)).toEqual({ level: "high", reasons: [] });
    }
  });

  it("the first crawl, where every posting is first seen the same day, finds no reposts", async () => {
    const now = new Date();
    const company = companyFor("first-crawl");
    const jobs = [1, 2, 3].map(() => job(company, "Account Executive", "Remote"));
    await upsertPostings(jobs, now);

    await refreshPostingTrust(now);

    for (const posting of jobs) {
      expect(await trustOf(posting.url)).toEqual({ level: "high", reasons: [] });
    }
  });
});
