import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runCli } from "./helpers/run-cli.js";

// Characterisation tests: they pin what `scan` writes, logs and exits with
// today, so that moving its body into a library function can be shown not to
// change any of it. Never update these snapshots with `vitest -u`: a
// difference means the CLI's behaviour changed.
//
// Nothing here reaches Postgres, a browser or the network.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  createMany: vi.fn(),
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  postingFindMany: vi.fn(),
  resolveOwnerUserId: vi.fn(),
  getProfile: vi.fn(),
  validateMatchingReadiness: vi.fn(),
  getActivePostings: vi.fn(),
  postingCorpusStatus: vi.fn(),
  validateJobUrls: vi.fn(),
  removeMisfits: vi.fn(),
  ruledOutUrls: vi.fn(),
}));

vi.mock("../src/lib/db.js", () => ({
  closeDb: m.closeDb,
  db: {
    application: { createMany: m.createMany, findMany: m.findMany, deleteMany: m.deleteMany },
    posting: { findMany: m.postingFindMany },
  },
}));
vi.mock("../src/lib/owner.js", () => ({ resolveOwnerUserId: m.resolveOwnerUserId }));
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
vi.mock("../src/lib/fit-store.js", () => ({ refitJobs: async () => 0 }));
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

const load = () => import("../src/cli/scan.ts");

const TRACKED_URL = "https://jobs.test/acme/backend-engineer";
const UNTRACKED_URL = "https://jobs.test/globex/platform-engineer";
const GONE_URL = "https://jobs.test/acme/retired-role";

function posting(company: string, title: string, url: string, location = "Remote, US") {
  return { company, title, url, location, source: "greenhouse" };
}

// One posting fails each matcher, one repeats a URL, and two get through: the
// first is already tracked, the second isn't.
const CORPUS = [
  posting("Acme", "Sales Lead", "https://jobs.test/acme/sales-lead"),
  posting("Acme", "Backend Engineer", "https://jobs.test/acme/colony", "Mars"),
  posting("Acme", "Backend Engineer", TRACKED_URL),
  posting("Acme", "Backend Engineer", `${TRACKED_URL}?utm_source=feed`), // the same URL, normalised
  posting("Acme", "Software Engineer Intern", "https://jobs.test/acme/intern"),
  posting("Globex", "Platform Engineer", UNTRACKED_URL),
];

// Rows the prune may delete: one whose posting has gone, one whose posting is
// still active, and one with no link to compare.
const PRUNE_CANDIDATES = [
  { id: "stale-row", url: GONE_URL },
  { id: "live-row", url: TRACKED_URL },
  { id: "no-link-row", url: null },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
  m.resolveOwnerUserId.mockResolvedValue("u1");
  m.removeMisfits.mockResolvedValue({ status: "ok", removed: 0, ruledOut: 0 });
  m.ruledOutUrls.mockResolvedValue(new Set());
  m.getProfile.mockResolvedValue({ matching: { titles: ["Engineer"], locations: ["Remote"] } });
  m.validateMatchingReadiness.mockReturnValue({ ok: true, missing: [] });
  m.postingCorpusStatus.mockResolvedValue({
    active: 6,
    lastSeenAt: new Date("2026-12-22T11:30:00Z"),
  });
  m.getActivePostings.mockResolvedValue(CORPUS);
  // Two reads: the shortlisted URLs already tracked (--fallback), and the prune candidates.
  m.findMany.mockImplementation(async ({ select }: { select: Record<string, boolean> }) =>
    select.id ? PRUNE_CANDIDATES : [{ url: TRACKED_URL }],
  );
  m.postingFindMany.mockResolvedValue([{ url: TRACKED_URL }]);
  m.createMany.mockResolvedValue({ count: 1 }); // only the job not tracked yet is sent
  m.deleteMany.mockResolvedValue({ count: 1 });
  m.validateJobUrls.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

it("matches, adds and prunes with --compact", async () => {
  const run = await runCli(load, ["--compact", "--concurrency", "12"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(m.createMany.mock.calls).toMatchSnapshot();
  expect(m.deleteMany.mock.calls).toMatchSnapshot();
  expect(run.lines).toMatchSnapshot();
  // The reads the prune decides from.
  expect(m.findMany.mock.calls).toMatchSnapshot();
  expect(m.postingFindMany.mock.calls).toMatchSnapshot();
  expect(m.validateJobUrls).not.toHaveBeenCalled();
});

it("only prunes untouched rows: no notes, no pasted description, not added by hand", async () => {
  await runCli(load, ["--compact"], m.closeDb);
  expect(m.deleteMany.mock.calls[0][0].where).toMatchObject({
    userId: "u1",
    status: { notIn: ["Applied", "Responded", "Interview", "Offer", "Rejected"] },
    manual: false,
    notes: null,
    jdText: null,
    appliedAt: null,
    events: { none: {} },
    id: { in: ["stale-row"] },
  });
});

it("exits 1 and writes nothing when matching preferences are missing", async () => {
  m.validateMatchingReadiness.mockReturnValue({
    ok: false,
    missing: ["Add at least one job title"],
  });
  const run = await runCli(load, ["--compact"], m.closeDb);
  expect(run.exitCode).toBe(1);
  expect(m.createMany).not.toHaveBeenCalled();
  expect(m.deleteMany).not.toHaveBeenCalled();
  expect(m.getActivePostings).not.toHaveBeenCalled();
  expect(run.lines).toMatchSnapshot();
});

it("browser-checks only untracked shortlisted jobs with --fallback", async () => {
  m.validateJobUrls.mockResolvedValue([]); // the untracked job is gone
  m.createMany.mockResolvedValue({ count: 0 });
  const run = await runCli(
    load,
    ["--compact", "--fallback", "--browser-concurrency", "5"],
    m.closeDb,
  );
  // Every job the user tracks, with the other places each one lists.
  expect(m.findMany).toHaveBeenCalledWith({
    where: { userId: "u1" },
    select: { url: true, otherPlaces: true },
  });
  expect(m.validateJobUrls).toHaveBeenCalledWith(
    [expect.objectContaining({ url: UNTRACKED_URL })],
    5,
  );
  // One job is tracked already and the other's page is closed, so there is nothing to add.
  expect(m.createMany).not.toHaveBeenCalled();
  expect(run.lines).toMatchSnapshot();
});

it("warns when the corpus is empty", async () => {
  m.postingCorpusStatus.mockResolvedValue({ active: 0, lastSeenAt: null });
  m.getActivePostings.mockResolvedValue([]);
  m.postingFindMany.mockResolvedValue([]); // no posting is active
  m.deleteMany.mockResolvedValue({ count: 2 });
  const run = await runCli(load, ["--compact"], m.closeDb);
  expect(m.createMany).not.toHaveBeenCalled();
  // As it is today: with nothing active, every untouched row that has a link is pruned.
  expect(m.deleteMany.mock.calls[0][0].where.id).toEqual({ in: ["stale-row", "live-row"] });
  expect(run.lines).toMatchSnapshot();
});
