import { randomUUID } from "node:crypto";

import { AppStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { putCV } from "../../src/lib/cv-store.js";
import { db } from "../../src/lib/db.js";
import { refitJobs } from "../../src/lib/fit-store.js";
import type { JobFacts } from "../../src/lib/job-facts.js";
import { CHOSEN_FLOOR } from "../../src/lib/job-fit.js";
import { putProfile } from "../../src/lib/profile-store.js";
import { makeCV, makeProfile } from "./setup/fixtures.js";

/**
 * Each job's label, reason, place and chosen mark, stored against real Postgres: the statement
 * that writes them compares a uuid, writes NULLs into a number and a text column, and is held to
 * one user's rows. Only the database can say it does all three.
 */

const RUN = randomUUID();
let userId: string;
let otherUserId: string;
const postingUrls: string[] = [];

/** Four years as an engineer, to the day: the dates don't move with the clock. */
const cvWorking = (period: string) =>
  makeCV({
    skills: [{ category: "Languages", items: ["TypeScript", "Go"] }],
    experience: [
      { company: "Acme", role: "Software Engineer", location: "Remote", period, highlights: [] },
    ],
  });
const FOUR_YEARS = cvWorking("Jan 2020 - Dec 2023");
const SIX_YEARS = cvWorking("Jan 2018 - Dec 2023");

const facts = (over: Partial<JobFacts> = {}): JobFacts => ({
  kind: "Backend engineering",
  field: "software",
  level: "mid",
  required: ["TypeScript", "Go"],
  preferred: [],
  model: "m1",
  ...over,
});
/** What scoring stores about a description that asks for `years` of experience. */
const asksFor = (years: number) => ({
  sponsorship: { value: "unknown", quote: null },
  workAuthorization: { value: [], quote: null },
  minYears: { value: years, quote: `${years}+ years` },
  clearance: { value: false, quote: null },
  remoteScope: { value: "anywhere", quote: null },
  languages: { value: [], quote: null },
});

/** The kinds of job on the list, for someone with four years, TypeScript and Go. */
const KINDS = {
  likely: { count: 6, facts: facts(), eligibility: undefined },
  possible: { count: 14, facts: facts({ required: ["Kotlin"] }), eligibility: undefined },
  manyYears: { count: 2, facts: facts({ required: ["Kotlin"] }), eligibility: asksFor(9) },
  director: { count: 3, facts: facts({ level: "director" }), eligibility: undefined },
} as const;
type Kind = keyof typeof KINDS;

const urlOf = (name: string) => `https://jobs.test/${RUN}/${name}`;
let made = 0;

async function job(owner: string, name: string, over: object = {}): Promise<void> {
  made += 1;
  await db.application.create({
    data: {
      userId: owner,
      url: urlOf(name),
      date: "2026-12-30",
      company: "e2e-fit-store",
      role: "Engineer",
      score: "N/A",
      status: AppStatus.Evaluated,
      reportName: "",
      // The order the list came in, whatever the clock's grain.
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, made)),
      ...over,
    },
  });
}

/** The user's rows by the name in their link, as stored. */
async function stored(owner = userId) {
  const rows = await db.application.findMany({
    where: { userId: owner },
    orderBy: { createdAt: "asc" },
    select: { url: true, fit: true, fitReason: true, fitOrder: true, chosen: true, status: true },
  });
  return rows.map((row) => ({ ...row, name: (row.url ?? "").split("/").at(-1) ?? "" }));
}
const named = (rows: Awaited<ReturnType<typeof stored>>, kind: Kind) =>
  rows.filter((row) => row.name.startsWith(`${kind}-`));

beforeAll(async () => {
  const user = await db.user.create({
    data: { email: `e2e-fit-store-${randomUUID()}@test.local`, name: "e2e-fit-store" },
  });
  userId = user.id;
  const other = await db.user.create({
    data: { email: `e2e-fit-store-other-${randomUUID()}@test.local`, name: "e2e-fit-store-other" },
  });
  otherUserId = other.id;
  await putProfile(userId, makeProfile());
  await putCV(userId, FOUR_YEARS);
  await putProfile(otherUserId, makeProfile());
  await putCV(otherUserId, FOUR_YEARS);

  for (const [kind, { count, facts: read, eligibility }] of Object.entries(KINDS)) {
    for (let i = 0; i < count; i += 1) {
      const name = `${kind}-${i}`;
      await db.posting.create({
        data: {
          url: urlOf(name),
          company: "e2e-fit-store",
          title: "Engineer",
          location: "Bengaluru",
          jd: "A description.",
          facts: read as object,
          factsAt: new Date(),
          eligibility,
        },
      });
      postingUrls.push(urlOf(name));
      await job(userId, name);
    }
  }
  // Another person tracks one of the same jobs: nothing done for the first may touch it.
  await job(otherUserId, "likely-0");
});

afterAll(async () => {
  // The cascade deletes the users' applications too.
  await db.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  await db.userProfile.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
  await db.userCv.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
  await db.posting.deleteMany({ where: { url: { in: postingUrls } } });
  await db.$disconnect();
});

describe("refitJobs (live)", () => {
  it("stores labels, reasons and the chosen mark", async () => {
    expect(await refitJobs(userId)).toBe(25);

    const rows = await stored();
    expect(named(rows, "likely").map((row) => [row.fit, row.fitReason, row.fitOrder])).toEqual(
      Array.from({ length: 6 }, () => ["likely", null, 1]),
    );
    for (const row of named(rows, "possible")) {
      expect(row).toMatchObject({ fit: "possible", fitReason: null, fitOrder: 0.55 });
    }
    for (const row of named(rows, "director")) {
      expect(row).toMatchObject({ fit: "unlikely", fitReason: "a director role", chosen: false });
    }
    for (const row of named(rows, "manyYears")) {
      expect(row).toMatchObject({
        fit: "unlikely",
        fitReason: "asks for 9+ years, you have about 4",
        chosen: false,
      });
    }
    // Every likely job, filled up to twenty with the next in the order.
    const picked = rows.filter((row) => row.chosen);
    expect(picked).toHaveLength(CHOSEN_FLOOR);
    expect(picked.map((row) => row.fit).sort()).toEqual([
      ...Array.from({ length: 6 }, () => "likely"),
      ...Array.from({ length: 14 }, () => "possible"),
    ]);
  });

  it("changes nothing the second time, and nothing of anyone else's", async () => {
    expect(await refitJobs(userId)).toBe(0);
    expect(await stored(otherUserId)).toMatchObject([
      { fit: null, fitReason: null, fitOrder: null, chosen: false },
    ]);
  });

  it("never chooses a closed-out job", async () => {
    await db.application.updateMany({
      where: { userId, url: urlOf("likely-0") },
      data: { status: AppStatus.Discarded },
    });
    await refitJobs(userId);

    const rows = await stored();
    const closed = rows.find((row) => row.name === "likely-0");
    // It keeps its label: only the mark goes.
    expect(closed).toMatchObject({ fit: "likely", chosen: false });
    // The next in the order takes its place: the best of the unlikely ones.
    const picked = rows.filter((row) => row.chosen);
    expect(picked).toHaveLength(CHOSEN_FLOOR);
    expect(picked.filter((row) => row.fit === "unlikely").map((row) => row.name)).toEqual([
      "director-0",
    ]);
  });

  it("always chooses a hand-added job", async () => {
    // No posting has its link. Made unchosen here, to show the refit marks it.
    await job(userId, "mine", { manual: true, chosen: false });
    await refitJobs(userId);

    const rows = await stored();
    expect(rows.find((row) => row.name === "mine")).toMatchObject({
      fit: null,
      fitReason: null,
      fitOrder: null,
      chosen: true,
    });
    // On top of the twenty.
    expect(rows.filter((row) => row.chosen)).toHaveLength(CHOSEN_FLOOR + 1);
  });

  it("keeps a job whose own page once failed, when its posting has been read since", async () => {
    const failed = { userId, url: urlOf("likely-1") };
    await db.application.updateMany({
      where: failed,
      data: { jdError: "the site asked for a sign-in" },
    });
    await refitJobs(userId);
    // The posting has facts, so its description is at hand whatever this row's page did.
    expect((await stored()).find((row) => row.name === "likely-1")).toMatchObject({
      fit: "likely",
      chosen: true,
    });
    await db.application.updateMany({ where: failed, data: { jdError: null } });
  });

  it("passes over a job nobody could read, until its description is pasted", async () => {
    // A posting nobody has read: no facts. Its row's page couldn't be read either.
    await db.posting.create({
      data: { url: urlOf("unread-0"), company: "e2e-fit-store", title: "Engineer" },
    });
    postingUrls.push(urlOf("unread-0"));
    await job(userId, "unread-0", { jdError: "the site asked for a sign-in" });
    const unread = { userId, url: urlOf("unread-0") };
    const marks = async () => {
      const rows = await stored();
      return ["unread-0", "director-0"].map((name) => rows.find((row) => row.name === name));
    };

    await refitJobs(userId);
    // Without facts it sits mid-list, ahead of the director job, and is still passed over.
    expect(await marks()).toMatchObject([
      { fit: "possible", fitOrder: 0.5, chosen: false },
      { fit: "unlikely", chosen: true },
    ]);

    await db.application.updateMany({
      where: unread,
      data: { jdText: "The description, pasted." },
    });
    await refitJobs(userId);
    expect(await marks()).toMatchObject([{ chosen: true }, { chosen: false }]);
    await db.application.deleteMany({ where: unread });
    await refitJobs(userId);
  });

  it("follows the CV", async () => {
    await putCV(userId, SIX_YEARS);
    expect(await refitJobs(userId)).toBeGreaterThan(0);

    // Six years against the nine asked for is three short, which the score lets through.
    for (const row of named(await stored(), "manyYears")) {
      expect(row).toMatchObject({ fit: "possible", fitReason: null });
    }
  });

  it("changes nothing for someone with no CV", async () => {
    await db.userCv.deleteMany({ where: { userId: otherUserId } });
    expect(await refitJobs(otherUserId)).toBe(0);
  });
});
