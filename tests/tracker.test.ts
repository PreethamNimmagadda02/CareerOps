import { Prisma } from "@prisma/client";
import { describe, expect, it, vi, beforeEach } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import type { EligibilityFacts } from "../src/lib/eligibility.js";
import { parseEvaluation } from "../src/lib/evaluation.js";
import { getProfile, type Profile } from "../src/lib/profile-store.js";
import { rescoreJobs } from "../src/lib/rescore.js";
import {
  getApplications,
  markJdUnreadable,
  rejudgeAfterEvaluate,
  rejudgeEligibility,
  rejudgeJobs,
  reportFilename,
  saveScore,
  writeReport,
} from "../src/lib/tracker.js";
import { refitJobs } from "../src/lib/fit-store.js";
import { db } from "../src/lib/db.js";

vi.mock("../src/lib/db.js", () => ({
  db: {
    application: {
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
    },
  },
}));

vi.mock("../src/lib/profile-store.js", () => ({ getProfile: vi.fn() }));
// Has its own tests (rescore.test.ts).
vi.mock("../src/lib/rescore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/rescore.js")>()),
  rescoreJobs: vi.fn(),
}));

// Has its own tests (fit-store.test.ts).
vi.mock("../src/lib/fit-store.js", () => ({ refitJobs: vi.fn() }));

vi.mock("../src/lib/minio.js", () => ({
  uploadReport: vi.fn().mockResolvedValue("001-acme-2026-06-16.md"),
}));

describe("reportFilename", () => {
  it("zero-pads the number and slugifies the company", () => {
    expect(reportFilename(7, "Acme Inc", "2026-06-16")).toBe("007-acme-inc-2026-06-16.md");
  });
});

// `nextReportNumber` is now a per-user atomic `UPDATE … RETURNING` against the
// User.reportSeq column. Its correctness (uniqueness + contiguity under
// concurrency, cross-tenant independence) is inherently a real-database
// property and can't be meaningfully asserted with a mock — it's covered in
// tests/e2e/postgres-tracker.e2e.ts against the live Postgres stack.

/** Facts with nothing in the posting that matters; tests override what they need. */
function factsWith(overrides: Partial<EligibilityFacts> = {}): EligibilityFacts {
  return {
    sponsorship: { value: "unknown", quote: null },
    workAuthorization: { value: [], quote: null },
    minYears: { value: null, quote: null },
    clearance: { value: false, quote: null },
    remoteScope: { value: "anywhere", quote: null },
    languages: { value: [], quote: null },
    ...overrides,
  };
}

describe("saveScore", () => {
  const INSIGHTS = {
    ...parseEvaluation(""),
    scoreNumeric: 3.8,
    recommendation: "APPLY_WITH_TWEAKS" as const,
    tldr: "Builds payment APIs.",
  };
  const save = (extra: Partial<Parameters<typeof saveScore>[2]> = {}) =>
    saveScore("app-1", "user-1", {
      score: "3.8",
      insights: INSIGHTS,
      eligibility: { facts: null, status: null },
      text: "The description the score was made from.",
      ...extra,
    });
  const written = () => vi.mocked(db.application.updateMany).mock.calls[0]![0]!;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as any);
  });

  it("stores the score, its insights and the description it was made from, for the owner's row", async () => {
    expect(await save()).toBe(true);
    expect(db.application.updateMany).toHaveBeenCalledTimes(1);
    expect(written().where).toEqual({ id: "app-1", userId: "user-1" });
    expect(written().data).toMatchObject({
      score: "3.8/5",
      scoreNumeric: 3.8,
      recommendation: "APPLY_WITH_TWEAKS",
      tldr: "Builds payment APIs.",
      evaluatedAt: expect.any(Date),
      scoredText: "The description the score was made from.",
      // A scored row's description was read, so any "couldn't read" marker goes.
      jdError: null,
    });
  });

  // A report there described an older score.
  it("takes away the report of an earlier score", async () => {
    await save();
    expect(written().data).toMatchObject({ reportName: "" });
  });

  it("returns false when the row is gone", async () => {
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 0 } as any);
    expect(await save()).toBe(false);
  });

  it("stores eligibility facts and status next to the insights", async () => {
    const facts = factsWith({ sponsorship: { value: "no", quote: "We cannot sponsor visas" } });
    await save({ eligibility: { facts, status: "check" } });
    expect(written().data).toMatchObject({ eligibility: facts, eligibilityStatus: "check" });
  });

  it("clears old facts when a re-score has no eligibility section", async () => {
    await save();
    expect(written().data).toMatchObject({
      eligibility: Prisma.DbNull,
      eligibilityStatus: null,
    });
  });
});

describe("rejudgeEligibility", () => {
  beforeEach(() => vi.clearAllMocks());

  it("re-judges stored facts against a changed profile", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([
      {
        id: "a",
        eligibility: factsWith({
          sponsorship: { value: "no", quote: "We cannot sponsor visas" },
        }),
        eligibilityStatus: "blocked",
      },
      {
        id: "b",
        eligibility: factsWith({ minYears: { value: 5, quote: "5+ years of experience" } }),
        eligibilityStatus: "check",
      },
      { id: "c", eligibility: { junk: 1 }, eligibilityStatus: "ok" },
    ] as any);
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as any);

    const changed = await rejudgeEligibility("user-1", {
      rights: { countries: ["US"], known: true },
      languages: [],
      home: ["US"],
    });

    expect(changed).toBe(1);
    expect(db.application.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1", eligibilityStatus: { not: null } } }),
    );
    expect(db.application.updateMany).toHaveBeenCalledOnce();
    expect(db.application.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", id: { in: ["a"] } },
      data: { eligibilityStatus: "ok" },
    });
  });

  it("judges each row where its job is", async () => {
    const onsiteCannotSponsor = factsWith({
      sponsorship: { value: "no", quote: "We cannot sponsor visas" },
      remoteScope: { value: "not_remote", quote: null },
    });
    vi.mocked(db.application.findMany).mockResolvedValue([
      {
        id: "blr",
        eligibility: onsiteCannotSponsor,
        eligibilityStatus: "check",
        location: "Bengaluru",
      },
      {
        id: "aus",
        eligibility: onsiteCannotSponsor,
        eligibilityStatus: "check",
        location: "Austin, TX",
      },
    ] as any);
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as any);

    const changed = await rejudgeEligibility("user-1", {
      rights: { countries: ["IN"], known: true },
      languages: [],
      home: ["IN"],
    });

    expect(changed).toBe(2);
    expect(db.application.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1", eligibilityStatus: { not: null } },
      select: { id: true, eligibility: true, eligibilityStatus: true, location: true },
    });
    expect(db.application.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", id: { in: ["aus"] } },
      data: { eligibilityStatus: "blocked" },
    });
    expect(db.application.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", id: { in: ["blr"] } },
      data: { eligibilityStatus: "ok" },
    });
  });
});

// FR3-I6: statuses stored during an evaluate run are re-judged against the profile as it is at the end.
describe("rejudgeJobs", () => {
  const profile = { location: { visa_status: "Indian citizen", country: "India" } } as never;
  const cv = { experience: [] } as unknown as CV;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.application.findMany).mockResolvedValue([]);
    vi.mocked(rescoreJobs).mockResolvedValue(0);
    vi.mocked(refitJobs).mockResolvedValue(0);
  });

  it("works out each job's fit again, after the scores", async () => {
    await rejudgeJobs("user-1", profile, cv);

    expect(vi.mocked(refitJobs).mock.calls).toEqual([["user-1"]]);
    expect(vi.mocked(refitJobs).mock.invocationCallOrder[0]).toBeGreaterThan(
      vi.mocked(rescoreJobs).mock.invocationCallOrder[0] as number,
    );
  });

  it("leaves the fit alone without a CV: there is nothing to compare a job with", async () => {
    await rejudgeJobs("user-1", profile, null);

    expect(refitJobs).not.toHaveBeenCalled();
  });

  it("does not fail when the fit can't be worked out, and logs the reason without profile data", async () => {
    vi.mocked(refitJobs).mockRejectedValueOnce(new Error("db down"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(rejudgeJobs("user-1", profile, cv)).resolves.toBeUndefined();

    expect(logged.mock.calls).toEqual([
      ["[fit] could not work out which jobs fit best for user user-1:", "db down"],
    ]);
    logged.mockRestore();
  });
});

describe("rejudgeAfterEvaluate", () => {
  const CANNOT_SPONSOR = factsWith({
    sponsorship: { value: "no", quote: "We cannot sponsor visas" },
  });
  const needsSponsorship = {
    location: { visa_status: "F-1 OPT", country: "United States" },
  } as unknown as Profile;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.application.findMany).mockResolvedValue([
      { id: "a", eligibility: CANNOT_SPONSOR, eligibilityStatus: "check" },
    ] as any);
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as any);
  });

  it("re-judges once against the profile read again", async () => {
    const read = vi.fn().mockResolvedValue(needsSponsorship);

    await rejudgeAfterEvaluate("user-1", null, read);

    expect(read).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledWith("user-1");
    expect(db.application.findMany).toHaveBeenCalledOnce();
    expect(db.application.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", id: { in: ["a"] } },
      data: { eligibilityStatus: "blocked" },
    });
  });

  it("judges with the languages of the CV the run read, when the profile lists none", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([
      {
        id: "a",
        eligibility: factsWith({ languages: { value: ["Hindi"], quote: "Hindi required" } }),
        eligibilityStatus: "check",
      },
    ] as any);
    const cv = { languages: [{ language: "Hindi", proficiency: "Native" }] } as unknown as CV;
    const citizen = { location: { visa_status: "Indian citizen", country: "India" } };

    await rejudgeAfterEvaluate("user-1", cv, vi.fn().mockResolvedValue(citizen));

    expect(db.application.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", id: { in: ["a"] } },
      data: { eligibilityStatus: "ok" },
    });
  });

  it("works the scores out again with a CV, and leaves them alone without one", async () => {
    const read = vi.fn().mockResolvedValue(needsSponsorship);
    await rejudgeAfterEvaluate("user-1", null, read);
    expect(rescoreJobs).not.toHaveBeenCalled();

    const cv = { languages: [], experience: [{ role: "Engineer", period: "2015 - 2020" }] };
    await rejudgeAfterEvaluate("user-1", cv as unknown as CV, read);
    expect(rescoreJobs).toHaveBeenCalledOnce();
    expect(vi.mocked(rescoreJobs).mock.calls[0]).toMatchObject(["user-1", { country: "US" }]);
  });

  it("reads the profile again by default", async () => {
    vi.mocked(getProfile).mockResolvedValue(needsSponsorship);

    await rejudgeAfterEvaluate("user-1", null);

    expect(getProfile).toHaveBeenCalledWith("user-1");
    expect(db.application.updateMany).toHaveBeenCalledOnce();
  });

  it("skips the re-judge, and says so, when the profile can't be found", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await rejudgeAfterEvaluate("user-1", null, vi.fn().mockResolvedValue(null));

    // Judged as an unknown need, every stored "blocked" would become "check".
    expect(db.application.findMany).not.toHaveBeenCalled();
    expect(db.application.updateMany).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]!.join(" ")).toContain("user-1");
    log.mockRestore();
  });

  it("logs a failure with the user id and the message only, and never throws", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(db.application.findMany).mockRejectedValue(new Error("db down"));

    await expect(
      rejudgeAfterEvaluate("user-9", null, vi.fn().mockResolvedValue(needsSponsorship)),
    ).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledOnce();
    const line = log.mock.calls[0]!.join(" ");
    expect(line).toContain("user-9");
    expect(line).toContain("db down");
    expect(line).not.toMatch(/F-1|India/);
    log.mockRestore();
  });

  it("logs a failed profile read the same way", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      rejudgeAfterEvaluate("user-9", null, vi.fn().mockRejectedValue(new Error("database down"))),
    ).resolves.toBeUndefined();

    expect(db.application.findMany).not.toHaveBeenCalled();
    expect(log.mock.calls[0]!.join(" ")).toContain("database down");
    log.mockRestore();
  });
});

describe("markJdUnreadable", () => {
  beforeEach(() => vi.clearAllMocks());

  it("leaves a row alone once the candidate has pasted its description", async () => {
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as any);

    await markJdUnreadable("app-1", "user-1", "the page couldn't be opened");

    expect(db.application.updateMany).toHaveBeenCalledWith({
      where: { id: "app-1", userId: "user-1", jdText: null },
      data: { jdError: "the page couldn't be opened" },
    });
  });
});

describe("writeReport", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uploads to MinIO and returns the filename", async () => {
    const { uploadReport } = await import("../src/lib/minio.js");
    const filename = await writeReport({
      userId: "user-1",
      num: 1,
      company: "Acme",
      role: "Engineer",
      url: "https://acme.com/jobs/1",
      evaluation: "Great fit.",
      providerLabel: "nvidia / gpt-oss-120b",
    });
    expect(filename).toMatch(/^001-acme-\d{4}-\d{2}-\d{2}\.md$/);
    expect(uploadReport).toHaveBeenCalledOnce();
  });
});

describe("getApplications", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says why a row's page couldn't be read", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([
      {
        id: "app-1",
        date: "2026-12-20",
        company: "Acme",
        role: "Engineer",
        score: "N/A",
        status: "Evaluated",
        reportName: "",
        url: "https://acme.com/jobs/1",
        jdText: null,
        jdError: "x",
      },
    ] as any);

    const rows = await getApplications("user-1");

    expect(db.application.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      orderBy: { createdAt: "asc" },
      // The text a score was made from is only for its report.
      omit: { scoredText: true },
    });
    expect(rows).toEqual([expect.objectContaining({ num: "app-1", jdText: null, jdError: "x" })]);
  });
});
