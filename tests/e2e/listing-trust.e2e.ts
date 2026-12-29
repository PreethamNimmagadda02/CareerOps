/**
 * Listing trust against real Postgres. The unit tests mock the database, so
 * this is what checks the raw SQL: the repost gap, and the wording pattern
 * under Postgres `~*` (line breaks and non-breaking spaces between words).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { afterAll, describe, expect, it } from "vitest";

import { db } from "../../src/lib/db.js";
import {
  backfillGroupKeys,
  refreshPostingTrust,
  setPostingJD,
  upsertPostings,
} from "../../src/lib/postings.js";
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

/** A posting written straight to the table, for dates and states `upsertPostings` can't set. */
const saved = (
  company: string,
  title: string,
  dates: { firstSeenAt: Date; lastSeenAt: Date; active?: boolean },
) =>
  db.posting.create({
    data: {
      url: `https://e2e.example/${randomUUID()}`,
      company,
      title,
      location: "Remote",
      source: "e2e",
      active: dates.active ?? false,
      postedAt: null,
      firstSeenAt: dates.firstSeenAt,
      lastSeenAt: dates.lastSeenAt,
    },
  });

/** A new listing at the company, so at most half its open listings are old and the company reason stays off. */
const fresh = (company: string, now: Date) =>
  job(company, "Office Manager", "Remote", daysBefore(now, 1));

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
    const H = job(company, "Join our Talent Pool", "Remote", daysBefore(now, 2));
    const I = job(company, "QA Engineer", "Remote", daysBefore(now, 2));
    await upsertPostings([B, C, D, E, F, G, H, I], now);
    await setPostingJD(C.url, "…we keep this evergreen\nrole open…");
    await setPostingJD(E.url, "Evergreen Health is hiring a data engineer.");
    await setPostingJD(F.url, "This is an evergreen requisition.");
    await setPostingJD(G.url, "This is an evergreen\u00a0position: we hire for it all year.");
    await setPostingJD(I.url, "Apply now. Get future opportunities sent straight to your email.");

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
    for (const medium of [C, F, G, H]) {
      expect(await trustOf(medium.url)).toEqual({ level: "medium", reasons: [FUTURE_OPENINGS] });
    }
    for (const high of [D, E, I]) {
      expect(await trustOf(high.url)).toEqual({ level: "high", reasons: [] });
    }
    expect((await trustOf(A.url)).level).toBeNull();

    const again = await refreshPostingTrust(now);
    expect(again.changed).toBe(0);
    // Every active posting has a level, and the counts arrive as numbers.
    const { high, medium, low } = again.levels;
    expect(high + medium + low).toBe(again.assessed);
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

  it("a link closed before this release is not a repost of an opening listed with it", async () => {
    const now = new Date();
    const company = companyFor("legacy-closed");
    // Closed before the release, so it has no employer date: it's dated by the first crawl.
    await saved(company, "Account Manager", { firstSeenAt: now, lastSeenAt: now });
    const open = job(company, "Account Manager", "Remote", daysBefore(now, 200));
    await upsertPostings([open, fresh(company, now)], now);

    await refreshPostingTrust(now);

    expect(await trustOf(open.url)).toEqual({ level: "medium", reasons: ["Listed for 6 months"] });
  });

  it("a role listed again long after its last listing closed starts afresh", async () => {
    const now = new Date();
    const company = companyFor("rehire");
    await saved(company, "Account Executive", {
      firstSeenAt: daysBefore(now, 400),
      lastSeenAt: daysBefore(now, 300),
    });
    const open = job(company, "Account Executive", "Remote", daysBefore(now, 3));
    await upsertPostings([open], now);

    await refreshPostingTrust(now);

    expect(await trustOf(open.url)).toEqual({ level: "high", reasons: [] });
  });

  it("a role listed again within 30 days of its last listing keeps its age and reposts", async () => {
    const now = new Date();
    const company = companyFor("chain");
    await saved(company, "Solutions Engineer", {
      firstSeenAt: daysBefore(now, 200),
      lastSeenAt: daysBefore(now, 100),
    });
    await saved(company, "Solutions Engineer", {
      firstSeenAt: daysBefore(now, 105),
      lastSeenAt: daysBefore(now, 40),
    });
    const open = job(company, "Solutions Engineer", "Remote", daysBefore(now, 45));
    await upsertPostings([open], now);

    await refreshPostingTrust(now);

    expect(await trustOf(open.url)).toEqual({
      level: "low",
      reasons: ["Listed for 6 months", "Posted again 2 times"],
    });
  });

  it("a board date later than our first sighting doesn't make a listing look new", async () => {
    const now = new Date();
    const company = companyFor("restamped");
    const seen = await saved(company, "Product Designer", {
      firstSeenAt: daysBefore(now, 100),
      lastSeenAt: daysBefore(now, 1),
      active: true,
    });
    const postedAt = daysBefore(now, 2);
    const restamped = { ...job(company, "Product Designer", "Remote", postedAt), url: seen.url };
    await upsertPostings([restamped, fresh(company, now)], now);

    await refreshPostingTrust(now);

    const stored = await db.posting.findUniqueOrThrow({
      where: { url: seen.url },
      select: { postedAt: true },
    });
    expect(stored.postedAt).toEqual(postedAt);
    expect(await trustOf(seen.url)).toEqual({ level: "medium", reasons: ["Listed for 3 months"] });
  });

  it("a posting saved with its setup in the group key joins the unmarked ones again", async () => {
    const company = companyFor("setup-marks");
    const marked = (location: string, active: boolean) =>
      db.posting.create({
        data: {
          url: `https://e2e.example/${randomUUID()}`,
          company,
          title: "Cook",
          location,
          source: "e2e",
          active,
          // As the version before wrote it.
          groupKey: `${company}|cook|berlin ${location.includes("Hybrid") ? "hybrid" : "on site"}`,
        },
      });
    const ids = [
      await marked("Berlin (Hybrid)", false),
      await marked("Berlin (On-site)", true),
    ].map((row) => row.id);

    const migration = "../../prisma/migrations/20261230000001_regroup_setup_marks/migration.sql";
    await db.$executeRawUnsafe(readFileSync(new URL(migration, import.meta.url), "utf8"));
    await backfillGroupKeys();

    const rows = await db.posting.findMany({ where: { id: { in: ids } } });
    expect(rows.map((row) => row.groupKey)).toEqual(Array(2).fill(`${company}|cook|berlin`));
  });

  it("a talent-pool title in another language is open-ended", async () => {
    const now = new Date();
    const company = companyFor("other-languages");
    const french = job(company, "Candidature spontanée", "Paris", daysBefore(now, 2));
    const german = job(company, "Initiativbewerbung (m/w/d)", "Berlin", daysBefore(now, 2));
    const engineer = job(company, "Développeur Backend (H/F)", "Paris", daysBefore(now, 2));
    const portuguese = job(company, "Analista de Dados", "São Paulo", daysBefore(now, 2));
    await upsertPostings([french, german, engineer, portuguese], now);
    await setPostingJD(portuguese.url, "Esta vaga é para cadastro reserva.");

    await refreshPostingTrust(now);

    for (const open of [french, german, portuguese]) {
      expect(await trustOf(open.url)).toEqual({ level: "medium", reasons: [FUTURE_OPENINGS] });
    }
    expect(await trustOf(engineer.url)).toEqual({ level: "high", reasons: [] });
  });
});
