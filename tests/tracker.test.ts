import { Prisma } from "@prisma/client";
import { describe, expect, it, vi, beforeEach } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import type { EligibilityFacts } from "../src/lib/eligibility.js";
import { getProfile, type Profile } from "../src/lib/profile-store.js";
import { rescoreJobs } from "../src/lib/rescore.js";
import {
  getApplications,
  markJdUnreadable,
  rejudgeAfterEvaluate,
  rejudgeEligibility,
  reportFilename,
  updateTracker,
  writeReport,
} from "../src/lib/tracker.js";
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

vi.mock("../src/lib/minio.js", () => ({
  uploadReport: vi.fn().mockResolvedValue("001-acme-2026-06-16.md"),
  reportObjectUrl: vi.fn(
    (userId: string, filename: string) =>
      `https://minio.local/careerops/Reports/${userId}/${filename}`,
  ),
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

describe("updateTracker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates score, report filename, and MinIO report URL for the owning user", async () => {
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as any);

    const ok = await updateTracker("app-1", "user-1", "3.8", 5, "Acme", "2026-06-16");

    expect(ok).toBe(true);
    expect(db.application.updateMany).toHaveBeenCalledWith({
      where: { id: "app-1", userId: "user-1" },
      data: {
        score: "3.8/5",
        reportName: "005-acme-2026-06-16.md",
        reportUrl: "https://minio.local/careerops/Reports/user-1/005-acme-2026-06-16.md",
        // A scored row's description was read, so any "couldn't read" marker goes.
        jdError: null,
        updatedAt: expect.any(Date),
      },
    });
  });

  it("returns false when no row matches the id + user", async () => {
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 0 } as any);

    const ok = await updateTracker("missing", "user-1", "1.0", 1, "X", "2026-06-16");
    expect(ok).toBe(false);
  });

  // FR3-M14: a failed write is logged, never silent.
  it("logs the application id and the error when the write fails, and returns false", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(db.application.updateMany).mockRejectedValue(new Error("connection reset"));

    const ok = await updateTracker("app-7", "user-1", "3.8", 5, "Acme", "2026-06-16");

    expect(ok).toBe(false);
    expect(log).toHaveBeenCalledOnce();
    const line = log.mock.calls[0]!.join(" ");
    expect(line).toContain("app-7");
    expect(line).toContain("connection reset");
    log.mockRestore();
  });
});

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

describe("updateTracker eligibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as any);
  });

  const written = () =>
    vi.mocked(db.application.updateMany).mock.calls[0]![0]!.data as Record<string, unknown>;

  it("stores eligibility facts and status next to the insights", async () => {
    const facts = factsWith({
      sponsorship: { value: "no", quote: "We cannot sponsor visas" },
    });

    await updateTracker("app-1", "user-1", "3.8", 5, "Acme", "2026-06-16", undefined, {
      facts,
      status: "check",
    });

    expect(written()).toMatchObject({ eligibility: facts, eligibilityStatus: "check" });
  });

  it("clears old facts when a re-score has no eligibility section", async () => {
    await updateTracker("app-1", "user-1", "3.8", 5, "Acme", "2026-06-16", undefined, {
      facts: null,
      status: null,
    });

    expect(written().eligibility).toBe(Prisma.DbNull);
    expect(written().eligibilityStatus).toBeNull();
  });

  it("leaves eligibility alone when none is given", async () => {
    await updateTracker("app-1", "user-1", "3.8", 5, "Acme", "2026-06-16");

    expect(written()).not.toHaveProperty("eligibility");
    expect(written()).not.toHaveProperty("eligibilityStatus");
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
        pdf: "❌",
        reportName: "",
        reportUrl: null,
        url: "https://acme.com/jobs/1",
        jdText: null,
        jdError: "x",
      },
    ] as any);

    const rows = await getApplications("user-1");

    expect(db.application.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(rows).toEqual([expect.objectContaining({ num: "app-1", jdText: null, jdError: "x" })]);
  });
});
