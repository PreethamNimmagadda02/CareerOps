import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runCli } from "./helpers/run-cli.js";

// `check:chooser --people` says what it would ask the AI and asks only with --yes. What it
// measures is tests/chooser-check.test.ts: these cover when the AI steps run at all. The twelve
// people are the real files in scripts/check-people; everything they would touch is made up.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  findUser: vi.fn(),
  countJobs: vi.fn(),
  findJobs: vi.fn(),
  findPostings: vi.fn(),
  evaluatePending: vi.fn(),
  resolveEvaluateProvider: vi.fn(),
  readFactsFor: vi.fn(),
  refitJobs: vi.fn(),
  getPostingFacts: vi.fn(),
  matchNewPostingsForUser: vi.fn(),
}));
vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/db.js", () => ({
  closeDb: m.closeDb,
  db: {
    user: { findUnique: m.findUser },
    application: { count: m.countJobs, findMany: m.findJobs },
    posting: { findMany: m.findPostings },
  },
}));
vi.mock("../src/lib/evaluate-run.js", () => ({
  evaluatePending: m.evaluatePending,
  resolveEvaluateProvider: m.resolveEvaluateProvider,
}));
vi.mock("../src/lib/facts-run.js", () => ({ readFactsFor: m.readFactsFor }));
vi.mock("../src/lib/fit-store.js", () => ({ refitJobs: m.refitJobs }));
vi.mock("../src/lib/postings.js", () => ({ getPostingFacts: m.getPostingFacts }));
vi.mock("../src/lib/user-match.js", () => ({
  matchNewPostingsForUser: m.matchNewPostingsForUser,
}));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: vi.fn(), putCV: vi.fn() }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: vi.fn(), putProfile: vi.fn() }));

const load = () => import("../scripts/check-chooser.ts");
const PEOPLE = ["--people", "scripts/check-people"];
const LIST = 200;
const urlOf = (i: number) => `https://jobs.test/${i}`;

/** A person's list as the check first reads it: `unscored` of its jobs have no score yet. */
function listOf({ unscored = 0, unreadable = 0 } = {}) {
  return Array.from({ length: LIST }, (_, i) => ({
    url: urlOf(i),
    scoreNumeric: i < unscored + unreadable ? null : 3,
    jdError: i < unreadable ? "the site asked for a sign-in" : null,
  }));
}
/** The same list as it is measured: ten strong jobs, all chosen, in a chosen set of twenty. */
const MEASURED = Array.from({ length: LIST }, (_, i) => ({
  scoreNumeric: i < 10 ? 4.5 : 3,
  fit: i < 10 ? "likely" : "possible",
  fitReason: null,
  fitOrder: i < 10 ? 1 : 0.55,
  chosen: i < 20,
}));

let list = listOf();
let savedUrl: string | undefined;

beforeEach(() => {
  vi.resetAllMocks();
  process.exitCode = undefined;
  savedUrl = process.env.DATABASE_URL;
  // Only its name is read: every call to the database is made up.
  process.env.DATABASE_URL = "postgresql://nobody:nothing@localhost:1/careerops_check_test";
  list = listOf();

  m.resolveEvaluateProvider.mockReturnValue({
    providerLabel: "nvidia / m1",
    missingKeyWarning: null,
  });
  m.findUser.mockImplementation(async ({ where }: { where: { email: string } }) => ({
    id: where.email,
  }));
  m.countJobs.mockResolvedValue(LIST);
  m.findJobs.mockImplementation(async ({ select }: { select: Record<string, boolean> }) =>
    select.jdError ? list : MEASURED,
  );
  // Every posting has its facts already, so none is left to read.
  m.getPostingFacts.mockImplementation(
    async (urls: string[]) =>
      new Map(urls.map((url) => [url, { facts: { field: "software" }, minYears: null }])),
  );
  m.findPostings.mockResolvedValue([]);
  m.evaluatePending.mockResolvedValue({ status: "ok" });
  m.refitJobs.mockResolvedValue(0);
});

afterEach(() => {
  process.env.DATABASE_URL = savedUrl;
  process.exitCode = undefined; // the command sets it, and vitest must not end with it
  vi.restoreAllMocks();
});

it("says what it would ask and asks nothing, without --yes", async () => {
  list = listOf({ unscored: 5 });

  const run = await runCli(load, PEOPLE, m.closeDb);

  expect(run.lines.join("\n")).toContain("about 60 score(s) and 0 short call(s) for job facts");
  expect(run.lines).toContain("   Nothing was asked. Add --yes to go on.");
  expect(m.evaluatePending).not.toHaveBeenCalled();
  expect(m.readFactsFor).not.toHaveBeenCalled();
  expect(m.refitJobs).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(2);
});

it("measures what is stored without --yes, and asks the AI for nothing", async () => {
  // Nothing is counted as still to score: the one job without a score couldn't be read. A scoring
  // run would still score it once its posting has a description, which nobody agreed to here.
  list = listOf({ unreadable: 1 });

  const run = await runCli(load, PEOPLE, m.closeDb);

  expect(m.evaluatePending).not.toHaveBeenCalled();
  expect(m.readFactsFor).not.toHaveBeenCalled();
  expect(m.refitJobs).toHaveBeenCalledTimes(12);
  expect(run.lines).toContain("✅ The check passed.");
  expect(process.exitCode).toBe(0);
});

it("scores every list with --yes", async () => {
  list = listOf({ unscored: 5 });

  const run = await runCli(load, [...PEOPLE, "--yes"], m.closeDb);

  expect(m.evaluatePending).toHaveBeenCalledTimes(12);
  expect(m.evaluatePending.mock.calls[0]?.[1]).toEqual({ limit: LIST, skipUnreadable: true });
  expect(m.refitJobs).toHaveBeenCalledTimes(12);
  expect(run.lines).toContain("✅ The check passed.");
  expect(process.exitCode).toBe(0);
});
