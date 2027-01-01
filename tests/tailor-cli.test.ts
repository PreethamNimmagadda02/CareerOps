import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TAILOR_ERRORS } from "../src/lib/tailor.js";
import { APP_ID, CV_FIXTURE, VERIFIED } from "./fixtures/tailor.js";
import { runCli } from "./helpers/run-cli.js";

// `tailor` drafts a tailored résumé for one job. The run itself is
// tests/tailor-run.test.ts: these tests cover what the CLI adds, which is
// reading the target and wiring the real stores, the job description, the
// browser and the AI call into `runTailor`.
//
// Nothing here reaches Postgres, object storage, a browser or an AI
// provider: every one of them is a stand-in.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  resolveOwnerUserId: vi.fn(),
  resolveEvaluateProvider: vi.fn(),
  getOwnedApplication: vi.fn(),
  saveTailorDraft: vi.fn(),
  markTailorFailed: vi.fn(),
  getCV: vi.fn(),
  downloadReport: vi.fn(),
  getPostingJD: vi.fn(),
  getPostingSources: vi.fn(),
  setPostingJD: vi.fn(),
  fetchGreenhouseDescription: vi.fn(),
  fetchJD: vi.fn(),
  launch: vi.fn(),
  closeBrowser: vi.fn(),
  callLLM: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/owner.js", () => ({ resolveOwnerUserId: m.resolveOwnerUserId }));
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));
vi.mock("../src/lib/evaluate-run.js", () => ({
  resolveEvaluateProvider: m.resolveEvaluateProvider,
}));
vi.mock("../src/lib/tailored-resume-store.js", () => ({
  getOwnedApplication: m.getOwnedApplication,
  saveTailorDraft: m.saveTailorDraft,
  markTailorFailed: m.markTailorFailed,
}));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: m.getCV }));
vi.mock("../src/lib/minio.js", () => ({ downloadReport: m.downloadReport }));
vi.mock("../src/lib/postings.js", () => ({
  getPostingJD: m.getPostingJD,
  getPostingSources: m.getPostingSources,
  setPostingJD: m.setPostingJD,
}));
// What the posting's board answers when asked for the description.
vi.mock("../src/lib/sources/greenhouse.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/sources/greenhouse.js")>()),
  fetchGreenhouseDescription: m.fetchGreenhouseDescription,
}));
// The readability check and the cap are the real ones; only the page fetch is a stand-in.
vi.mock("../src/lib/jd.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/jd.js")>()),
  fetchJD: m.fetchJD,
}));
vi.mock("../src/lib/llm.js", () => ({ callLLM: m.callLLM }));
vi.mock("playwright", () => ({ chromium: { launch: m.launch } }));

const load = () => import("../src/cli/tailor.ts");

const USER = "u1";
const URL = "https://jobs.example.com/acme/1";
const APP = {
  id: APP_ID,
  company: "Acme",
  role: "Backend Engineer",
  score: "4.2/5",
  scoreNumeric: 4.2,
  url: URL,
  jdText: null as string | null,
  reportName: "001-acme.md",
};
const REPORT = "## E) CV PERSONALIZATION\nLead with billing work\n## F) INTERVIEW PREP\ny";
/** A job description checkJdReadable accepts, longer than the 8000-character cap. */
const LONG_JD = "Requirements: experience with Python and PostgreSQL. ".repeat(200);
const BROWSER = { close: m.closeBrowser };

/** Run the CLI; its exit code is `process.exit`'s, else the `process.exitCode` it set. */
async function run(argv: string[] = []) {
  const result = await runCli(load, argv, m.closeDb);
  const exitCode = result.exitCode || Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { ...result, exitCode };
}

/** The prompt the CLI sent to the model. */
function prompt(): string {
  return (m.callLLM.mock.calls[0]?.[0] as { prompt: string }).prompt;
}

/** The job description as it appears in the prompt: between its start and end markers. */
function jobSection(): string {
  const text = prompt();
  const start = text.indexOf("<<<JOB DESCRIPTION\n") + "<<<JOB DESCRIPTION\n".length;
  return text.slice(start, text.indexOf("\nJOB DESCRIPTION>>>"));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", () => {
    throw new Error("network disabled in tests");
  });
  vi.stubEnv("CAREER_OPS_TARGET", APP_ID);
  process.exitCode = undefined;
  m.resolveOwnerUserId.mockResolvedValue(USER);
  m.resolveEvaluateProvider.mockReturnValue({
    provider: { baseURL: "https://llm.example.com/v1", defaultModel: "m0", authEnvVar: "K" },
    model: "m1",
    apiKey: "test-key",
    providerLabel: "nvidia / m1",
    missingKeyWarning: null,
  });
  m.getOwnedApplication.mockResolvedValue({ ...APP, jdText: "We use Python. ".repeat(20) });
  m.getCV.mockResolvedValue(CV_FIXTURE);
  m.downloadReport.mockResolvedValue(REPORT);
  m.getPostingJD.mockResolvedValue(null);
  // The job didn't come from a board that gives the text, unless a test says so.
  m.getPostingSources.mockResolvedValue(new Map());
  m.fetchGreenhouseDescription.mockResolvedValue(null);
  m.setPostingJD.mockResolvedValue(undefined);
  m.fetchJD.mockResolvedValue(LONG_JD);
  m.launch.mockResolvedValue(BROWSER);
  m.closeBrowser.mockResolvedValue(undefined);
  m.callLLM.mockResolvedValue(JSON.stringify(VERIFIED));
  m.saveTailorDraft.mockResolvedValue(true);
  m.markTailorFailed.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
});

it("needs an application id", async () => {
  vi.stubEnv("CAREER_OPS_TARGET", undefined);

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(result.lines).toContain(
    "❌ Needs an application id: --application <id> or CAREER_OPS_TARGET",
  );
  expect(m.getOwnedApplication).not.toHaveBeenCalled();
  expect(m.callLLM).not.toHaveBeenCalled();
  expect(m.markTailorFailed).not.toHaveBeenCalled();
});

it("tailors the job the worker names in CAREER_OPS_TARGET, for the job's owner", async () => {
  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.getOwnedApplication).toHaveBeenCalledWith(USER, APP_ID);
  expect(m.getCV).toHaveBeenCalledWith(USER);
  expect(m.downloadReport).toHaveBeenCalledWith(USER, "001-acme.md");
  expect(m.saveTailorDraft).toHaveBeenCalledWith(USER, APP_ID, expect.anything());
  expect(
    m.saveTailorDraft.mock.calls[0]?.[2].experience.map((e: { source: number }) => e.source),
  ).toEqual([0, 1]);
  expect(prompt()).toContain("Lead with billing work");
  expect(m.markTailorFailed).not.toHaveBeenCalled();
  expect(m.closeDb).toHaveBeenCalled();
});

it("takes the id from --application too", async () => {
  vi.stubEnv("CAREER_OPS_TARGET", undefined);
  const other = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

  const result = await run(["--application", other]);

  expect(result.exitCode).toBe(0);
  expect(m.getOwnedApplication).toHaveBeenCalledWith(USER, other);
});

it("exits 1 when the run fails, and fails the row that was drafting", async () => {
  m.getOwnedApplication.mockResolvedValue(null);

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).toHaveBeenCalledWith(
    USER,
    APP_ID,
    TAILOR_ERRORS.noApplication,
    "drafting",
  );
  expect(result.lines).toContain(`❌ ${TAILOR_ERRORS.noApplication}`);
  expect(m.closeDb).toHaveBeenCalled();
});

it("exits 1 without failing the row when the row moved on", async () => {
  m.saveTailorDraft.mockResolvedValue(false);

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).not.toHaveBeenCalled();
});

// 2027-01-01: without its thinking the model copied the CV's lines, so every draft came back
// unchanged. Thinking takes 5,000 to 10,500 tokens and 50 to 105 seconds.
it("asks the model with the run's provider, thinking on, with room and time for it", async () => {
  await run();

  expect(m.resolveEvaluateProvider).toHaveBeenCalledWith();
  expect(m.callLLM).toHaveBeenCalledWith({
    prompt: expect.any(String),
    apiKey: "test-key",
    baseURL: "https://llm.example.com/v1",
    model: "m1",
    temperature: 0.2,
    thinking: true,
    maxTokens: 16_000,
    timeoutMs: 240_000,
  });
});

it("warns when there is no API key", async () => {
  m.resolveEvaluateProvider.mockReturnValue({
    provider: { baseURL: "https://llm.example.com/v1", defaultModel: "m0", authEnvVar: "K" },
    model: "m1",
    apiKey: "dummy",
    providerLabel: "nvidia / m1",
    missingKeyWarning: ["⚠️  No API key found. Set K in .env or env.", "   Get your key"],
  });

  const result = await run();

  expect(result.lines).toEqual(
    expect.arrayContaining(["⚠️  No API key found. Set K in .env or env.", "   Get your key"]),
  );
});

it("uses the pasted description, capped, without a browser", async () => {
  m.getOwnedApplication.mockResolvedValue({ ...APP, jdText: LONG_JD });

  await run();

  expect(jobSection()).toBe(LONG_JD.slice(0, 8000));
  expect(m.getPostingJD).not.toHaveBeenCalled();
  expect(m.launch).not.toHaveBeenCalled();
});

it("uses the cached description, capped, without a browser", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  m.getPostingJD.mockResolvedValue(LONG_JD);

  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.getPostingJD).toHaveBeenCalledWith(URL);
  expect(jobSection()).toBe(LONG_JD.slice(0, 8000));
  expect(m.launch).not.toHaveBeenCalled();
});

it("fetches the page when nothing readable is cached, caps it, caches it and closes the browser", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  m.getPostingJD.mockResolvedValue("Please sign in to continue.");
  m.fetchJD.mockResolvedValue(`${LONG_JD}TAIL`);

  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.launch).toHaveBeenCalledTimes(1);
  expect(m.fetchJD).toHaveBeenCalledWith(BROWSER, URL);
  expect(jobSection()).toBe(LONG_JD.slice(0, 8000));
  expect(m.setPostingJD).toHaveBeenCalledWith(URL, LONG_JD.slice(0, 8000));
  expect(m.closeBrowser).toHaveBeenCalledTimes(1);
});

it("reads the description from the posting's board, with no browser, and caches it", async () => {
  const BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
  m.getOwnedApplication.mockResolvedValue(APP);
  m.getPostingSources.mockResolvedValue(new Map([[URL, BOARD]]));
  m.fetchGreenhouseDescription.mockResolvedValue(LONG_JD);

  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.getPostingSources).toHaveBeenCalledWith([URL]);
  expect(m.fetchGreenhouseDescription).toHaveBeenCalledWith(BOARD, URL);
  // The employer's own page, the one that may show a robot check, is never opened.
  expect(m.launch).not.toHaveBeenCalled();
  expect(m.fetchJD).not.toHaveBeenCalled();
  expect(jobSection()).toBe(LONG_JD.slice(0, 8000));
  expect(m.setPostingJD).toHaveBeenCalledWith(URL, LONG_JD.slice(0, 8000));
});

it("opens the page when the board can't be asked or gives nothing readable", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  // Where the job was found can't be looked up, then the board's answer is too thin to use.
  m.getPostingSources.mockRejectedValueOnce(new Error("connection reset"));
  expect((await run()).exitCode).toBe(0);
  expect(m.fetchGreenhouseDescription).not.toHaveBeenCalled();
  expect(m.fetchJD).toHaveBeenCalledTimes(1);

  m.getPostingSources.mockResolvedValue(
    new Map([[URL, "https://boards-api.greenhouse.io/v1/boards/acme/jobs"]]),
  );
  m.fetchGreenhouseDescription.mockResolvedValue("TBD");
  expect((await run()).exitCode).toBe(0);
  expect(m.fetchJD).toHaveBeenCalledTimes(2);
  expect(jobSection()).toBe(LONG_JD.slice(0, 8000));
});

it("fails before asking the AI when the page can't be read, and still closes the browser", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  m.fetchJD.mockResolvedValue("(JD fetch failed: Timeout 30000ms exceeded)");

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).toHaveBeenCalledWith(
    USER,
    APP_ID,
    TAILOR_ERRORS.noJobDescription,
    "drafting",
  );
  expect(m.callLLM).not.toHaveBeenCalled();
  expect(m.setPostingJD).not.toHaveBeenCalled();
  expect(m.closeBrowser).toHaveBeenCalledTimes(1);
});

// Final review M7: a close that throws in `finally` used to replace the run's own outcome with
// "Something went wrong".
it("keeps the run's own outcome when the browser fails to close, and logs only its name", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  m.fetchJD.mockResolvedValue("(JD fetch failed: Timeout 30000ms exceeded)");
  const closeError = new Error(`browser.close: Target closed at ${URL}`);
  closeError.name = "TargetClosedError";
  m.closeBrowser.mockRejectedValue(closeError);

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.closeBrowser).toHaveBeenCalledTimes(1);
  expect(m.markTailorFailed).toHaveBeenCalledWith(
    USER,
    APP_ID,
    TAILOR_ERRORS.noJobDescription,
    "drafting",
  );
  expect(result.lines).toContain(`❌ ${TAILOR_ERRORS.noJobDescription}`);
  expect(result.lines).toContain("[tailor] Closing the browser failed: TargetClosedError");
  expect(result.lines.join("\n")).not.toMatch(/Target closed|jobs\.example\.com/);
});

it("still tailors when the browser fails to close after a good fetch", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  m.closeBrowser.mockRejectedValue(new Error("close failed"));

  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.saveTailorDraft).toHaveBeenCalledWith(USER, APP_ID, expect.anything());
  expect(m.markTailorFailed).not.toHaveBeenCalled();
});

it("asks for the description to be pasted when the browser won't start", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  m.launch.mockRejectedValue(
    new Error("browserType.launch: Executable doesn't exist at /ms-playwright/chromium"),
  );

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).toHaveBeenCalledWith(
    USER,
    APP_ID,
    TAILOR_ERRORS.noJobDescription,
    "drafting",
  );
  expect(result.lines).toContain(`❌ ${TAILOR_ERRORS.noJobDescription}`);
  expect(result.lines.filter((line) => line.includes("JD fetch failed"))).toEqual([
    "[tailor] JD fetch failed: Error",
  ]);
  expect(result.lines.join("\n")).not.toMatch(/Executable|ms-playwright|jobs\.example\.com/);
  expect(m.fetchJD).not.toHaveBeenCalled();
  expect(m.callLLM).not.toHaveBeenCalled();
});

it("asks for the description to be pasted when the page load throws, and closes the browser", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  // A throw that escapes the page fetch after the browser started (the page.goto step).
  const thrown = new Error(`page.goto: Timeout 30000ms exceeded navigating to "${URL}"`);
  thrown.name = "TimeoutError";
  m.fetchJD.mockRejectedValue(thrown);

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).toHaveBeenCalledWith(
    USER,
    APP_ID,
    TAILOR_ERRORS.noJobDescription,
    "drafting",
  );
  expect(result.lines.filter((line) => line.includes("JD fetch failed"))).toEqual([
    "[tailor] JD fetch failed: TimeoutError",
  ]);
  expect(result.lines.join("\n")).not.toMatch(/page\.goto|Timeout 30000|jobs\.example\.com/);
  expect(m.closeBrowser).toHaveBeenCalledTimes(1);
  expect(m.setPostingJD).not.toHaveBeenCalled();
  expect(m.callLLM).not.toHaveBeenCalled();
});

it("fails without a browser when the job has no link and nothing pasted", async () => {
  m.getOwnedApplication.mockResolvedValue({ ...APP, url: null });

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).toHaveBeenCalledWith(
    USER,
    APP_ID,
    TAILOR_ERRORS.noJobDescription,
    "drafting",
  );
  expect(m.launch).not.toHaveBeenCalled();
});

it("logs a failed cache write by its name and goes on", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  m.setPostingJD.mockRejectedValue(new Error("posting not found: https://jobs.example.com/acme/1"));

  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(result.lines).toContain("JD cache write failed: Error");
  expect(result.lines.join("\n")).not.toContain("posting not found");
  expect(m.saveTailorDraft).toHaveBeenCalled();
});

it("never logs the CV, the job description or the reply", async () => {
  m.getOwnedApplication.mockResolvedValue(APP);
  m.getPostingJD.mockResolvedValue(LONG_JD);
  const ok = await run();

  m.callLLM.mockResolvedValue('```json\n{"summary":{"text":"Backend engineer at Initech');
  const unreadable = await run();

  expect(unreadable.exitCode).toBe(1);
  for (const line of [...ok.lines, ...unreadable.lines]) {
    expect(line).not.toMatch(/Initech|Globex|payment|billing|Python|PostgreSQL|Backend engineer/i);
  }
});

it("fails the way the other CLIs do when no owner is configured", async () => {
  m.resolveOwnerUserId.mockRejectedValue(new Error("No pipeline owner configured."));

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(result.lines).toContain("❌ Fatal: No pipeline owner configured.");
  expect(m.getOwnedApplication).not.toHaveBeenCalled();
});
