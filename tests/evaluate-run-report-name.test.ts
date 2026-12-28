import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The evaluator uploads a report under one name (`writeReport`) and stores a link to a report
// under another (`updateTracker` rebuilds the name from the date it is given). The two must be the
// same string, or the stored link points at a file that was never uploaded and the tailor reads no
// report. This runs both for real, with only the object store and the database stood in, for a
// user whose local day differs from the UTC day.
//
// Nothing here reaches Postgres, MinIO, a browser, an AI provider or the network.

const m = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getCV: vi.fn(),
  validateCandidateReadiness: vi.fn(),
  loadCandidateContext: vi.fn(),
  callLLM: vi.fn(),
  getApplications: vi.fn(),
  nextReportNumber: vi.fn(),
  markJdUnreadable: vi.fn(),
  rejudgeAfterEvaluate: vi.fn(),
  removeMisfits: vi.fn(),
  uploadReport: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("playwright", () => ({ chromium: { launch: vi.fn() } }));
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
vi.mock("../src/lib/postings.js", () => ({
  getPostingJDs: async () => new Map(),
  getPostingSources: async () => new Map(),
  setPostingJD: vi.fn(),
}));
// The real `writeReport`, `updateTracker` and `reportFilename`; only what touches a store is stood in.
vi.mock("../src/lib/tracker.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/tracker.js")>()),
  getApplications: m.getApplications,
  nextReportNumber: m.nextReportNumber,
  markJdUnreadable: m.markJdUnreadable,
  rejudgeAfterEvaluate: m.rejudgeAfterEvaluate,
}));
vi.mock("../src/lib/minio.js", () => ({
  uploadReport: m.uploadReport,
  reportObjectUrl: (userId: string, filename: string) =>
    `https://minio.local/careerops/Reports/${userId}/${filename}`,
}));
// Deleting the jobs that no longer fit the preferences has its own tests (preference-fit.test.ts).
vi.mock("../src/lib/preference-fit.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/preference-fit.js")>()),
  removeMisfits: m.removeMisfits,
}));
vi.mock("../src/lib/db.js", () => ({
  closeDb: vi.fn(),
  db: { application: { updateMany: m.updateMany } },
}));

import { evaluatePending } from "../src/lib/evaluate-run.js";

const JD =
  "Backend Engineer, Payments. What you will do: own the payments API end to end and mentor " +
  "two engineers. Requirements: 5+ years of experience with Go and Postgres, and strong skills " +
  "in distributed systems. Candidates must be authorized to work in the US without " +
  "sponsorship. Benefits: health, dental and a yearly learning budget.";
const REPORT = [
  "## SCORE BREAKDOWN",
  "- Skills Match: 4/5 — Go and Postgres in real work.",
  "- Level Match: 5/5 — the scope is what the CV shows.",
  "- Role Fit: 3.5/5 — a backend role in a new field.",
  "- Location: 5/5 — where the candidate lives.",
  "WHY: Strong technical fit.",
  "",
].join("\n");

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
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  m.getCV.mockResolvedValue({ summary: "Backend engineer" });
  m.validateCandidateReadiness.mockReturnValue({ ok: true, missing: [] });
  m.loadCandidateContext.mockResolvedValue({ cv: "# CV\nGo, Postgres", profileYml: "name: Test" });
  m.getApplications.mockResolvedValue([
    {
      num: "app-1",
      date: "2026-12-20",
      company: "Acme Corp",
      role: "Backend Engineer",
      score: "N/A",
      status: "Evaluated",
      pdf: "❌",
      reportName: "",
      reportUrl: null,
      url: "https://jobs.test/acme",
      jdText: JD,
      jdError: null,
    },
  ]);
  m.callLLM.mockResolvedValue(REPORT);
  m.nextReportNumber.mockResolvedValue(5);
  m.rejudgeAfterEvaluate.mockResolvedValue(undefined);
  m.uploadReport.mockImplementation(async (_userId: string, filename: string) => filename);
  m.updateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the report name an evaluation stores", () => {
  it("is the name it uploaded, whatever time zone the user is in", async () => {
    // 02:00 UTC on 23 Dec is 21:00 on 22 Dec in New York: the two days differ.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T02:00:00Z") });
    m.getProfile.mockResolvedValue({
      location: { country: "United States", timezone: "America/New_York", visa_status: "citizen" },
    });

    const result = await evaluatePending("u1", { limit: 1, concurrency: 1 });

    expect(result).toMatchObject({ status: "done", evaluated: 1, errors: 0 });
    expect(m.uploadReport).toHaveBeenCalledTimes(1);
    expect(m.updateMany).toHaveBeenCalledTimes(1);
    const uploaded: string = m.uploadReport.mock.calls[0][1];
    const { reportName, reportUrl } = m.updateMany.mock.calls[0][0].data;

    expect(reportName).toBe(uploaded);
    expect(reportUrl).toBe(`https://minio.local/careerops/Reports/u1/${uploaded}`);
    // Reports are named for the UTC day (Ruling 1), not the user's.
    expect(uploaded).toBe("005-acme-corp-2026-12-23.md");
  });
});
