import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `evaluatePending` is the body of the `evaluate` CLI, moved into a library
// function so the background refresh can call it. The CLI's own behaviour is
// pinned by tests/evaluate-cli.characterisation.test.ts; these tests cover
// what the function adds: its options, returning a result instead of exiting,
// and the provider helper both share.
//
// Nothing here reaches Postgres, MinIO, a browser, an AI provider or
// the network: `fetch` throws, so a missing mock can't reach a real model.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  launch: vi.fn(),
  browserClose: vi.fn(),
  getProfile: vi.fn(),
  getCV: vi.fn(),
  validateCandidateReadiness: vi.fn(),
  loadCandidateContext: vi.fn(),
  callLLM: vi.fn(),
  fetchJD: vi.fn(),
  getPostingJDs: vi.fn(),
  getPostingFacts: vi.fn(),
  getPostingSources: vi.fn(),
  setPostingJD: vi.fn(),
  fetchGreenhouseDescription: vi.fn(),
  getApplications: vi.fn(),
  saveScore: vi.fn(),
  markJdUnreadable: vi.fn(),
  rejudgeAfterEvaluate: vi.fn(),
  removeMisfits: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("playwright", () => ({ chromium: { launch: m.launch } }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: m.getProfile }));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: m.getCV }));
vi.mock("../src/lib/profile-validation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/profile-validation.js")>()),
  validateCandidateReadiness: m.validateCandidateReadiness,
}));
vi.mock("../src/lib/candidate-loader.js", () => ({
  loadCandidateContext: m.loadCandidateContext,
}));
vi.mock("../src/lib/llm.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/llm.js")>()),
  callLLM: m.callLLM,
}));
vi.mock("../src/lib/jd.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/jd.js")>()),
  fetchJD: m.fetchJD,
}));
vi.mock("../src/lib/postings.js", () => ({
  getPostingJDs: m.getPostingJDs,
  getPostingFacts: m.getPostingFacts,
  getPostingSources: m.getPostingSources,
  setPostingJD: m.setPostingJD,
}));
// What a posting's board answers when asked for its description; the page fetch is `fetchJD`.
vi.mock("../src/lib/sources/greenhouse.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/sources/greenhouse.js")>()),
  fetchGreenhouseDescription: m.fetchGreenhouseDescription,
}));
vi.mock("../src/lib/tracker.js", () => ({
  getApplications: m.getApplications,
  saveScore: m.saveScore,
  markJdUnreadable: m.markJdUnreadable,
  rejudgeAfterEvaluate: m.rejudgeAfterEvaluate,
}));
// Deleting the jobs that no longer fit the preferences has its own tests (preference-fit.test.ts).
vi.mock("../src/lib/preference-fit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/preference-fit.js")>()),
  removeMisfits: m.removeMisfits,
}));
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));

import {
  evaluatePending,
  resolveEvaluateProvider,
  SCORES_AT_ONCE,
} from "../src/lib/evaluate-run.js";
import { MAX_JD_CHARS } from "../src/lib/jd.js";
import { RULED_OUT_WHY } from "../src/lib/preference-fit.js";

const JD =
  "Backend Engineer, Payments. What you will do: own the payments API end to end and mentor " +
  "two engineers. Requirements: 5+ years of experience with Go and Postgres, and strong skills " +
  "in distributed systems. Candidates must be authorized to work in the US without " +
  "sponsorship. Benefits: health, dental and a yearly learning budget.";
const SIGN_IN_WALL =
  "Sign in to continue. Create an account or log in to see this page. Forgot your password? " +
  "Join now to view more jobs from this company and get alerts for similar roles. Sign in " +
  "with your email address, or join now to create a free account in under a minute.";
const REPORT = [
  "## ELIGIBILITY",
  'SPONSORSHIP: NO — "must be authorized to work in the US without sponsorship"',
  'MIN_YEARS: 5 — "5+ years of experience"',
  "",
  "## SCORE BREAKDOWN",
  "- Skills Match: 4/5 — Go and Postgres in real work.",
  "- Level Match: 5/5 — the scope is what the CV shows.",
  "- Role Fit: 3.5/5 — a backend role in a new field.",
  "- Location: 5/5 — where the candidate lives.",
  "WHY: Strong technical fit.",
  "",
].join("\n");

// Has what the jobs' description asks for.
const CV = {
  summary: "Backend engineer",
  skills: [{ category: "Backend", items: ["Go", "Postgres"] }],
  experience: [
    { company: "A", role: "Engineer", location: "", period: "2015 - 2023", highlights: [] },
  ],
};

const CANT_READ = "the site asked for a sign-in or a robot check";
const WALL_URL = "https://jobs.test/wall";
const NVIDIA_URL = "https://integrate.api.nvidia.com/v1";
const ZEN_URL = "https://opencode.ai/zen/v1";
const NVIDIA_DEFAULT = "nvidia/nemotron-3.5-super-vl-120b-a12b";

function row(num: string, extra: object = {}) {
  return {
    num,
    date: "2026-12-20",
    company: `Company ${num}`,
    role: "Engineer",
    score: "N/A",
    status: "Evaluated",
    reportName: "",
    url: `https://jobs.test/${num}`,
    jdText: null,
    jdError: null,
    ...extra,
  };
}

// In getApplications order (oldest first): scored with a report; JD cached;
// JD pasted; and a row whose page couldn't be read last time and is still a
// sign-in wall.
const DONE = row("done", { score: "4.0/5", reportName: "003-done-2026-12-20.md" });
const ROWS = [
  DONE,
  row("cached"),
  row("pasted", { jdText: JD }),
  row("wall", { jdError: CANT_READ }),
];

/** The AI service's answer when the model was retired: asking again can't help. */
const gone = () => Object.assign(new Error("410 The model has been retired"), { status: 410 });

let lines: string[];
const updatedIds = () => m.saveScore.mock.calls.map((c) => c[0]);

beforeEach(() => {
  vi.resetAllMocks();
  m.removeMisfits.mockResolvedValue({ status: "ok", removed: 0, ruledOut: 0 });
  vi.stubGlobal("fetch", () => {
    throw new Error("network disabled in tests");
  });
  vi.stubEnv("NVIDIA_API_KEY", "test-key");
  vi.stubEnv("OPENCODE_API_KEY", undefined);
  vi.stubEnv("CAREER_OPS_PROVIDER", undefined);
  vi.stubEnv("CAREER_OPS_MODEL", undefined);
  vi.stubEnv("MINIO_BUCKET", "test-bucket");
  lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    for (const l of String(chunk).split("\n").slice(0, -1)) lines.push(l);
    return true;
  });
  // A library function must never end the process: make any exit fail the test.
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${code}) called`);
  }) as typeof process.exit);
  m.getProfile.mockResolvedValue({
    location: { visa_status: "H-1B, needs sponsorship", country: "India" },
  });
  m.getCV.mockResolvedValue(CV);
  m.validateCandidateReadiness.mockReturnValue({ ok: true, missing: [] });
  m.loadCandidateContext.mockResolvedValue({ cv: "# CV\nGo, Postgres", profileYml: "name: Test" });
  m.getApplications.mockResolvedValue(ROWS);
  // Every page is cached except the sign-in wall's.
  m.getPostingJDs.mockImplementation(
    async (urls: string[]) => new Map(urls.filter((u) => u !== WALL_URL).map((u) => [u, JD])),
  );
  // No posting's facts have been read, so jobs are scored in the order they come.
  m.getPostingFacts.mockResolvedValue(new Map());
  m.launch.mockResolvedValue({ close: m.browserClose });
  m.browserClose.mockResolvedValue(undefined);
  m.fetchJD.mockResolvedValue(SIGN_IN_WALL);
  // No row came from a board that gives the text, unless a test says so.
  m.getPostingSources.mockResolvedValue(new Map());
  m.fetchGreenhouseDescription.mockResolvedValue(null);
  m.setPostingJD.mockResolvedValue(undefined);
  m.callLLM.mockResolvedValue(REPORT);
  m.saveScore.mockResolvedValue(true);
  m.markJdUnreadable.mockResolvedValue(undefined);
  m.rejudgeAfterEvaluate.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("what the model is told about the job", () => {
  it("names the job's stored location, and says nothing without one", async () => {
    m.getApplications.mockResolvedValue([
      row("placed", { location: "Lagos,\n Nigeria" }),
      row("unplaced", { location: null }),
    ]);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    const prompts = m.callLLM.mock.calls.map((c) => (c[0] as { prompt: string }).prompt);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("— Engineer\nLocation as listed: Lagos, Nigeria\n");
    expect(prompts[1]).not.toContain("Location as listed");
  });

  it("gives the years counted from the CV", async () => {
    m.getApplications.mockResolvedValue([row("a")]);
    await evaluatePending("u1", { limit: 1, concurrency: 1 });
    const [{ prompt }] = m.callLLM.mock.calls[0] as [{ prompt: string }];
    expect(prompt).toMatch(/counted from the dates in the CV: \d+\.\d years\./);
  });
});

describe("jobs that no longer fit the preferences", () => {
  it("are deleted before the list is read, so none of them is scored", async () => {
    m.getApplications.mockResolvedValue([row("a")]);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });

    // With the profile the run read, so it judges with the same preferences.
    expect(m.removeMisfits).toHaveBeenCalledWith("u1", await m.getProfile.mock.results[0].value);
    expect(m.removeMisfits.mock.invocationCallOrder[0]).toBeLessThan(
      m.getApplications.mock.invocationCallOrder[0] as number,
    );
  });

  it("says how many went", async () => {
    m.removeMisfits.mockResolvedValue({ status: "ok", removed: 4, ruledOut: 0 });
    m.getApplications.mockResolvedValue([row("a")]);
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    const out = write.mock.calls.map(([chunk]) => String(chunk)).join("");
    expect(out).toContain("🧹 Removed 4 job(s) that no longer fit your job preferences.");
  });

  it("are left alone by a dry run", async () => {
    m.getApplications.mockResolvedValue([row("a")]);
    await evaluatePending("u1", { limit: 5, concurrency: 1, dryRun: true });
    expect(m.removeMisfits).not.toHaveBeenCalled();
  });

  it("are left alone when the profile isn't ready to evaluate", async () => {
    m.validateCandidateReadiness.mockReturnValue({ ok: false, missing: ["Your résumé"] });
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(m.removeMisfits).not.toHaveBeenCalled();
  });
});

// Scoring reads the description, and only then is it known that a "Remote" job is limited to
// countries the user can't work in.
describe("jobs their own description rules the user out of", () => {
  it("are deleted once the run has scored, with the profile as it is by then", async () => {
    m.getApplications.mockResolvedValue([row("a")]);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });

    expect(m.removeMisfits).toHaveBeenCalledTimes(2);
    // No profile passed: it is read again, since it may have been saved during the run.
    expect(m.removeMisfits).toHaveBeenLastCalledWith("u1");
    expect(m.removeMisfits.mock.invocationCallOrder[1]).toBeGreaterThan(
      m.saveScore.mock.invocationCallOrder[0] as number,
    );
  });

  it("says how many went", async () => {
    m.removeMisfits
      .mockResolvedValueOnce({ status: "ok", removed: 0, ruledOut: 0 })
      .mockResolvedValueOnce({ status: "ok", removed: 2, ruledOut: 2 });
    m.getApplications.mockResolvedValue([row("a")]);
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    const out = write.mock.calls.map(([chunk]) => String(chunk)).join("");
    expect(out).toContain(`🧹 Removed 2 job(s) whose description rules you out: ${RULED_OUT_WHY}.`);
  });

  it("aren't looked for when the run scored nothing", async () => {
    m.callLLM.mockRejectedValue(Object.assign(new Error("the key is wrong"), { status: 401 }));
    m.getApplications.mockResolvedValue([row("a")]);
    await expect(evaluatePending("u1", { limit: 5, concurrency: 1 })).rejects.toThrow();
    expect(m.removeMisfits).toHaveBeenCalledTimes(1);
  });

  it("don't fail the run when the delete fails: the scores are already saved", async () => {
    m.removeMisfits
      .mockResolvedValueOnce({ status: "ok", removed: 0, ruledOut: 0 })
      .mockRejectedValueOnce(new Error("database is away"));
    m.getApplications.mockResolvedValue([row("a")]);
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const result = await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(result).toMatchObject({ status: "done", evaluated: 1 });
    const out = write.mock.calls.map(([chunk]) => String(chunk)).join("");
    expect(out).toContain("Could not remove the jobs that don't fit: database is away");
  });
});

describe("which rows it scores", () => {
  // createdAt ascending, as getApplications returns them; all unscored and cached.
  const AGED = [row("old"), row("mid"), row("newest")];

  it("takes the newest pending rows first when asked", async () => {
    m.getApplications.mockResolvedValue(AGED);
    await evaluatePending("u1", { limit: 2, newestFirst: true, concurrency: 1 });
    expect(updatedIds()).toEqual(["newest", "mid"]);
  });

  it("keeps oldest-first by default", async () => {
    m.getApplications.mockResolvedValue(AGED);
    await evaluatePending("u1", { limit: 2, concurrency: 1 });
    expect(updatedIds()).toEqual(["old", "mid"]);
  });

  it("doesn't reorder the rows getApplications returned", async () => {
    const rows = [...AGED];
    m.getApplications.mockResolvedValue(rows);
    await evaluatePending("u1", { limit: 5, newestFirst: true, recheck: true, concurrency: 1 });
    expect(rows.map((r) => r.num)).toEqual(["old", "mid", "newest"]);
  });

  it("skips rows whose page couldn't be read when asked", async () => {
    // `wallPasted` couldn't be read either, but the candidate has pasted its description since.
    m.getApplications.mockResolvedValue([
      ...ROWS,
      row("wallPasted", { jdError: CANT_READ, jdText: JD }),
    ]);
    const result = await evaluatePending("u1", { limit: 5, skipUnreadable: true, concurrency: 1 });
    // The cache is asked about it (the shared scan may have read it since); its page isn't opened.
    expect(m.getPostingJDs.mock.calls.flat(2)).toContain(WALL_URL);
    expect(m.fetchJD).not.toHaveBeenCalled();
    expect(m.fetchGreenhouseDescription).not.toHaveBeenCalled();
    expect(m.launch).not.toHaveBeenCalled();
    expect(updatedIds()).toContain("wallPasted");
    expect(updatedIds()).toEqual(["cached", "pasted", "wallPasted"]);
    expect(lines).toContain(
      "⏭️  Skipping 1 job(s) whose page couldn't be read — paste the description to score them.",
    );
    expect(result).toEqual({ status: "done", evaluated: 3, skipped: 0, unreadable: 0, errors: 0 });
  });

  it("doesn't let an unreadable row use up the limit", async () => {
    // The oldest pending row is a sign-in wall nobody has pasted a description for.
    // With a limit of 1 the next readable row must be the one scored, not nothing.
    m.getApplications.mockResolvedValue([
      row("wall", { jdError: CANT_READ }),
      row("cached"),
      row("pasted", { jdText: JD }),
    ]);
    const result = await evaluatePending("u1", { limit: 1, skipUnreadable: true, concurrency: 1 });
    expect(updatedIds()).toEqual(["cached"]);
    expect(m.fetchJD).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "done", evaluated: 1, skipped: 0, unreadable: 0, errors: 0 });
  });

  it("scores a row whose page couldn't be read once its description is cached", async () => {
    // The shared scan has since read it another way: from the posting's board.
    m.getPostingJDs.mockImplementation(async (urls: string[]) => new Map(urls.map((u) => [u, JD])));
    const result = await evaluatePending("u1", { limit: 5, skipUnreadable: true, concurrency: 1 });
    expect(updatedIds()).toEqual(["cached", "pasted", "wall"]);
    expect(m.fetchJD).not.toHaveBeenCalled();
    expect(m.launch).not.toHaveBeenCalled();
    expect(lines.some((l) => l.includes("whose page couldn't be read"))).toBe(false);
    expect(result).toEqual({ status: "done", evaluated: 3, skipped: 0, unreadable: 0, errors: 0 });
  });

  it("still skips such a row when what is cached for it is no description", async () => {
    m.getPostingJDs.mockImplementation(
      async (urls: string[]) => new Map(urls.map((u) => [u, u === WALL_URL ? SIGN_IN_WALL : JD])),
    );
    await evaluatePending("u1", { limit: 5, skipUnreadable: true, concurrency: 1 });
    expect(updatedIds()).toEqual(["cached", "pasted"]);
    expect(lines).toContain(
      "⏭️  Skipping 1 job(s) whose page couldn't be read — paste the description to score them.",
    );
  });

  it("asks the posting's board for a missing description before opening its page", async () => {
    const BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
    m.getPostingSources.mockResolvedValue(new Map([[WALL_URL, BOARD]]));
    m.fetchGreenhouseDescription.mockResolvedValue(JD);
    const result = await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(m.getPostingSources).toHaveBeenCalledWith([WALL_URL]);
    expect(m.fetchGreenhouseDescription.mock.calls).toEqual([[BOARD, WALL_URL]]);
    // The employer's own page, the one that shows a robot check, is never opened.
    expect(m.fetchJD).not.toHaveBeenCalled();
    expect(m.setPostingJD).toHaveBeenCalledWith(WALL_URL, JD);
    expect(updatedIds()).toEqual(["cached", "pasted", "wall"]);
    expect(m.markJdUnreadable).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "done", evaluated: 3, skipped: 0, unreadable: 0, errors: 0 });
  });

  it("opens the page when the board has no description to give", async () => {
    m.getPostingSources.mockResolvedValue(
      new Map([[WALL_URL, "https://boards-api.greenhouse.io/v1/boards/acme/jobs"]]),
    );
    m.fetchGreenhouseDescription.mockRejectedValue(new Error("404 Not Found"));
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(m.fetchJD.mock.calls.map(([, url]) => url)).toEqual([WALL_URL]);
  });

  it("scores no job from a careers page read for several of an employer's jobs", async () => {
    const PAGE = `${JD} Read more about working at Acme.`;
    const acme = (num: string, role: string, extra: object = {}) =>
      row(num, { company: "Acme", role, ...extra });
    m.getApplications.mockResolvedValue([
      acme("api", "Backend Engineer"),
      acme("web", "Frontend Engineer"),
      acme("data", "Data Engineer"),
      acme("own", "Platform Engineer"),
      // What the candidate pasted is theirs to judge.
      acme("pasted", "Security Engineer", { jdText: PAGE }),
    ]);
    m.getPostingJDs.mockImplementation(
      async (urls: string[]) => new Map(urls.map((u) => [u, u.endsWith("/own") ? JD : PAGE])),
    );
    m.fetchJD.mockResolvedValue(PAGE);
    const result = await evaluatePending("u1", { limit: 9, concurrency: 1 });

    // Each page is read once more first, in case the real text is there now.
    expect(m.fetchJD).toHaveBeenCalledTimes(3);
    expect(updatedIds().sort()).toEqual(["own", "pasted"]);
    const told = m.markJdUnreadable.mock.calls.map((call) => [call[0], call.at(-1)]).sort();
    expect(told).toEqual(
      ["api", "data", "web"].map((id) => [id, "the page is about the company, not this job"]),
    );
    expect(result).toMatchObject({ evaluated: 2, unreadable: 3 });

    // A run that takes only one of them knows the page all the same.
    vi.mocked(m.saveScore).mockClear();
    m.getApplications.mockResolvedValue([
      acme("api", "Backend Engineer"),
      acme("web", "Frontend Engineer"),
      acme("data", "Data Engineer"),
    ]);
    expect(await evaluatePending("u1", { limit: 1, concurrency: 1 })).toMatchObject({
      evaluated: 0,
      unreadable: 1,
    });
    // And one told so before waits for the candidate to paste it.
    m.fetchJD.mockClear();
    m.getApplications.mockResolvedValue([
      acme("api", "Backend Engineer", { jdError: CANT_READ }),
      acme("web", "Frontend Engineer", { jdError: CANT_READ }),
      acme("data", "Data Engineer", { jdError: CANT_READ }),
    ]);
    await evaluatePending("u1", { limit: 9, skipUnreadable: true, concurrency: 1 });
    expect(m.fetchJD).not.toHaveBeenCalled();
    expect(updatedIds()).toEqual([]);
  });

  it("still tries unreadable rows by default", async () => {
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(m.getPostingJDs.mock.calls.flat(2)).toContain(WALL_URL);
    expect(m.fetchJD).toHaveBeenCalledTimes(1);
    expect(lines.some((l) => l.includes("whose page couldn't be read"))).toBe(false);
  });

  // Unscored, with a cached page, one per tracker status (the AppStatus enum).
  const BY_STATUS = [
    "Evaluated",
    "Applied",
    "Responded",
    "Interview",
    "Offer",
    "Rejected",
    "Discarded",
    "SKIP",
  ].map((status) => row(status, { status }));

  it("skips Discarded, Rejected and SKIP rows when asked", async () => {
    m.getApplications.mockResolvedValue(BY_STATUS);
    const result = await evaluatePending("u1", { limit: 20, skipClosedOut: true, concurrency: 1 });
    expect(updatedIds()).toEqual(["Evaluated", "Applied", "Responded", "Interview", "Offer"]);
    expect(lines).toContain(
      "⏭️  Skipping 3 job(s) marked Discarded, Rejected or SKIP — they can't become new matches.",
    );
    expect(result).toEqual({ status: "done", evaluated: 5, skipped: 0, unreadable: 0, errors: 0 });
  });

  it("still scores Discarded, Rejected and SKIP rows by default, as the CLI does", async () => {
    m.getApplications.mockResolvedValue(BY_STATUS);
    await evaluatePending("u1", { limit: 20, concurrency: 1 });
    expect(updatedIds()).toEqual(BY_STATUS.map((r) => r.num));
    expect(lines.some((l) => l.includes("marked Discarded, Rejected or SKIP"))).toBe(false);
  });

  it("doesn't let a closed-out row use up the limit", async () => {
    // Newest first, the three newest rows are closed out. With a limit of 2 the two
    // newest rows that can still become matches are the ones scored.
    m.getApplications.mockResolvedValue([
      row("older"),
      row("old"),
      row("rejected", { status: "Rejected" }),
      row("skip", { status: "SKIP" }),
      row("discarded", { status: "Discarded" }),
    ]);
    const result = await evaluatePending("u1", {
      limit: 2,
      newestFirst: true,
      skipClosedOut: true,
      concurrency: 1,
    });
    expect(updatedIds()).toEqual(["old", "older"]);
    expect(result).toEqual({ status: "done", evaluated: 2, skipped: 0, unreadable: 0, errors: 0 });
  });

  it("has nothing to do when every pending row is closed out and they're skipped", async () => {
    m.getApplications.mockResolvedValue([DONE, row("gone", { status: "Discarded" })]);
    const result = await evaluatePending("u1", { limit: 5, skipClosedOut: true });
    expect(result).toEqual({ status: "nothing_to_do" });
    expect(m.callLLM).not.toHaveBeenCalled();
  });

  it("has nothing to do when every pending row is unreadable and they're skipped", async () => {
    m.getApplications.mockResolvedValue([DONE, row("wall", { jdError: CANT_READ })]);
    const result = await evaluatePending("u1", { limit: 5, skipUnreadable: true });
    expect(result).toEqual({ status: "nothing_to_do" });
    expect(lines).toContain(
      "⏭️  Skipping 1 job(s) whose page couldn't be read — paste the description to score them.",
    );
    expect(m.callLLM).not.toHaveBeenCalled();
  });
});

describe("which rows it scores first", () => {
  const about = (skills: string, years: number) =>
    `Engineer. What you will do: build and run our products. Requirements: ${years}+ years of ` +
    `experience and strong skills in ${skills}. You will work with a small team on the parts our ` +
    "customers use every day. Benefits: health, dental and a yearly learning budget.";
  const STORED: Record<string, string> = {
    java: about("Java and Angular", 8),
    some: about("Python and Angular", 5),
    python: about("Python and Docker", 2),
  };
  const PYTHON_CV = {
    summary: "",
    skills: [{ category: "Skills", items: ["Python", "Docker"] }],
    experience: [
      { company: "A", role: "Engineer", location: "", period: "2020 - 2023", highlights: [] },
    ],
  };
  const urlOf = (num: string) => `https://jobs.test/${num}`;
  /** What the shared scan read from a stored description, and the years it was quoted asking for. */
  const read = (over: object = {}, minYears: number | null = null) => ({
    facts: {
      kind: "Backend engineering",
      field: "software",
      level: "mid",
      required: ["Python", "Docker"],
      preferred: [],
      model: "m",
      ...over,
    },
    minYears,
  });
  // For PYTHON_CV: a likely job, a possible one, and one that asks for far more years.
  const FACTS: Record<string, ReturnType<typeof read>> = {
    python: read(),
    some: read({ required: ["Python", "Angular"] }),
    java: read({ required: ["Java", "Angular"] }, 8),
  };

  beforeEach(() => {
    m.getCV.mockResolvedValue(PYTHON_CV);
    m.getPostingJDs.mockImplementation(async (urls: string[]) => {
      const stored = Object.entries(STORED).map(([num, jd]) => [urlOf(num), jd] as const);
      return new Map(stored.filter(([url]) => urls.includes(url)));
    });
    m.getPostingFacts.mockImplementation(async (urls: string[]) => {
      const stored = Object.entries(FACTS).map(([num, facts]) => [urlOf(num), facts] as const);
      return new Map(stored.filter(([url]) => urls.includes(url)));
    });
  });

  it("scores the likeliest jobs first, by their postings' facts", async () => {
    m.getApplications.mockResolvedValue([row("java"), row("some"), row("python")]);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(updatedIds()).toEqual(["python", "some", "java"]);
    expect(lines).toContain(
      "📋 3 job(s) queued, the best fits for your skills and experience first:",
    );
    // One read for the whole list.
    expect(m.getPostingFacts.mock.calls).toEqual([
      [[urlOf("java"), urlOf("some"), urlOf("python")]],
    ]);
  });

  it("still scores every job", async () => {
    m.getApplications.mockResolvedValue([row("java"), row("some"), row("python")]);
    const result = await evaluatePending("u1", { limit: 99999, concurrency: 1 });
    expect(result).toMatchObject({ status: "done", evaluated: 3 });
    expect(updatedIds()).toContain("java");
  });

  it("puts a job whose facts nobody has read between the likely and the unlikely", async () => {
    const pasted = row("pasted", { jdText: about("Go and Kafka", 3) });
    m.getApplications.mockResolvedValue([row("java"), pasted, row("python")]);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(updatedIds()).toEqual(["python", "pasted", "java"]);
  });

  it("counts the titles the person wants among their fields", async () => {
    const books = {
      ...PYTHON_CV,
      experience: [{ ...PYTHON_CV.experience[0], role: "Accountant" }],
    };
    m.getCV.mockResolvedValue(books);
    m.getApplications.mockResolvedValue([row("some"), row("python")]);
    m.getPostingFacts.mockResolvedValue(
      new Map([
        [urlOf("some"), read({ kind: "Bookkeeping", field: "finance", required: ["Tally"] })],
        [urlOf("python"), FACTS.python],
      ]),
    );
    // To an accountant, software is a different kind of work.
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(updatedIds()).toEqual(["some", "python"]);

    // Unless it is the work they are looking for.
    m.saveScore.mockClear();
    m.getProfile.mockResolvedValue({
      location: { visa_status: "H-1B, needs sponsorship", country: "India" },
      matching: { include_titles: ["Software Engineer"] },
    });
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(updatedIds()).toEqual(["python", "some"]);
  });

  it("reads no facts for a single job: there is nothing to put in order", async () => {
    m.getApplications.mockResolvedValue([row("python")]);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(updatedIds()).toEqual(["python"]);
    expect(m.getPostingFacts).not.toHaveBeenCalled();
  });

  it("spends a limit on them, whichever rows are newest", async () => {
    m.getApplications.mockResolvedValue([row("python"), row("some"), row("java")]);
    await evaluatePending("u1", { limit: 1, newestFirst: true, concurrency: 1 });
    expect(updatedIds()).toEqual(["python"]);
    expect(m.launch).not.toHaveBeenCalled();
  });

  it("reads the missing descriptions and keeps them, those jobs in the order they came", async () => {
    m.getApplications.mockResolvedValue([row("new"), row("java"), row("best"), row("some")]);
    m.fetchJD.mockImplementation(async (_browser: unknown, url: string) =>
      url === urlOf("best") ? STORED.python : about("Java, Scala and Kafka", 10),
    );
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    const inOrder = (...nums: string[]) => updatedIds().filter((id) => nums.includes(id));
    expect(inOrder("some", "java")).toEqual(["some", "java"]);
    // A description read in this run has no facts yet: the shared scan reads them.
    expect(inOrder("new", "best")).toEqual(["new", "best"]);
    expect(m.setPostingJD.mock.calls.map(([url]) => url)).toEqual([urlOf("new"), urlOf("best")]);
    expect(m.launch).toHaveBeenCalledTimes(1);
    expect(m.browserClose).toHaveBeenCalledTimes(1);
  });

  it("counts the descriptions only while there is nothing to score", async () => {
    const counted = () => lines.filter((l) => l.includes("descriptions read"));
    m.getApplications.mockResolvedValue([row("new"), row("java"), row("best")]);
    m.fetchJD.mockResolvedValue(STORED.python);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    // The bar shows the jobs scored: a second count beside it would make it jump.
    expect(counted()).toEqual([]);
    m.getApplications.mockResolvedValue([row("new"), row("best")]);
    await evaluatePending("u1", { limit: 5, concurrency: 1 });
    expect(counted()).toEqual([
      "📊 Progress: 1/2 descriptions read",
      "📊 Progress: 2/2 descriptions read",
    ]);
  });

  it("only reads the descriptions of the rows it will score", async () => {
    m.getApplications.mockResolvedValue([row("a"), row("b"), row("c"), row("python")]);
    m.fetchJD.mockResolvedValue(STORED.some);
    await evaluatePending("u1", { limit: 2, concurrency: 1 });
    expect(m.fetchJD.mock.calls.map(([, url]) => url)).toEqual([urlOf("a")]);
    expect(updatedIds()).toEqual(["python", "a"]);
  });

  it("closes the browser when reading fails", async () => {
    m.getApplications.mockResolvedValue([row("a"), row("b"), row("python")]);
    m.fetchJD.mockRejectedValue(new Error("browser crashed"));
    expect(await evaluatePending("u1", { limit: 5, concurrency: 1 })).toMatchObject({
      evaluated: 1,
      errors: 2,
      unreadable: 0,
    });
    expect(m.browserClose).toHaveBeenCalledTimes(1);
    expect(updatedIds()).toEqual(["python"]);
    expect(lines).toContain("[#a] ❌ Couldn't read the job description: browser crashed");
    // Nothing is wrong with the page, so the candidate isn't asked to paste its text.
    expect(m.markJdUnreadable).not.toHaveBeenCalled();
  });
});

describe("scoring while descriptions are read", () => {
  /** Pages that stay loading until the test lets them through. */
  function slowPages(text = JD) {
    let settle!: () => void;
    const reading = new Promise<void>((resolve) => (settle = resolve));
    m.fetchJD.mockImplementation(() => reading.then(() => text));
    return { settle };
  }
  const stored = (...nums: string[]) =>
    m.getPostingJDs.mockImplementation(
      async (urls: string[]) =>
        new Map(urls.filter((url) => nums.some((n) => url.endsWith(`/${n}`))).map((u) => [u, JD])),
    );

  it("scores stored descriptions while the missing ones are read", async () => {
    stored("best");
    m.getApplications.mockResolvedValue([row("new"), row("best")]);
    const pages = slowPages();
    const run = evaluatePending("u1", { limit: 5 });
    await vi.waitFor(() => expect(updatedIds()).toEqual(["best"]));
    expect(m.fetchJD).toHaveBeenCalledTimes(1);
    pages.settle();
    expect(await run).toMatchObject({ evaluated: 2 });
    expect(updatedIds()).toEqual(["best", "new"]);
  });

  it("waits for the rest of an employer's jobs, which may all show one page", async () => {
    stored("a", "other");
    m.getApplications.mockResolvedValue([
      row("a", { company: "Acme" }),
      row("b", { company: "ACME " }),
      row("mine", { company: "Acme", jdText: JD }),
      row("other", { company: "Globex" }),
    ]);
    const pages = slowPages();
    const run = evaluatePending("u1", { limit: 5 });
    // What the candidate pasted is theirs to judge, so it waits for nobody.
    await vi.waitFor(() => expect(updatedIds().sort()).toEqual(["mine", "other"]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(updatedIds()).toHaveLength(2);
    pages.settle();
    await run;
    expect(updatedIds().sort()).toEqual(["a", "b", "mine", "other"]);
  });

  it("catches a careers page when one of its copies was stored", async () => {
    const PAGE = `${JD} Read more about working at Acme.`;
    m.getPostingJDs.mockImplementation(async () => new Map([["https://jobs.test/api", PAGE]]));
    m.getApplications.mockResolvedValue([
      row("api", { company: "Acme", role: "Backend Engineer" }),
      row("web", { company: "Acme", role: "Frontend Engineer" }),
      row("data", { company: "Acme", role: "Data Engineer" }),
    ]);
    m.fetchJD.mockResolvedValue(PAGE);
    expect(await evaluatePending("u1", { limit: 5 })).toMatchObject({
      evaluated: 0,
      unreadable: 3,
    });
  });

  it("starts no browser when every description is stored or comes from a board", async () => {
    stored("a");
    m.getApplications.mockResolvedValue([row("a"), row("b"), row("c")]);
    m.getPostingSources.mockResolvedValue(
      new Map(["b", "c"].map((n) => [`https://jobs.test/${n}`, "https://board.test/jobs"])),
    );
    m.fetchGreenhouseDescription.mockResolvedValue(JD);
    expect(await evaluatePending("u1", { limit: 5 })).toMatchObject({ evaluated: 3 });
    expect(m.launch).not.toHaveBeenCalled();
  });

  it("starts one browser for all the pages", async () => {
    stored();
    m.getApplications.mockResolvedValue([row("a"), row("b"), row("c")]);
    m.fetchJD.mockResolvedValue(JD);
    await evaluatePending("u1", { limit: 5 });
    expect(m.fetchJD).toHaveBeenCalledTimes(3);
    expect(m.launch).toHaveBeenCalledTimes(1);
    expect(m.browserClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the scores when the browser can't start", async () => {
    stored("best");
    m.getApplications.mockResolvedValue([row("new"), row("best")]);
    m.launch.mockRejectedValue(new Error("no usable sandbox"));
    expect(await evaluatePending("u1", { limit: 5 })).toMatchObject({ evaluated: 1, errors: 1 });
    expect(updatedIds()).toEqual(["best"]);
    expect(m.markJdUnreadable).not.toHaveBeenCalled();
    expect(lines).toContain("[#new] ❌ Couldn't read the job description: no usable sandbox");
  });

  it("scores the others when one page can't be read", async () => {
    stored();
    m.getApplications.mockResolvedValue([row("a"), row("b")]);
    m.fetchJD.mockResolvedValueOnce(JD).mockRejectedValueOnce(new Error("page crashed"));
    expect(await evaluatePending("u1", { limit: 5, concurrency: 1 })).toMatchObject({
      evaluated: 1,
      errors: 1,
    });
    expect(m.markJdUnreadable).not.toHaveBeenCalled();
  });
});

describe("a score without a report", () => {
  it("doesn't score a job again that has a score and no report yet", async () => {
    m.getApplications.mockResolvedValue([row("scored", { score: "3.9/5" }), DONE, row("new")]);
    await evaluatePending("u1", { limit: 5 });
    expect(updatedIds()).toEqual(["new"]);
    expect(lines).toContain("⏭️  Skipping 2 application(s) that already have a score.");
  });

  it("scores a job whose report has no score", async () => {
    m.getApplications.mockResolvedValue([row("half", { reportName: "004-half-2026-12-20.md" })]);
    await evaluatePending("u1", { limit: 5 });
    expect(updatedIds()).toEqual(["half"]);
  });

  it("asks for a short answer, and saves the score with the text it was made from", async () => {
    const jdText = `${JD} ${"More about the team. ".repeat(500)}`;
    m.getApplications.mockResolvedValue([row("pasted", { jdText })]);
    await evaluatePending("u1", { limit: 5 });
    const [call] = m.callLLM.mock.calls[0]!;
    expect(call).toMatchObject({ onceWithinMs: 60_000, maxTokens: 3000 });
    expect(call.prompt).not.toContain("INTERVIEW PREP");
    const [id, userId, saved] = m.saveScore.mock.calls[0]!;
    expect([id, userId]).toEqual(["pasted", "u1"]);
    expect(saved).toMatchObject({
      score: expect.stringMatching(/^\d\.\d$/),
      insights: { recommendation: expect.any(String), inputs: expect.any(Object) },
      eligibility: { facts: expect.any(Object), status: expect.any(String) },
      text: jdText.slice(0, MAX_JD_CHARS),
    });
    expect(call.prompt).toContain(saved.text);
  });

  it("asks for up to 40 answers at once", async () => {
    m.getApplications.mockResolvedValue(
      Array.from({ length: 60 }, (_, i) => row(`${i}`, { jdText: JD })),
    );
    let going = 0;
    let most = 0;
    m.callLLM.mockImplementation(async () => {
      most = Math.max(most, ++going);
      await new Promise((resolve) => setTimeout(resolve, 1));
      going -= 1;
      return REPORT;
    });
    await evaluatePending("u1", { limit: 100 });
    expect(updatedIds()).toHaveLength(60);
    expect(most).toBe(SCORES_AT_ONCE);
    expect(SCORES_AT_ONCE).toBe(40);
  });

  it("asks again for an answer without ratings, and saves nothing when none comes", async () => {
    m.getApplications.mockResolvedValue([row("cut"), row("fine")]);
    const cutOff = REPORT.slice(0, REPORT.indexOf("## SCORE BREAKDOWN"));
    m.callLLM.mockImplementation(async ({ prompt }: { prompt: string }) =>
      prompt.includes("Company cut") ? cutOff : REPORT,
    );
    expect(await evaluatePending("u1", { limit: 5 })).toMatchObject({ evaluated: 1, errors: 1 });
    expect(m.callLLM).toHaveBeenCalledTimes(4);
    expect(updatedIds()).toEqual(["fine"]);
  });

  it("counts a save that failed as an error, and goes on", async () => {
    m.saveScore.mockRejectedValueOnce(new Error("connection reset"));
    expect(await evaluatePending("u1", { limit: 5, concurrency: 1 })).toMatchObject({
      evaluated: 1,
      errors: 1,
    });
    expect(lines).toContain("[#cached] ❌ Failed to save the score: connection reset");
  });

  it("doesn't count a job that was deleted meanwhile, nor judge the others again for it", async () => {
    m.saveScore.mockResolvedValue(false);
    expect(await evaluatePending("u1", { limit: 5 })).toMatchObject({
      status: "done",
      evaluated: 0,
      skipped: 2,
      errors: 0,
    });
    expect(m.rejudgeAfterEvaluate).not.toHaveBeenCalled();
  });
});

describe("what it returns instead of exiting", () => {
  it("returns not_ready instead of exiting", async () => {
    m.validateCandidateReadiness.mockReturnValue({ ok: false, missing: ["Upload your CV"] });
    expect(await evaluatePending("u1", { limit: 5 })).toEqual({
      status: "not_ready",
      missing: ["Upload your CV"],
    });
    expect(lines).toContain("❌ Cannot evaluate — your profile is missing required details:");
    expect(m.getApplications).not.toHaveBeenCalled();
  });

  it("returns row_not_found when the --job row isn't pending", async () => {
    expect(await evaluatePending("u1", { limit: 5, onlyRow: "done" })).toEqual({
      status: "row_not_found",
      row: "done",
    });
    expect(lines).toContain("❌ Row #done not found or already has a score.");
    expect(m.callLLM).not.toHaveBeenCalled();
  });

  it("returns nothing_to_do when every row is scored", async () => {
    m.getApplications.mockResolvedValue([DONE]);
    expect(await evaluatePending("u1", { limit: 5 })).toEqual({ status: "nothing_to_do" });
    expect(m.launch).not.toHaveBeenCalled();
  });

  it("returns its counts", async () => {
    expect(await evaluatePending("u1", { limit: 5, concurrency: 1 })).toEqual({
      status: "done",
      evaluated: 2,
      skipped: 0,
      unreadable: 1,
      errors: 0,
    });
    // Ruling FR3-I6: the stored statuses are brought in line with the profile once, at the end.
    expect(m.rejudgeAfterEvaluate).toHaveBeenCalledTimes(1);
    expect(m.rejudgeAfterEvaluate).toHaveBeenCalledWith("u1", CV);
    expect(m.rejudgeAfterEvaluate.mock.invocationCallOrder[0]).toBeGreaterThan(
      Math.max(...m.saveScore.mock.invocationCallOrder),
    );
  });

  it("judges languages by the CV when the profile lists none, reading it once", async () => {
    const jdText = JD.replace(" without sponsorship", "").replace("5+ years", "years");
    m.getProfile.mockResolvedValue({
      location: { visa_status: "US citizen", country: "United States" },
    });
    m.getApplications.mockResolvedValue([
      row("pasted", { jdText: `${jdText} Fluent Spanish and English are required.` }),
    ]);
    m.callLLM.mockResolvedValue(
      REPORT.replace(/^SPONSORSHIP.*$/m, "SPONSORSHIP: YES — none").replace(
        /^MIN_YEARS.*$/m,
        'LANGUAGES: Spanish, English — "Fluent Spanish and English are required"',
      ),
    );
    const statusWith = async (languages: object[]) => {
      m.saveScore.mockClear();
      m.getCV.mockClear();
      m.getCV.mockResolvedValue({ ...CV, languages });
      await evaluatePending("u1", { limit: 5, concurrency: 1 });
      expect(m.getCV).toHaveBeenCalledTimes(1);
      return m.saveScore.mock.calls[0]?.[2].eligibility as { status: string };
    };

    expect((await statusWith([])).status).toBe("check");
    expect((await statusWith([{ language: "Español", proficiency: "Nativo" }])).status).toBe("ok");
  });

  it("counts a failed AI call as an error and still returns done when another job was scored", async () => {
    m.callLLM.mockRejectedValueOnce(gone()); // `cached` fails
    expect(await evaluatePending("u1", { limit: 5, concurrency: 1 })).toEqual({
      status: "done",
      evaluated: 1,
      skipped: 0,
      unreadable: 1,
      errors: 1,
    });
    expect(updatedIds()).toEqual(["pasted"]);
  });

  it("makes no AI calls, stores nothing and doesn't re-judge on a dry run", async () => {
    expect(await evaluatePending("u1", { limit: 5, dryRun: true, concurrency: 1 })).toEqual({
      status: "done",
      evaluated: 0,
      skipped: 2,
      unreadable: 1,
      errors: 0,
    });
    expect(m.callLLM).not.toHaveBeenCalled();
    expect(m.saveScore).not.toHaveBeenCalled();
    expect(m.markJdUnreadable).not.toHaveBeenCalled();
    expect(m.rejudgeAfterEvaluate).not.toHaveBeenCalled();
  });

  it("still throws when every attempt failed, without re-judging", async () => {
    m.callLLM.mockRejectedValue(gone());
    await expect(evaluatePending("u1", { limit: 5, concurrency: 1 })).rejects.toThrow(
      "No jobs could be checked — all 2 attempt(s) failed.",
    );
    expect(m.rejudgeAfterEvaluate).not.toHaveBeenCalled();
    expect(m.browserClose).toHaveBeenCalledTimes(1);
  });
});

describe("provider, model and API key", () => {
  it("defaults to nvidia and its default model, with nvidia's own key", () => {
    expect(resolveEvaluateProvider()).toEqual({
      name: "nvidia",
      provider: expect.objectContaining({ baseURL: NVIDIA_URL, authEnvVar: "NVIDIA_API_KEY" }),
      model: NVIDIA_DEFAULT,
      apiKey: "test-key",
      providerLabel: `nvidia / ${NVIDIA_DEFAULT}`,
      missingKeyWarning: null,
    });
  });

  it("falls back to CAREER_OPS_PROVIDER and CAREER_OPS_MODEL when left out", () => {
    vi.stubEnv("CAREER_OPS_PROVIDER", "zen");
    vi.stubEnv("CAREER_OPS_MODEL", "env-model");
    vi.stubEnv("OPENCODE_API_KEY", "zen-key");
    expect(resolveEvaluateProvider()).toMatchObject({
      name: "zen",
      model: "env-model",
      apiKey: "zen-key",
      providerLabel: "zen / env-model",
    });
  });

  it("lets a given provider and model win over the environment", () => {
    vi.stubEnv("CAREER_OPS_PROVIDER", "zen");
    vi.stubEnv("CAREER_OPS_MODEL", "env-model");
    expect(resolveEvaluateProvider({ provider: "nvidia", model: "flag-model" })).toMatchObject({
      name: "nvidia",
      model: "flag-model",
      apiKey: "test-key",
    });
  });

  it("uses the provider's default model when the model is null, as the CLI passes it", () => {
    vi.stubEnv("CAREER_OPS_MODEL", "set-after-the-flags-were-read");
    expect(resolveEvaluateProvider({ provider: "nvidia", model: null }).model).toBe(NVIDIA_DEFAULT);
  });

  it("falls back to OPENCODE_API_KEY, then to a placeholder with a warning naming the provider's key", () => {
    vi.stubEnv("NVIDIA_API_KEY", undefined);
    vi.stubEnv("OPENCODE_API_KEY", "opencode-key");
    expect(resolveEvaluateProvider().apiKey).toBe("opencode-key");

    vi.stubEnv("OPENCODE_API_KEY", undefined);
    expect(resolveEvaluateProvider({ provider: "zen" })).toMatchObject({
      apiKey: "dummy",
      missingKeyWarning: [
        "⚠️  No API key found. Set OPENCODE_API_KEY in .env or env.",
        "   Get your key at: https://opencode.ai/auth  then run /connect in opencode\n",
      ],
    });
  });

  it("scores with the provider and model it is given, and logs no key warning", async () => {
    vi.stubEnv("NVIDIA_API_KEY", undefined); // and OPENCODE_API_KEY isn't set: no key at all
    await evaluatePending("u1", { limit: 1, provider: "zen", model: "some-model" });
    expect(m.callLLM).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: "dummy", baseURL: ZEN_URL, model: "some-model" }),
    );
    expect(lines.some((l) => l.includes("No API key found"))).toBe(false);
  });
});
