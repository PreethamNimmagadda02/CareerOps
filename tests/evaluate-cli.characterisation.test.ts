import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { slugify, today } from "../src/lib/text.js";
import type { writeReport } from "../src/lib/tracker.js";
import { runCli } from "./helpers/run-cli.js";

// Characterisation tests: they pin what `evaluate` writes, logs and exits with
// today, so that moving its body into a library function can be shown not to
// change any of it. Never update these snapshots with `vitest -u`: a
// difference means the CLI's behaviour changed.
//
// Nothing here reaches Postgres, MinIO, a browser, an AI provider or
// the network: `fetch` throws, so a missing mock can't reach a real model.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  launch: vi.fn(),
  browserClose: vi.fn(),
  loadEnv: vi.fn(),
  resolveOwnerUserId: vi.fn(),
  getProfile: vi.fn(),
  getCV: vi.fn(),
  validateCandidateReadiness: vi.fn(),
  loadCandidateContext: vi.fn(),
  callLLM: vi.fn(),
  fetchJD: vi.fn(),
  getPostingJDs: vi.fn(),
  getPostingSources: vi.fn(),
  setPostingJD: vi.fn(),
  getApplications: vi.fn(),
  updateTracker: vi.fn(),
  writeReport: vi.fn(),
  nextReportNumber: vi.fn(),
  markJdUnreadable: vi.fn(),
  rejudgeAfterEvaluate: vi.fn(),
  removeMisfits: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("playwright", () => ({ chromium: { launch: m.launch } }));
vi.mock("../src/lib/env.js", () => ({ loadEnv: m.loadEnv }));
vi.mock("../src/lib/owner.js", () => ({ resolveOwnerUserId: m.resolveOwnerUserId }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: m.getProfile }));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: m.getCV }));
vi.mock("../src/lib/profile-validation.js", () => ({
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
  getPostingSources: m.getPostingSources,
  setPostingJD: m.setPostingJD,
}));
vi.mock("../src/lib/tracker.js", () => ({
  getApplications: m.getApplications,
  updateTracker: m.updateTracker,
  writeReport: m.writeReport,
  nextReportNumber: m.nextReportNumber,
  markJdUnreadable: m.markJdUnreadable,
  rejudgeAfterEvaluate: m.rejudgeAfterEvaluate,
}));
// Deleting the jobs that no longer fit the preferences has its own tests (preference-fit.test.ts).
vi.mock("../src/lib/preference-fit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/preference-fit.js")>()),
  removeMisfits: m.removeMisfits,
}));
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));

const load = () => import("../src/cli/evaluate.ts");

const NO_SPONSORSHIP = "must be authorized to work in the US without sponsorship";
const JD =
  "Backend Engineer, Payments. What you will do: own the payments API end to end and mentor " +
  "two engineers. Requirements: 5+ years of experience with Go and Postgres, and strong skills " +
  `in distributed systems. Candidates ${NO_SPONSORSHIP}. Benefits: health, dental and a ` +
  "yearly learning budget.";
const SIGN_IN_WALL =
  "Sign in to continue. Create an account or log in to see this page. Forgot your password? " +
  "Join now to view more jobs from this company and get alerts for similar roles. Sign in " +
  "with your email address, or join now to create a free account in under a minute.";

// What the model answers for every job: ratings worth 4.2, and an eligibility section whose quotes
// are in the posting. It says no visa is sponsored, and this candidate needs one: 2.0, SKIP.
const REPORT = [
  "## A) ROLE SUMMARY",
  "A backend payments role; the CV's Go and Postgres work fits it closely.",
  "",
  "## ELIGIBILITY",
  `SPONSORSHIP: NO — "${NO_SPONSORSHIP}"`,
  "WORK_AUTHORIZATION: NONE — none",
  'MIN_YEARS: 5 — "5+ years of experience"',
  "CLEARANCE: NO — none",
  "REMOTE_SCOPE: NOT_REMOTE — none",
  "LANGUAGES: NONE — none",
  "",
  "## SCORE BREAKDOWN",
  "- Skills Match: 4/5 — Go and Postgres in real work.",
  "- Level Match: 5/5 — the scope is what the CV shows.",
  "- Role Fit: 3.5/5 — a backend role in a new field.",
  "- Location: 5/5 — where the candidate lives.",
  "WHY: Strong technical fit.",
  "",
].join("\n");

// Has what the jobs' description asks for, so a job with one comes before a page nobody has read.
const CV = {
  summary: "Backend engineer",
  skills: [{ category: "Backend", items: ["Go", "Postgres"] }],
  experience: [
    { company: "A", role: "Engineer", location: "", period: "2015 - 2023", highlights: [] },
  ],
};

function row(num: string, company: string, role: string, extra: object = {}) {
  return {
    num,
    date: "2026-12-20",
    company,
    role,
    score: "N/A",
    status: "Evaluated",
    pdf: "❌",
    reportName: "",
    reportUrl: null,
    url: `https://jobs.test/${num}`,
    jdText: null,
    ...extra,
  };
}

// In getApplications order: scored with a report; JD cached; JD pasted; and a
// cache miss whose page is a sign-in wall.
const DONE = row("done", "Initech", "Staff Engineer", {
  score: "4.0/5",
  reportName: "003-initech-2026-12-20.md",
});
const ROWS = [
  DONE,
  row("cached", "Acme", "Backend Engineer"),
  row("pasted", "Globex", "Platform Engineer", { jdText: JD }),
  row("wall", "Umbrella", "Site Reliability Engineer"),
];

beforeEach(() => {
  vi.resetAllMocks();
  m.removeMisfits.mockResolvedValue({ status: "ok", removed: 0, ruledOut: 0 });
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
  vi.stubGlobal("fetch", () => {
    throw new Error("network disabled in tests");
  });
  vi.stubEnv("NVIDIA_API_KEY", "test-key");
  vi.stubEnv("OPENCODE_API_KEY", undefined);
  vi.stubEnv("CAREER_OPS_PROVIDER", undefined);
  vi.stubEnv("CAREER_OPS_MODEL", undefined);
  vi.stubEnv("MINIO_BUCKET", "test-bucket"); // printed in the summary: never the shell's
  m.resolveOwnerUserId.mockResolvedValue("u1");
  // A visa status and a country, so each job gets a real eligibility status.
  m.getProfile.mockResolvedValue({
    location: { visa_status: "H-1B, needs sponsorship", country: "United States" },
  });
  m.getCV.mockResolvedValue(CV);
  m.validateCandidateReadiness.mockReturnValue({ ok: true, missing: [] });
  m.loadCandidateContext.mockResolvedValue({ cv: "# CV\nGo, Postgres", profileYml: "name: Test" });
  m.getApplications.mockResolvedValue(ROWS);
  const posted = new Map([
    ["https://jobs.test/cached", JD],
    ["https://jobs.test/done", JD],
  ]);
  m.getPostingJDs.mockImplementation(
    async (urls: string[]) => new Map([...posted].filter(([url]) => urls.includes(url))),
  );
  m.launch.mockResolvedValue({ close: m.browserClose });
  m.browserClose.mockResolvedValue(undefined);
  m.fetchJD.mockResolvedValue(SIGN_IN_WALL);
  m.getPostingSources.mockResolvedValue(new Map()); // no row came from a board that gives the text
  m.setPostingJD.mockResolvedValue(undefined);
  m.callLLM.mockResolvedValue(REPORT);
  // Each job gets the next number, in the order the CLI asks: 7, then 8, and so on.
  let reportSeq = 6;
  m.nextReportNumber.mockImplementation(async (_userId: string) => ++reportSeq);
  // The filename is built the way tracker.ts's reportFilename builds it.
  m.writeReport.mockImplementation(
    async ({ num, company }: Parameters<typeof writeReport>[0]) =>
      `${String(num).padStart(3, "0")}-${slugify(company)}-${today()}.md`,
  );
  m.updateTracker.mockResolvedValue(true);
  m.markJdUnreadable.mockResolvedValue(undefined);
  m.rejudgeAfterEvaluate.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("scores pending rows up to --limit and skips complete ones", async () => {
  const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(m.updateTracker.mock.calls).toMatchSnapshot();
  expect(m.writeReport.mock.calls).toMatchSnapshot();
  expect(m.markJdUnreadable).toHaveBeenCalledWith("wall", "u1", expect.any(String));
  expect(run.lines).toMatchSnapshot();
  expect(m.callLLM).toHaveBeenCalledWith({
    prompt: expect.stringContaining(JD),
    apiKey: "test-key",
    baseURL: "https://integrate.api.nvidia.com/v1",
    model: "nvidia/nemotron-3.5-super-vl-120b-a12b",
  });
  expect(m.launch).toHaveBeenCalledTimes(1); // only `wall` misses the cache
  expect(m.browserClose).toHaveBeenCalledTimes(1);
  // Every job was judged against the profile read at the start, so the run
  // re-judges once at the end, after the last save.
  expect(m.rejudgeAfterEvaluate).toHaveBeenCalledTimes(1);
  expect(m.rejudgeAfterEvaluate).toHaveBeenCalledWith("u1", CV);
  expect(m.rejudgeAfterEvaluate.mock.invocationCallOrder[0]).toBeGreaterThan(
    Math.max(...m.updateTracker.mock.invocationCallOrder),
  );
});

it("stops at --limit", async () => {
  await runCli(load, ["--limit", "1", "--concurrency", "1"], m.closeDb);
  expect(m.callLLM).toHaveBeenCalledTimes(1);
  expect(m.updateTracker.mock.calls[0][0]).toBe("cached");
  expect(m.launch).not.toHaveBeenCalled(); // the one job left has a cached JD
});

it("re-scores complete rows with --recheck", async () => {
  await runCli(load, ["--limit", "5", "--recheck", "--concurrency", "1"], m.closeDb);
  expect(m.updateTracker.mock.calls.map((c) => c[0])).toContain("done");
});

it("makes no AI calls with --dry-run", async () => {
  const run = await runCli(load, ["--limit", "5", "--dry-run", "--concurrency", "1"], m.closeDb);
  expect(m.callLLM).not.toHaveBeenCalled();
  expect(m.markJdUnreadable).not.toHaveBeenCalled();
  expect(m.updateTracker).not.toHaveBeenCalled();
  expect(m.rejudgeAfterEvaluate).not.toHaveBeenCalled();
  expect(run.lines).toMatchSnapshot();
});

it("exits 1 when --job names no pending row", async () => {
  const run = await runCli(load, ["--job", "nope", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(1);
  expect(run.lines).toContain("❌ Row #nope not found or already has a score/report.");
});

it("exits 0 with nothing to do and never opens a browser", async () => {
  m.getApplications.mockResolvedValue([DONE]); // every row complete
  const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(run.lines).toContain("✅ No pending N/A jobs to evaluate. All done!");
  expect(m.launch).not.toHaveBeenCalled();
});

it("exits 1 when the profile is incomplete", async () => {
  m.validateCandidateReadiness.mockReturnValue({
    ok: false,
    missing: ["Upload your CV", "Add your work experience"],
  });
  const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(1);
  expect(m.getApplications).not.toHaveBeenCalled();
  expect(run.lines).toMatchSnapshot();
});

it("fails the run when every AI call fails", async () => {
  // `wall` is unreadable, so only 2 attempts are made, and both fail.
  m.callLLM.mockRejectedValue(new Error("410 The model has been retired"));
  const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(1);
  expect(run.lines.at(-1)).toBe("❌ Fatal: No jobs could be checked — all 2 attempt(s) failed.");
  expect(m.rejudgeAfterEvaluate).not.toHaveBeenCalled();
});

it("stores no eligibility when the section can't be read, and scores the job without it", async () => {
  const table = "## ELIGIBILITY\n| Fact | Value |\n|---|---|\n| Sponsorship | No |\n";
  m.callLLM.mockResolvedValue(REPORT.replace(/## ELIGIBILITY\n[^#]*/, `${table}\n`));
  const run = await runCli(load, ["--limit", "1", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(run.lines).toContain("[#cached] 🛂 Eligibility: not stated");
  // The stored report never shows a quote nobody checked.
  expect(m.writeReport.mock.calls[0][0].evaluation).toContain(
    "## ELIGIBILITY\nCouldn't check this section against the job posting, so it isn't shown.\n",
  );
  expect(m.writeReport.mock.calls[0][0].evaluation).not.toContain("| Sponsorship | No |");
  expect(m.updateTracker.mock.calls[0][7]).toEqual({ facts: null, status: null });
  expect(m.updateTracker.mock.calls[0][2]).toBe("4.2");
  expect(m.rejudgeAfterEvaluate).toHaveBeenCalledTimes(1); // the profile may have changed meanwhile
});

// Which provider, model and key the run uses, and what it says about them.
// Values are from BUILTIN_PROVIDERS in src/lib/llm.ts. No snapshots here.
describe("provider, model and API key", () => {
  const ONE_JOB = ["--limit", "1", "--concurrency", "1"]; // only `cached` is scored
  const NVIDIA_URL = "https://integrate.api.nvidia.com/v1";
  const ZEN_URL = "https://opencode.ai/zen/v1";
  const NO_KEY = "⚠️  No API key found. Set NVIDIA_API_KEY in .env or env.";
  const GET_KEY = "   Get your key at: https://opencode.ai/auth  then run /connect in opencode";

  function llmCall(baseURL: string, model: string, apiKey: string) {
    return { prompt: expect.any(String), apiKey, baseURL, model };
  }

  it("uses --provider and --model, with that provider's own key", async () => {
    vi.stubEnv("OPENCODE_API_KEY", "zen-key"); // zen's own key; NVIDIA_API_KEY is set too
    const run = await runCli(
      load,
      ["--provider", "zen", "--model", "some-model", ...ONE_JOB],
      m.closeDb,
    );
    expect(run.exitCode).toBe(0);
    expect(m.callLLM).toHaveBeenCalledWith(llmCall(ZEN_URL, "some-model", "zen-key"));
    expect(run.lines).toContain(`   provider    : zen  (${ZEN_URL})`);
    expect(run.lines).toContain("   model       : some-model");
    expect(run.lines).toContain("[#cached] 🤖 Evaluating via zen / some-model...");
    expect(m.writeReport).toHaveBeenCalledWith(
      expect.objectContaining({ providerLabel: "zen / some-model" }),
    );
  });

  it("takes the provider and model from CAREER_OPS_PROVIDER and CAREER_OPS_MODEL with no flags", async () => {
    vi.stubEnv("CAREER_OPS_PROVIDER", "zen");
    vi.stubEnv("CAREER_OPS_MODEL", "env-model");
    vi.stubEnv("OPENCODE_API_KEY", "zen-key");
    const run = await runCli(load, ONE_JOB, m.closeDb);
    expect(m.callLLM).toHaveBeenCalledWith(llmCall(ZEN_URL, "env-model", "zen-key"));
    expect(run.lines).toContain(`   provider    : zen  (${ZEN_URL})`);
    expect(run.lines).toContain("   model       : env-model");
  });

  it("lets --provider and --model win over CAREER_OPS_PROVIDER and CAREER_OPS_MODEL", async () => {
    vi.stubEnv("CAREER_OPS_PROVIDER", "zen");
    vi.stubEnv("CAREER_OPS_MODEL", "env-model");
    vi.stubEnv("OPENCODE_API_KEY", "zen-key");
    const run = await runCli(
      load,
      ["--provider", "nvidia", "--model", "flag-model", ...ONE_JOB],
      m.closeDb,
    );
    expect(m.callLLM).toHaveBeenCalledWith(llmCall(NVIDIA_URL, "flag-model", "test-key"));
    expect(run.lines).toContain(`   provider    : nvidia  (${NVIDIA_URL})`);
    expect(run.lines).toContain("   model       : flag-model");
  });

  it("uses the provider's own key ahead of OPENCODE_API_KEY", async () => {
    vi.stubEnv("OPENCODE_API_KEY", "opencode-key"); // NVIDIA_API_KEY is "test-key"
    await runCli(load, ONE_JOB, m.closeDb);
    expect(m.callLLM).toHaveBeenCalledWith(
      llmCall(NVIDIA_URL, "nvidia/nemotron-3.5-super-vl-120b-a12b", "test-key"),
    );
  });

  it("falls back to OPENCODE_API_KEY when the provider's own key isn't set", async () => {
    vi.stubEnv("NVIDIA_API_KEY", undefined);
    vi.stubEnv("OPENCODE_API_KEY", "opencode-key");
    const run = await runCli(load, ONE_JOB, m.closeDb);
    expect(m.callLLM).toHaveBeenCalledWith(
      llmCall(NVIDIA_URL, "nvidia/nemotron-3.5-super-vl-120b-a12b", "opencode-key"),
    );
    expect(run.lines).not.toContain(NO_KEY);
  });

  it("warns before the header when there is no API key, then calls with a placeholder", async () => {
    vi.stubEnv("NVIDIA_API_KEY", undefined);
    const run = await runCli(load, ONE_JOB, m.closeDb);
    expect(run.lines).toContain(NO_KEY);
    expect(run.lines).toContain(GET_KEY);
    expect(run.lines.indexOf(NO_KEY)).toBeLessThan(run.lines.indexOf("🤖 evaluate-agent"));
    expect(m.callLLM).toHaveBeenCalledWith(
      llmCall(NVIDIA_URL, "nvidia/nemotron-3.5-super-vl-120b-a12b", "dummy"),
    );
  });

  it("doesn't warn about a missing key with --dry-run", async () => {
    vi.stubEnv("NVIDIA_API_KEY", undefined);
    const run = await runCli(load, ["--dry-run", ...ONE_JOB], m.closeDb);
    expect(run.lines).not.toContain(NO_KEY);
    expect(run.lines).not.toContain(GET_KEY);
    expect(run.lines).toContain("🤖 evaluate-agent");
  });

  it("names the chosen provider's own key in the warning", async () => {
    // zen's key is OPENCODE_API_KEY, which isn't set; NVIDIA_API_KEY is, but zen doesn't use it.
    const run = await runCli(load, ["--provider", "zen", ...ONE_JOB], m.closeDb);
    expect(run.lines).toContain("⚠️  No API key found. Set OPENCODE_API_KEY in .env or env.");
    expect(run.lines).not.toContain(NO_KEY);
    expect(m.callLLM).toHaveBeenCalledWith(llmCall(ZEN_URL, "deepseek-v4-flash-free", "dummy"));
  });
});

// Branches the fixtures above never reach. No snapshots here: each test pins
// one line or one call, so moving the body can be shown not to change them.
describe("branches the main fixture doesn't reach", () => {
  it("reads the profile and CV of the owner, and checks them together", async () => {
    const profile = { location: { visa_status: "Citizen", country: "India" } };
    const cv = { summary: "Platform engineer" };
    m.getProfile.mockResolvedValue(profile);
    m.getCV.mockResolvedValue(cv);
    await runCli(load, ["--limit", "1", "--concurrency", "1"], m.closeDb);
    expect(m.getProfile).toHaveBeenCalledWith("u1");
    expect(m.getCV).toHaveBeenCalledWith("u1");
    expect(m.validateCandidateReadiness).toHaveBeenCalledWith(profile, cv);
    expect(m.loadCandidateContext).toHaveBeenCalledWith("u1");
    expect(m.getApplications).toHaveBeenCalledWith("u1");
  });

  it("caches a readable page it fetched, and says so", async () => {
    m.fetchJD.mockResolvedValue(JD); // `wall` misses the cache, and this time its page reads
    const run = await runCli(load, ["--job", "wall", "--concurrency", "1"], m.closeDb);
    expect(run.exitCode).toBe(0);
    expect(run.lines).toContain("[#wall] 📄 Fetching JD...");
    expect(run.lines).toContain(`[#wall] 📄 ✓ (${JD.length} chars)`);
    expect(m.setPostingJD).toHaveBeenCalledWith("https://jobs.test/wall", JD);
    expect(m.markJdUnreadable).not.toHaveBeenCalled();
    expect(m.updateTracker).toHaveBeenCalledWith(
      "wall",
      "u1",
      "2.0",
      7,
      "Umbrella",
      "2026-12-22",
      expect.any(Object),
      expect.any(Object),
    );
  });

  it("skips a row with no link", async () => {
    m.getApplications.mockResolvedValue([row("nolink", "Hooli", "Engineer", { url: null })]);
    const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
    expect(run.exitCode).toBe(0);
    expect(run.lines).toContain(
      "[#nolink] ⚠️  No URL in scan results — skipping. Re-run scan or use --job N.",
    );
    expect(run.lines).toContain("📊 0 evaluated  1 skipped  0 unreadable  0 errors");
    expect(m.callLLM).not.toHaveBeenCalled();
    expect(m.launch).not.toHaveBeenCalled();
  });

  it("counts a failed save as an error and carries on with the next job", async () => {
    m.writeReport.mockRejectedValueOnce(new Error("MinIO unavailable")); // only `cached`'s save
    const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
    expect(run.exitCode).toBe(0);
    expect(run.lines).toContain("[#cached] ❌ Failed to save report/tracker: MinIO unavailable");
    expect(run.lines).toContain("[#pasted] ✅ Tracker → #pasted score=2.0/5  report=[008]");
    expect(run.lines).toContain("📊 1 evaluated  0 skipped  1 unreadable  1 errors");
    expect(m.updateTracker).not.toHaveBeenCalledWith(
      "cached",
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
    expect(m.rejudgeAfterEvaluate).toHaveBeenCalledWith("u1", CV);
  });

  it("doesn't re-judge when no row was updated", async () => {
    m.updateTracker.mockResolvedValue(false); // e.g. each row was deleted mid-run
    const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
    expect(run.exitCode).toBe(0);
    expect(run.lines).not.toContain("[#cached] ✅ Tracker → #cached score=2.0/5  report=[007]");
    expect(run.lines).toContain("📊 2 evaluated  0 skipped  1 unreadable  0 errors");
    expect(m.rejudgeAfterEvaluate).not.toHaveBeenCalled();
  });

  it("checks eligibility quotes against the pasted text only up to MAX_JD_CHARS", async () => {
    // The posting's sponsorship line and years sit just past the cap, so the
    // model never saw them: their quotes can't be found in what it was given.
    const pasted = "About us. ".repeat(800) + JD; // 8,000 characters of filler first
    m.getApplications.mockResolvedValue([
      row("long", "Globex", "Platform Engineer", { jdText: pasted }),
    ]);
    const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
    expect(run.exitCode).toBe(0);
    expect(run.lines).toContain("[#long] 📄 using the pasted job description (8000 chars)");
    expect(run.lines).toContain("[#long] 🛂 Eligibility: sponsorship unknown, 5+ years");
    expect(m.callLLM).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: expect.not.stringContaining(NO_SPONSORSHIP) }),
    );
    expect(m.updateTracker).toHaveBeenCalledWith(
      "long",
      "u1",
      "4.2",
      7,
      "Globex",
      "2026-12-22",
      expect.any(Object),
      {
        facts: expect.objectContaining({
          sponsorship: { value: "unknown", quote: null },
          minYears: { value: 5, quote: null },
        }),
        status: expect.any(String),
      },
    );
  });
});
