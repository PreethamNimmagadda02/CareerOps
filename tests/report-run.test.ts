import { APIUserAbortError } from "openai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Writing the reports of jobs that are already scored. The parsers, the prompt, the tracker and the
// queue of questions are the real ones; only the stores, the object store and the AI are stood in.

const m = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getCV: vi.fn(),
  loadCandidateContext: vi.fn(),
  callLLM: vi.fn(),
  getPostingJD: vi.fn(),
  uploadReport: vi.fn(),
  findFirst: vi.fn(),
  findMany: vi.fn(),
  updateMany: vi.fn(),
  queryRaw: vi.fn(),
  launch: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("playwright", () => ({ chromium: { launch: m.launch } }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: m.getProfile }));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: m.getCV }));
vi.mock("../src/lib/candidate-loader.js", () => ({
  loadCandidateContext: m.loadCandidateContext,
}));
vi.mock("../src/lib/llm.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/llm.js")>()),
  callLLM: m.callLLM,
}));
vi.mock("../src/lib/postings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/postings.js")>()),
  getPostingJD: m.getPostingJD,
}));
vi.mock("../src/lib/minio.js", () => ({
  uploadReport: m.uploadReport,
  reportObjectUrl: (userId: string, filename: string) =>
    `https://minio.local/careerops/Reports/${userId}/${filename}`,
}));
vi.mock("../src/lib/db.js", () => ({
  closeDb: vi.fn(),
  db: {
    application: { findFirst: m.findFirst, findMany: m.findMany, updateMany: m.updateMany },
    $queryRaw: m.queryRaw,
  },
}));

import { UNCHECKED_ELIGIBILITY_NOTE } from "../src/lib/eligibility.js";
import { parseEvaluation } from "../src/lib/evaluation.js";
import { writeBestReports, writeReportFor } from "../src/lib/report-run.js";

const JD =
  "Backend Engineer, Payments. What you will do: own the payments API end to end and mentor " +
  "two engineers. Requirements: 5+ years of experience with Go and Postgres, and strong skills " +
  "in distributed systems. Candidates must be authorized to work in the US without " +
  "sponsorship. Benefits: health, dental and a yearly learning budget.";
const FACTS = {
  sponsorship: { value: "no", quote: "must be authorized to work in the US without sponsorship" },
  workAuthorization: { value: ["United States"], quote: null },
  minYears: { value: 5, quote: "5+ years of experience" },
  clearance: { value: false, quote: null },
  remoteScope: { value: "not_remote", quote: null },
  languages: { value: [], quote: null },
};
const SCORED_AT = new Date("2026-12-23T01:00:00Z");

/** A scored row. Its ratings would give 4.2 today; the row says 3.9, and the row counts. */
const row = (extra: object = {}) => ({
  id: "app-1",
  company: "Acme Corp",
  role: "Backend Engineer",
  url: "https://jobs.test/acme",
  location: "Pune",
  jdText: null,
  scoredText: JD,
  score: "3.9/5",
  recommendation: "APPLY_WITH_TWEAKS",
  reportName: "",
  evaluatedAt: SCORED_AT,
  eligibility: FACTS,
  insights: {
    dimensions: [
      {
        key: "technical",
        label: "Skills match",
        score: 4,
        weight: 0.5,
        reason: "Go and Postgres.",
      },
      { key: "level", label: "Experience level", score: 5, weight: 0.278 },
      { key: "domain", label: "Role fit", score: 3.5, weight: 0.222 },
    ],
    gaps: [],
    limit: null,
    recommendationNote: "Strong on APIs.",
    inputs: {
      skills: { score: 4, reason: "Go and Postgres." },
      level: { score: 5 },
      role: { score: 3.5 },
      location: { score: 5 },
      yearsAsked: 5,
      pay: null,
      why: "Strong on APIs.",
    },
  },
  ...extra,
});
const ANSWER = [
  "## A) ROLE SUMMARY",
  "| Field | Value |",
  "|---|---|",
  "| Kind of work | Backend engineering |",
  "",
  "## B) CV MATCH",
  "Go: Strong",
  "",
  "## C) LEVEL & STRATEGY",
  "## D) COMPENSATION",
  "## E) CV PERSONALIZATION (Top 5 changes)",
  "## F) INTERVIEW PREP (Top 5 STAR stories)",
  "One story.",
].join("\n");
/** The file it stored, and the row it wrote. */
const stored = (): string => m.uploadReport.mock.calls[0]?.[2];
let lines: string[];

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", () => {
    throw new Error("network disabled in tests");
  });
  vi.stubEnv("NVIDIA_API_KEY", "test-key");
  vi.stubEnv("OPENCODE_API_KEY", undefined);
  vi.stubEnv("CAREER_OPS_PROVIDER", undefined);
  vi.stubEnv("CAREER_OPS_MODEL", undefined);
  lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    lines.push(...String(chunk).split("\n").slice(0, -1));
    return true;
  });
  // 02:00 UTC on 23 Dec is 21:00 on 22 Dec in New York: the two days differ.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T02:00:00Z") });
  m.getProfile.mockResolvedValue({
    location: { country: "United States", timezone: "America/New_York", visa_status: "citizen" },
  });
  m.getCV.mockResolvedValue({ summary: "Backend engineer", experience: [] });
  m.loadCandidateContext.mockResolvedValue({ cv: "# CV\nGo, Postgres", profileYml: "name: Test" });
  m.findFirst.mockResolvedValue(row());
  m.callLLM.mockResolvedValue(ANSWER);
  m.queryRaw.mockResolvedValue([{ reportSeq: 5 }]);
  m.updateMany.mockResolvedValue({ count: 1 });
  m.getPostingJD.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("writeReportFor", () => {
  it("stores the report with the facts and the score the job already has", async () => {
    expect(await writeReportFor("u1", "app-1")).toBe("written");
    expect(m.findFirst.mock.calls[0]?.[0].where).toEqual({ id: "app-1", userId: "u1" });

    const file = stored();
    expect(file).toMatch(
      /^# Evaluation: Acme Corp — Backend Engineer\n\n\*\*Date:\*\* 2026-12-23\n/,
    );
    expect(file).toContain("**URL:** https://jobs.test/acme\n**Provider:** nvidia / ");
    expect(file.match(/^## .+$/gm)).toEqual([
      "## A) ROLE SUMMARY",
      "## B) CV MATCH",
      "## C) LEVEL & STRATEGY",
      "## D) COMPENSATION",
      "## E) CV PERSONALIZATION (Top 5 changes)",
      "## F) INTERVIEW PREP (Top 5 STAR stories)",
      "## ELIGIBILITY",
      "## SCORE BREAKDOWN",
      "## RECOMMENDATION",
    ]);
    expect(file).toContain(
      'SPONSORSHIP: NO — "must be authorized to work in the US without sponsorship"',
    );
    expect(file).toContain('MIN_YEARS: 5 — "5+ years of experience"');
    expect(lines.join("\n")).toMatch(/\[#app-1\] report written in \d+ s/);
  });

  it("shows the score on the row, whatever its ratings would give today", async () => {
    await writeReportFor("u1", "app-1");
    expect(stored()).toContain("**OVERALL_SCORE: 3.9/5**");
    expect(parseEvaluation(stored())).toMatchObject({
      score: "3.9",
      recommendation: "APPLY_WITH_TWEAKS",
      recommendationNote: "Strong on APIs.",
    });
    // And the AI is told the same, so its advice goes with it.
    const { prompt } = m.callLLM.mock.calls[0]![0];
    expect(prompt).toContain("Verdict: APPLY WITH TWEAKS — Strong on APIs.");
    expect(prompt).toContain(JD);
    expect(prompt).toContain("Location as listed: Pune");
  });

  it("links the row to the file it stored, whatever time zone the user is in", async () => {
    await writeReportFor("u1", "app-1");
    const [userId, uploaded] = m.uploadReport.mock.calls[0]!;
    expect([userId, uploaded]).toEqual(["u1", "005-acme-corp-2026-12-23.md"]);
    expect(m.updateMany).toHaveBeenCalledWith({
      where: { id: "app-1", userId: "u1", reportName: "", evaluatedAt: SCORED_AT },
      data: {
        reportName: uploaded,
        reportUrl: `https://minio.local/careerops/Reports/u1/${uploaded}`,
        // The text was kept for this report only.
        scoredText: null,
      },
    });
  });

  it("says so when the job's facts couldn't be checked", async () => {
    m.findFirst.mockResolvedValue(row({ eligibility: null }));
    await writeReportFor("u1", "app-1");
    expect(stored()).toContain(`## ELIGIBILITY\n${UNCHECKED_ELIGIBILITY_NOTE}\n`);
  });

  it("drops a score or an eligibility section the AI added by itself", async () => {
    m.callLLM.mockResolvedValue(
      `${ANSWER}\n\n## ELIGIBILITY\nSPONSORSHIP: YES — "we sponsor"\n\n## SCORE BREAKDOWN\n` +
        "- Skills Match: 1/5 — made up\n**OVERALL_SCORE: 1.0/5**\n\n## RECOMMENDATION\nVERDICT: SKIP\n",
    );
    await writeReportFor("u1", "app-1");
    expect(stored()).toContain("One story.");
    expect(stored()).not.toMatch(/we sponsor|made up|1\.0\/5|VERDICT: SKIP/);
    expect(stored().match(/^## (?:ELIGIBILITY|SCORE BREAKDOWN|RECOMMENDATION)$/gm)).toHaveLength(3);
  });

  it("asks again for an answer that is no report, and stores nothing when none comes", async () => {
    m.callLLM.mockResolvedValue("");
    expect(await writeReportFor("u1", "app-1")).toBe("failed");
    expect(m.callLLM).toHaveBeenCalledTimes(3);
    expect(m.uploadReport).not.toHaveBeenCalled();
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("asks again when an answer never comes, before it gives up", async () => {
    vi.useRealTimers(); // only the clock is stopped so far
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      m.callLLM.mockImplementationOnce(
        ({ onceWithinMs }: { onceWithinMs: number }) =>
          new Promise((_, reject) =>
            setTimeout(() => reject(new APIUserAbortError()), onceWithinMs),
          ),
      );
      const outcome = writeReportFor("user-1", "app-1");
      await vi.waitFor(() => expect(m.callLLM).toHaveBeenCalled());
      await vi.runAllTimersAsync();
      expect(await outcome).toBe("written");
      expect(m.callLLM).toHaveBeenCalledTimes(2);
      // A slow answer is no lost one: reports have taken up to a minute.
      expect(m.callLLM.mock.calls[0]![0].onceWithinMs).toBeGreaterThanOrEqual(75_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails without storing a link when the file can't be stored", async () => {
    m.uploadReport.mockRejectedValue(new Error("MinIO unavailable"));
    expect(await writeReportFor("u1", "app-1")).toBe("failed");
    expect(m.updateMany).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("MinIO unavailable");
  });

  it("writes from the text the score came from, else the pasted one, else the posting's", async () => {
    const textUsed = async (job: object) => {
      m.callLLM.mockClear();
      m.findFirst.mockResolvedValue(row(job));
      await writeReportFor("u1", "app-1");
      return ["SCORED", "PASTED", "POSTED"].filter((word) =>
        m.callLLM.mock.calls[0]![0].prompt.includes(`${word} ${JD}`),
      );
    };
    m.getPostingJD.mockResolvedValue(`POSTED ${JD}`);
    const pasted = { jdText: `PASTED ${JD}` };
    expect(await textUsed({ scoredText: `SCORED ${JD}`, ...pasted })).toEqual(["SCORED"]);
    expect(await textUsed({ scoredText: null, ...pasted })).toEqual(["PASTED"]);
    expect(await textUsed({ scoredText: null })).toEqual(["POSTED"]);
    expect(m.getPostingJD).toHaveBeenCalledWith("https://jobs.test/acme");
  });

  it.each([
    ["no text anywhere", "no_text", { scoredText: null }],
    ["a stored page that is a sign-in wall", "no_text", { scoredText: null, wall: true }],
    ["a report already", "already", { reportName: "004-acme.md" }],
    ["no score", "not_scored", { score: "N/A", recommendation: null, insights: null }],
  ])("asks the AI nothing for a job with %s", async (_what, outcome, extra) => {
    if ("wall" in extra) m.getPostingJD.mockResolvedValue("Sign in to continue.");
    m.findFirst.mockResolvedValue(row(extra));
    expect(await writeReportFor("u1", "app-1")).toBe(outcome);
    expect(m.callLLM).not.toHaveBeenCalled();
    expect(m.uploadReport).not.toHaveBeenCalled();
    expect(m.launch).not.toHaveBeenCalled();
  });

  it("has nothing to write for a job that is gone", async () => {
    m.findFirst.mockResolvedValue(null);
    expect(await writeReportFor("u1", "app-1")).toBe("not_scored");
    expect(m.callLLM).not.toHaveBeenCalled();
  });

  it("doesn't save a report about an old score", async () => {
    m.updateMany.mockResolvedValue({ count: 0 }); // scored again meanwhile: evaluatedAt differs
    expect(await writeReportFor("u1", "app-1")).toBe("changed");
    expect(lines.join("\n")).toContain("[#app-1] report not saved");
  });
});

describe("writeBestReports", () => {
  beforeEach(() => {
    m.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }, { id: "c" }]);
    m.findFirst.mockImplementation(async ({ where }: { where: { id: string } }) =>
      row({ id: where.id, role: `Role ${where.id}` }),
    );
  });

  it("writes them for the best jobs still being weighed up, best first", async () => {
    expect(await writeBestReports("u1", { limit: 10 })).toEqual({ written: 3, failed: 0 });
    expect(m.findMany).toHaveBeenCalledWith({
      where: {
        userId: "u1",
        status: "Evaluated",
        reportName: "",
        recommendation: { in: ["APPLY_NOW", "APPLY_WITH_TWEAKS"] },
        scoreNumeric: { not: null },
      },
      orderBy: { scoreNumeric: "desc" },
      take: 10,
      select: { id: true },
    });
    // The same person for all of them.
    for (const read of [m.getProfile, m.getCV, m.loadCandidateContext]) {
      expect(read).toHaveBeenCalledTimes(1);
    }
  });

  it("goes on when one can't be written", async () => {
    m.callLLM.mockImplementation(async ({ prompt }: { prompt: string }) => {
      if (prompt.includes("Role b")) throw Object.assign(new Error("gone"), { status: 410 });
      return ANSWER;
    });
    expect(await writeBestReports("u1", { limit: 10 })).toEqual({ written: 2, failed: 1 });
  });

  it("asks for at most twelve at once", async () => {
    m.findMany.mockResolvedValue(Array.from({ length: 30 }, (_, i) => ({ id: `${i}` })));
    let going = 0;
    let most = 0;
    m.callLLM.mockImplementation(async () => {
      most = Math.max(most, ++going);
      await new Promise((resolve) => setTimeout(resolve, 1));
      going -= 1;
      return ANSWER;
    });
    await writeBestReports("u1", { limit: 30 });
    expect(most).toBe(12);
  });

  it("reads nothing about the person when there is nothing to write", async () => {
    m.findMany.mockResolvedValue([]);
    expect(await writeBestReports("u1", { limit: 10 })).toEqual({ written: 0, failed: 0 });
    expect(m.loadCandidateContext).not.toHaveBeenCalled();
  });
});
