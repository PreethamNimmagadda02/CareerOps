import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `matchNewPostingsForUser` is the body of the `scan` CLI, moved into a library
// function so the background refresh can call it. The CLI's own behaviour is
// pinned by tests/scan-cli.characterisation.test.ts; these tests cover what the
// function adds: its options, and returning a result instead of exiting.
//
// Nothing here reaches Postgres, a browser or the network.

const m = vi.hoisted(() => ({
  createMany: vi.fn(),
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  postingFindMany: vi.fn(),
  getProfile: vi.fn(),
  validateMatchingReadiness: vi.fn(),
  getActivePostings: vi.fn(),
  postingCorpusStatus: vi.fn(),
  validateJobUrls: vi.fn(),
  removeMisfits: vi.fn(),
  ruledOutUrls: vi.fn(),
  refitJobs: vi.fn(),
}));

vi.mock("../src/lib/db.js", () => ({
  db: {
    application: { createMany: m.createMany, findMany: m.findMany, deleteMany: m.deleteMany },
    posting: { findMany: m.postingFindMany },
  },
}));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: m.getProfile }));
vi.mock("../src/lib/profile-validation.js", () => ({
  validateMatchingReadiness: m.validateMatchingReadiness,
}));
vi.mock("../src/lib/postings.js", () => ({
  getActivePostings: m.getActivePostings,
  postingCorpusStatus: m.postingCorpusStatus,
}));
vi.mock("../src/lib/url-validator.js", () => ({ validateJobUrls: m.validateJobUrls }));
// Working out each job's fit has its own tests (fit-store.test.ts).
vi.mock("../src/lib/fit-store.js", () => ({ refitJobs: m.refitJobs }));
// The scan's last step is its own module with its own tests (preference-fit.test.ts).
vi.mock("../src/lib/preference-fit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/preference-fit.js")>()),
  removeMisfits: m.removeMisfits,
  ruledOutUrls: m.ruledOutUrls,
}));
// Plain stand-ins, so the fixture alone decides what matches.
vi.mock("../src/lib/matching.js", () => ({
  engineeringMatch: (title: string) => ({ engineering: !title.includes("Sales"), excluded: false }),
  locationMatch: (location: string) => ({ eligible: location !== "Mars" }),
  isHighSignal: (job: { title: string }) => !job.title.includes("Intern"),
  normalizeMatchingPrefs: (prefs: unknown) => prefs,
}));

import { matchNewPostingsForUser } from "../src/lib/user-match.js";

const TRACKED_URL = "https://jobs.test/acme/backend-engineer";
const UNTRACKED_URL = "https://jobs.test/globex/platform-engineer";
const GONE_URL = "https://jobs.test/acme/retired-role";

function posting(company: string, title: string, url: string) {
  return { company, title, url, location: "Remote, US", source: "greenhouse" };
}

const CORPUS = [
  posting("Acme", "Sales Lead", "https://jobs.test/acme/sales-lead"), // not engineering
  posting("Acme", "Backend Engineer", TRACKED_URL),
  posting("Globex", "Platform Engineer", UNTRACKED_URL),
];

// Rows the prune may delete: one whose posting has gone, one whose posting is
// still active.
const PRUNE_CANDIDATES = [
  { id: "stale-row", url: GONE_URL },
  { id: "live-row", url: TRACKED_URL },
];

let lines: string[];

beforeEach(() => {
  vi.resetAllMocks();
  lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    for (const l of String(chunk).split("\n").slice(0, -1))
      lines.push(l.replace(/^\[\d\d:\d\d:\d\d\] /, "")); // drop log.step's timestamp
    return true;
  });
  m.getProfile.mockResolvedValue({ matching: { titles: ["Engineer"], locations: ["Remote"] } });
  m.validateMatchingReadiness.mockReturnValue({ ok: true, missing: [] });
  m.postingCorpusStatus.mockResolvedValue({ active: 3, lastSeenAt: new Date() });
  m.getActivePostings.mockResolvedValue(CORPUS);
  // Two reads: the shortlisted URLs already tracked (browser check), and the prune candidates.
  m.findMany.mockImplementation(async ({ select }: { select: Record<string, boolean> }) =>
    select.id ? PRUNE_CANDIDATES : [{ url: TRACKED_URL }],
  );
  m.postingFindMany.mockResolvedValue([{ url: TRACKED_URL }]);
  m.createMany.mockResolvedValue({ count: 1 });
  m.deleteMany.mockResolvedValue({ count: 1 });
  m.validateJobUrls.mockResolvedValue([]);
  m.removeMisfits.mockResolvedValue({ status: "ok", removed: 0, ruledOut: 0 });
  m.ruledOutUrls.mockResolvedValue(new Set());
  m.refitJobs.mockResolvedValue(0);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("which postings it reads", () => {
  it("asks for trusted postings only when skipLowTrust is set", async () => {
    await matchNewPostingsForUser("u1", { skipLowTrust: true });
    expect(m.getActivePostings).toHaveBeenCalledWith({ excludeLowTrust: true });
  });

  it("keeps low-trust postings for a manual scan", async () => {
    await matchNewPostingsForUser("u1");
    expect(m.getActivePostings).toHaveBeenCalledWith({ excludeLowTrust: false });
  });

  it("reads the profile of the user it was given", async () => {
    await matchNewPostingsForUser("someone-else");
    expect(m.getProfile).toHaveBeenCalledWith("someone-else");
  });
});

describe("which links are the same job", () => {
  const addedUrls = () =>
    m.createMany.mock.calls[0][0].data.map((row: { url: string }) => row.url).sort();

  it("keeps every job of an employer whose links differ only in the job's id", async () => {
    // Stripe, Databricks, MongoDB and others: one address for all their jobs.
    const links = ["1", "2", "3"].map((id) => `https://acme.test/jobs/search?gh_jid=${id}`);
    m.getActivePostings.mockResolvedValue(
      links.map((url, i) => posting("Acme", `Platform Engineer ${"ABC"[i]}`, url)),
    );
    await matchNewPostingsForUser("u1");
    expect(addedUrls()).toEqual(links);
  });

  it("counts a link that differs only in click tracking once", async () => {
    m.getActivePostings.mockResolvedValue([
      posting("Globex", "Platform Engineer", UNTRACKED_URL),
      posting("Globex", "Platform Engineer", `${UNTRACKED_URL}/?utm_source=feed&gh_src=abc`),
    ]);
    await matchNewPostingsForUser("u1");
    expect(addedUrls()).toEqual([UNTRACKED_URL]);
  });
});

describe("the day a new row is stamped with", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The `date` of the one row the default corpus adds, with the clock at noon UTC on 22 Dec 2026. */
  async function stampedDate(timezone: string | undefined): Promise<string> {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:00:00Z") });
    const profile = await m.getProfile(); // the beforeEach profile
    m.getProfile.mockResolvedValue({
      ...profile,
      ...(timezone === undefined ? {} : { location: { timezone } }),
    });
    await matchNewPostingsForUser("u1");
    return m.createMany.mock.calls[0][0].data[0].date;
  }

  it("stamps new rows with the day in the user's time zone", async () => {
    expect(await stampedDate("Pacific/Auckland")).toBe("2026-12-23");
  });

  it("stamps new rows with the day in UTC when the profile has no time zone", async () => {
    expect(await stampedDate(undefined)).toBe("2026-12-22");
  });

  it("stamps new rows with the day in UTC when the time zone is not one Intl knows", async () => {
    expect(await stampedDate("Mars/Base")).toBe("2026-12-22");
  });
});

describe("when the profile isn't ready", () => {
  const MISSING = ["Add at least one job title"];

  beforeEach(() => {
    m.validateMatchingReadiness.mockReturnValue({ ok: false, missing: MISSING });
  });

  it("returns not_ready instead of exiting", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);

    expect(await matchNewPostingsForUser("u1")).toEqual({ status: "not_ready", missing: MISSING });

    expect(exit).not.toHaveBeenCalled();
    expect(m.createMany).not.toHaveBeenCalled();
    expect(m.deleteMany).not.toHaveBeenCalled();
    expect(m.getActivePostings).not.toHaveBeenCalled();
  });

  it("still tells the user what is missing", async () => {
    await matchNewPostingsForUser("u1");
    expect(lines.join("\n")).toContain("❌ Scan blocked — job preferences are missing:");
    expect(lines).toContain("   • Add at least one job title");
  });
});

describe("jobs that no longer fit the preferences", () => {
  it("are deleted last, once the list is otherwise up to date, and counted", async () => {
    m.removeMisfits.mockResolvedValue({ status: "ok", removed: 3, ruledOut: 1 });

    const result = await matchNewPostingsForUser("u1");

    expect(result).toMatchObject({ status: "ok", misfits: 3 });
    // With the profile the scan matched with, so both use the same preferences.
    expect(m.removeMisfits).toHaveBeenCalledWith("u1", await m.getProfile.mock.results[0].value);
    const last = m.removeMisfits.mock.invocationCallOrder[0] as number;
    for (const earlier of [m.createMany, m.deleteMany]) {
      expect(earlier.mock.invocationCallOrder[0]).toBeLessThan(last);
    }
    expect(lines).toContain("🧹 Removed 3 job(s) that no longer fit your job preferences.");
  });

  it("says nothing when every job still fits", async () => {
    const result = await matchNewPostingsForUser("u1");
    expect(result).toMatchObject({ status: "ok", misfits: 0 });
    expect(lines.join("\n")).not.toContain("no longer fit");
  });

  it("are left alone by a background run that finds no active postings", async () => {
    // A failed shared scan changes nothing on the user's list.
    m.postingCorpusStatus.mockResolvedValue({ active: 0, lastSeenAt: null });
    m.getActivePostings.mockResolvedValue([]);

    const result = await matchNewPostingsForUser("u1", { skipPruneWhenEmpty: true });

    expect(result).toMatchObject({ status: "ok", misfits: 0 });
    expect(m.removeMisfits).not.toHaveBeenCalled();
  });

  it("are left alone when the preferences aren't ready for a scan", async () => {
    m.validateMatchingReadiness.mockReturnValue({ ok: false, missing: ["Job titles"] });
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ status: "not_ready" });
    expect(m.removeMisfits).not.toHaveBeenCalled();
  });
});

// A board's "Remote" is taken as work from anywhere. Once scoring has read that the description
// says otherwise, the posting keeps what it read (preference-fit.test.ts).
describe("a job whose description already ruled the user out", () => {
  it("is asked about with the shortlist, the preferences and the profile", async () => {
    await matchNewPostingsForUser("u1");
    const profile = await m.getProfile.mock.results[0].value;
    expect(m.ruledOutUrls).toHaveBeenCalledTimes(1);
    const [shortlist, prefs, asked] = m.ruledOutUrls.mock.calls[0];
    expect(shortlist.map((job: { url: string }) => job.url)).toEqual([TRACKED_URL, UNTRACKED_URL]);
    expect(prefs).toEqual(profile.matching);
    expect(asked).toBe(profile);
  });

  it("is left out of the shortlist, so it is never added again", async () => {
    m.ruledOutUrls.mockResolvedValue(new Set([UNTRACKED_URL]));
    const result = await matchNewPostingsForUser("u1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.shortlist.map((job) => job.url)).toEqual([TRACKED_URL]);
    const added = m.createMany.mock.calls.flatMap((call) =>
      (call[0].data as Array<{ url: string }>).map((row) => row.url),
    );
    expect(added).not.toContain(UNTRACKED_URL);
    expect(lines.join("\n")).toContain(
      "Left out 1 job(s) whose description rules you out: no visa sponsorship",
    );
  });

  it("says nothing when no job is left out", async () => {
    await matchNewPostingsForUser("u1");
    expect(lines.join("\n")).not.toContain("Left out");
  });
});

describe("what it reports", () => {
  it("reports how many rows it added and pruned", async () => {
    m.createMany.mockResolvedValue({ count: 2 });
    m.deleteMany.mockResolvedValue({ count: 1 });

    const result = await matchNewPostingsForUser("u1");

    expect(result).toMatchObject({ status: "ok", added: 2, pruned: 1 });
    expect(m.deleteMany.mock.calls[0][0].where.id).toEqual({ in: ["stale-row"] });
  });

  it("returns the shortlist it matched, not the whole corpus", async () => {
    const result = await matchNewPostingsForUser("u1");

    if (result.status !== "ok") throw new Error("expected an ok result");
    expect(result.shortlist.map((j) => j.url)).toEqual([TRACKED_URL, UNTRACKED_URL]);
  });

  it("reports 0 added, and adds nothing, when nothing matches", async () => {
    m.getActivePostings.mockResolvedValue([CORPUS[0]]);

    const result = await matchNewPostingsForUser("u1");

    expect(result).toMatchObject({ status: "ok", shortlist: [], added: 0 });
    expect(m.createMany).not.toHaveBeenCalled();
  });

  it("never prunes a job with a tailored résumé when its posting closes", async () => {
    await matchNewPostingsForUser("u1");
    expect(m.deleteMany.mock.calls[0][0].where).toMatchObject({ tailoredResume: { is: null } });
  });

  it("reports 0 pruned when no tracked row has gone stale", async () => {
    m.postingFindMany.mockResolvedValue(PRUNE_CANDIDATES.map((r) => ({ url: r.url })));

    expect(await matchNewPostingsForUser("u1")).toMatchObject({ status: "ok", pruned: 0 });
    expect(m.deleteMany).not.toHaveBeenCalled();
  });

  it("reports 0 pruned when there is nothing it may prune", async () => {
    m.findMany.mockResolvedValue([]);

    expect(await matchNewPostingsForUser("u1")).toMatchObject({ status: "ok", pruned: 0 });
    expect(m.postingFindMany).not.toHaveBeenCalled();
  });
});

describe("the browser check", () => {
  it("is off unless browserValidate is set", async () => {
    await matchNewPostingsForUser("u1");
    expect(m.validateJobUrls).not.toHaveBeenCalled();
  });

  it("checks only the shortlisted jobs the user doesn't track yet, at the given concurrency", async () => {
    m.validateJobUrls.mockResolvedValue([]); // the untracked job is gone
    m.createMany.mockResolvedValue({ count: 0 });

    const result = await matchNewPostingsForUser("u1", {
      browserValidate: true,
      browserConcurrency: 5,
    });

    expect(m.validateJobUrls).toHaveBeenCalledWith(
      [expect.objectContaining({ url: UNTRACKED_URL })],
      5,
    );
    if (result.status !== "ok") throw new Error("expected an ok result");
    expect(result.shortlist.map((j) => j.url)).toEqual([TRACKED_URL]);
  });

  it("checks three pages at a time unless told otherwise", async () => {
    await matchNewPostingsForUser("u1", { browserValidate: true });
    expect(m.validateJobUrls).toHaveBeenCalledWith(expect.any(Array), 3);
  });
});

describe("the fit of each job on the list", () => {
  it("is worked out again last, once the list is up to date", async () => {
    await matchNewPostingsForUser("u1");
    expect(m.refitJobs.mock.calls).toEqual([["u1"]]);
    expect(m.refitJobs.mock.invocationCallOrder[0]).toBeGreaterThan(
      m.removeMisfits.mock.invocationCallOrder[0] as number,
    );
  });

  it("does not fail the match when it throws", async () => {
    const without = await matchNewPostingsForUser("u1");
    m.refitJobs.mockRejectedValue(new Error("db down"));
    expect(await matchNewPostingsForUser("u1")).toEqual(without);
    expect(lines).toContain("⚠️  Couldn't work out which jobs fit best: db down");
  });

  it("is left alone when the preferences aren't ready for a scan", async () => {
    m.validateMatchingReadiness.mockReturnValue({ ok: false, missing: ["Job titles"] });
    await matchNewPostingsForUser("u1");
    expect(m.refitJobs).not.toHaveBeenCalled();
  });

  it("is left alone by a background run that finds no active postings", async () => {
    m.postingCorpusStatus.mockResolvedValue({ active: 0, lastSeenAt: null });
    m.getActivePostings.mockResolvedValue([]);
    await matchNewPostingsForUser("u1", { skipPruneWhenEmpty: true });
    expect(m.refitJobs).not.toHaveBeenCalled();
  });
});

describe("when no postings are active", () => {
  const NO_PRUNE_LINE = "No active postings — keeping existing matches";

  beforeEach(() => {
    m.postingCorpusStatus.mockResolvedValue({ active: 0, lastSeenAt: null });
    m.getActivePostings.mockResolvedValue([]);
    m.postingFindMany.mockResolvedValue([]); // no posting is active
    m.deleteMany.mockResolvedValue({ count: 2 });
  });

  it("prunes every untouched row that has a link, by default", async () => {
    const result = await matchNewPostingsForUser("u1");

    expect(result).toMatchObject({ status: "ok", added: 0, pruned: 2 });
    expect(m.deleteMany.mock.calls[0][0].where.id).toEqual({ in: ["stale-row", "live-row"] });
    expect(lines).not.toContain(NO_PRUNE_LINE);
  });

  it("prunes nothing, and says so, when skipPruneWhenEmpty is set", async () => {
    const result = await matchNewPostingsForUser("u1", { skipPruneWhenEmpty: true });

    expect(result).toMatchObject({ status: "ok", shortlist: [], added: 0, pruned: 0 });
    expect(m.deleteMany).not.toHaveBeenCalled();
    expect(m.findMany).not.toHaveBeenCalled();
    expect(m.postingFindMany).not.toHaveBeenCalled();
    expect(lines.filter((l) => l === NO_PRUNE_LINE)).toHaveLength(1);
  });

  it("still prunes when skipPruneWhenEmpty is set but postings are active", async () => {
    m.postingCorpusStatus.mockResolvedValue({ active: 3, lastSeenAt: new Date() });
    m.getActivePostings.mockResolvedValue(CORPUS);
    m.postingFindMany.mockResolvedValue([{ url: TRACKED_URL }]);
    m.deleteMany.mockResolvedValue({ count: 1 });

    const result = await matchNewPostingsForUser("u1", { skipPruneWhenEmpty: true });

    expect(result).toMatchObject({ status: "ok", pruned: 1 });
    expect(m.deleteMany).toHaveBeenCalledTimes(1);
    expect(lines).not.toContain(NO_PRUNE_LINE);
  });
});

describe("when only the low-trust filter empties the list", () => {
  it("still prunes: the corpus isn't empty, only this user's trusted list is", async () => {
    // Three postings are active, but every one of them is low-trust.
    m.postingCorpusStatus.mockResolvedValue({ active: 3, lastSeenAt: new Date() });
    m.getActivePostings.mockResolvedValue([]);
    m.postingFindMany.mockResolvedValue([{ url: TRACKED_URL }]);
    m.deleteMany.mockResolvedValue({ count: 1 });

    const result = await matchNewPostingsForUser("u1", {
      skipLowTrust: true,
      skipPruneWhenEmpty: true,
    });

    expect(m.getActivePostings).toHaveBeenCalledWith({ excludeLowTrust: true });
    expect(result).toMatchObject({ status: "ok", shortlist: [], added: 0, pruned: 1 });
    expect(m.deleteMany).toHaveBeenCalledTimes(1);
    expect(m.deleteMany.mock.calls[0][0].where.id).toEqual({ in: ["stale-row"] });
    expect(lines).not.toContain("No active postings — keeping existing matches");
  });
});
