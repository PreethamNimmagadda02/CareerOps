import { randomUUID } from "node:crypto";

import { AppStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "../../src/lib/db.js";
import { matchingPrefsFor, removeMisfits, ruledOutUrls } from "../../src/lib/preference-fit.js";
import { putProfile } from "../../src/lib/profile-store.js";
import { makeProfile } from "./setup/fixtures.js";

/**
 * The delete of scanned jobs that no longer fit the job preferences, against real Postgres: the
 * filter that protects a job the user touched joins two other tables, and only the database can
 * say that the delete honours it. And the facts a deleted job leaves on its postings: a JSON
 * column written from one table to another, read back by the scan.
 */

let userId: string;
let otherUserId: string;
const postingUrls: string[] = [];

/** Lives in India, wants backend roles in Bengaluru or remote. */
const PROFILE = makeProfile({
  location: { country: "India", city: "Bengaluru", timezone: "", visa_status: "Indian citizen" },
  matching: {
    role_domains: [],
    role_nouns: [],
    include_titles: ["backend engineer"],
    exclude_titles: [],
    strong_titles: [],
    seniority_exclusions: [],
    preferred_locations: ["Bengaluru"],
    work_setups: ["remote", "hybrid", "on_site"],
  },
});

/** A scanned job the user can't take: remote, but only from the US. */
const OUT_OF_REACH = "Remote - US";

/** What a description says, as scoring stores it: nothing, unless given. */
function facts(extra: object = {}) {
  return {
    sponsorship: { value: "unknown", quote: null },
    workAuthorization: { value: [], quote: null },
    minYears: { value: null, quote: null },
    clearance: { value: false, quote: null },
    remoteScope: { value: "anywhere", quote: null },
    languages: { value: [], quote: null },
    ...extra,
  };
}

/** "Remote" on the board; the description says from the United States only. */
const US_ONLY = facts({
  remoteScope: { value: ["United States"], quote: "Remote within the United States" },
});

async function posting(location: string): Promise<string> {
  const url = `https://jobs.test/${randomUUID()}`;
  await db.posting.create({
    data: { url, company: "e2e-fit", title: "Backend Engineer", location },
  });
  postingUrls.push(url);
  return url;
}

async function card(owner: string, name: string, location: string, extra: object = {}) {
  const row = await db.application.create({
    data: {
      userId: owner,
      date: "2026-12-27",
      company: name,
      role: "Backend Engineer",
      url: `https://jobs.test/${randomUUID()}`,
      location,
      score: "4.1/5",
      scoreNumeric: 4.1,
      status: AppStatus.Evaluated,
      pdf: "❌",
      reportName: "",
      ...extra,
    },
    select: { id: true },
  });
  return row.id;
}

beforeAll(async () => {
  const user = await db.user.create({
    data: { email: `e2e-fit-${randomUUID()}@test.local`, name: "e2e-fit" },
  });
  userId = user.id;
  const other = await db.user.create({
    data: { email: `e2e-fit-other-${randomUUID()}@test.local`, name: "e2e-fit-other" },
  });
  otherUserId = other.id;
  await putProfile(userId, PROFILE);
});

afterAll(async () => {
  // Cascade deletes the users' applications, events and résumés too.
  await db.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  await db.userProfile.deleteMany({ where: { userId: { in: [userId, otherUserId] } } });
  await db.posting.deleteMany({ where: { url: { in: postingUrls } } });
  await db.$disconnect();
});

describe("removeMisfits (live)", () => {
  it("deletes the untouched jobs that no longer fit, and nothing the user touched", async () => {
    const fits = await card(userId, "Fits", "Bengaluru, India");
    const misfit = await card(userId, "Misfit", OUT_OF_REACH);
    const noted = await card(userId, "Noted", OUT_OF_REACH, { notes: "Ask Sam" });
    const added = await card(userId, "Added by hand", OUT_OF_REACH, { manual: true });
    const applied = await card(userId, "Applied", OUT_OF_REACH, { status: AppStatus.Applied });
    const pasted = await card(userId, "Pasted", OUT_OF_REACH, { jdText: "The description" });
    const logged = await card(userId, "Has history", OUT_OF_REACH);
    await db.applicationEvent.create({
      data: { userId, applicationId: logged, kind: "follow_up" },
    });
    const tailored = await card(userId, "Has a résumé", OUT_OF_REACH);
    await db.tailoredResume.create({
      data: { userId, applicationId: tailored, status: "ready" },
    });
    const someoneElses = await card(otherUserId, "Another user's", OUT_OF_REACH);

    expect(await removeMisfits(userId)).toEqual({ status: "ok", removed: 1, ruledOut: 0 });

    const left = await db.application.findMany({
      where: { userId: { in: [userId, otherUserId] } },
      select: { id: true },
    });
    expect(left.map((row) => row.id).sort()).toEqual(
      [fits, noted, added, applied, pasted, logged, tailored, someoneElses].sort(),
    );
    expect(left.map((row) => row.id)).not.toContain(misfit);

    // Nothing more to do on a second run.
    expect(await removeMisfits(userId)).toEqual({ status: "ok", removed: 0, ruledOut: 0 });
  });

  it("deletes a remote job its description rules the user out of, and remembers why", async () => {
    // One job posted twice, and another job: all "Remote" on the board, so all three fit.
    const first = await posting("Remote");
    const second = await posting("Remote, Global");
    const another = await posting("Remote");

    const usOnly = await card(userId, "US only", "Remote", {
      url: first,
      otherPlaces: [{ url: second, place: "Remote, Global" }],
      eligibility: US_ONLY,
    });
    const anywhere = await card(userId, "Anywhere", "Remote", {
      url: another,
      eligibility: facts(),
    });
    const noted = await card(userId, "US only, noted", "Remote", {
      eligibility: US_ONLY,
      notes: "Their recruiter says India is fine",
    });
    const office = await card(userId, "Bengaluru office", "Bengaluru, India", {
      eligibility: US_ONLY,
    });

    expect(await removeMisfits(userId)).toEqual({ status: "ok", removed: 1, ruledOut: 1 });

    const left = (
      await db.application.findMany({
        where: { id: { in: [usOnly, anywhere, noted, office] } },
        select: { id: true },
      })
    ).map((row) => row.id);
    expect(left.sort()).toEqual([anywhere, noted, office].sort());

    // Both postings of the deleted job keep what its description said; the other job's has none.
    const kept = await db.posting.findMany({
      where: { url: { in: [first, second, another] } },
      select: { url: true, eligibility: true },
    });
    const byUrl = new Map(kept.map((row) => [row.url, row.eligibility]));
    expect(byUrl.get(first)).toEqual(US_ONLY);
    expect(byUrl.get(second)).toEqual(US_ONLY);
    expect(byUrl.get(another)).toBeNull();

    // So the next scan leaves both out for this user, and still takes the other job.
    const shortlist = [
      { url: first, location: "Remote" },
      { url: second, location: "Remote, Global" },
      { url: another, location: "Remote" },
    ];
    const ruledOut = await ruledOutUrls(shortlist, matchingPrefsFor(PROFILE), PROFILE);
    expect([...ruledOut].sort()).toEqual([first, second].sort());

    // Someone who hasn't said where they can work is ruled out of nothing.
    const unsaid = makeProfile({ matching: PROFILE.matching });
    expect((await ruledOutUrls(shortlist, matchingPrefsFor(unsaid), unsaid)).size).toBe(0);

    expect(await removeMisfits(userId)).toEqual({ status: "ok", removed: 0, ruledOut: 0 });

    // An older scan adds the job back, unscored: the kept facts are enough to delete it again,
    // and they are still there afterwards.
    const addedBack = await card(userId, "US only, again", "Remote, Global", {
      url: second,
      score: "N/A",
      scoreNumeric: null,
    });
    expect(await removeMisfits(userId)).toEqual({ status: "ok", removed: 1, ruledOut: 1 });
    expect(await db.application.count({ where: { id: addedBack } })).toBe(0);
    const still = await db.posting.findUnique({
      where: { url: second },
      select: { eligibility: true },
    });
    expect(still?.eligibility).toEqual(US_ONLY);
  });

  it("deletes nothing for a user whose preferences name no role", async () => {
    await putProfile(otherUserId, makeProfile());
    expect(await removeMisfits(otherUserId)).toEqual({ status: "not_ready" });
    expect(await db.application.count({ where: { userId: otherUserId } })).toBe(1);
  });
});
