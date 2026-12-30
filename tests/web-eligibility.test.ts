import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Importing the view module must not reach Postgres or the object store.
vi.mock("../src/lib/db.js", () => ({ db: {} }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: vi.fn() }));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: vi.fn() }));
vi.mock("../src/lib/tracker.js", () => ({ rejudgeJobs: vi.fn() }));

import { getCV } from "../src/lib/cv-store.js";
import { unknownEligibilityContext, type EligibilityFacts } from "../src/lib/eligibility.js";
import { languageCode } from "../src/lib/geo/languages.js";
import { getProfile } from "../src/lib/profile-store.js";
import { sponsorHistoryLine, type SponsorHistory } from "../src/lib/sponsorship.js";
import { rejudgeJobs } from "../src/lib/tracker.js";
import { rejudgeAfterProfileSave } from "../web/lib/eligibility-rejudge.ts";
import {
  blockedLast,
  isAppliedOrLater,
  isBlocked,
  isBlockedUnapplied,
} from "../web/lib/eligibility-sort.ts";
import { loadEligibilityContext, toEligibilityView } from "../web/lib/eligibility-view.ts";
import type { EligibilityView } from "../web/lib/types.ts";
import { prefillLanguages } from "../web/lib/work-rights-options.ts";

const QUOTE = "We are unable to sponsor work visas";

function facts(over: Partial<EligibilityFacts> = {}): EligibilityFacts {
  return {
    sponsorship: { value: "yes", quote: null },
    workAuthorization: { value: [], quote: null },
    minYears: { value: null, quote: null },
    clearance: { value: false, quote: null },
    remoteScope: { value: "anywhere", quote: null },
    languages: { value: [], quote: null },
    ...over,
  };
}

const CANNOT_SPONSOR = facts({ sponsorship: { value: "no", quote: QUOTE } });

const SPONSOR: SponsorHistory = {
  employerName: "STRIPE, INC.",
  fiscalYear: 2025,
  initialApprovals: 140,
  continuingApprovals: 300,
};

const NEEDS = { rights: { countries: [], known: true }, languages: [], home: ["IN"] };
const NO_NEED = { rights: { countries: ["IN"], known: true }, languages: [], home: ["IN"] };
const UNKNOWN = unknownEligibilityContext();

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("toEligibilityView", () => {
  it("judges stored facts against the current profile", () => {
    expect(toEligibilityView(CANNOT_SPONSOR, NEEDS, null, null)).toEqual({
      status: "blocked",
      reasons: [{ level: "blocked", text: "Can't sponsor visas", quote: QUOTE }],
      sponsorHistory: null,
    });

    const sameJobForSomeoneElse = toEligibilityView(CANNOT_SPONSOR, NO_NEED, null, null);
    expect(sameJobForSomeoneElse?.status).toBe("ok");
    expect(sameJobForSomeoneElse?.reasons).toEqual([]);
  });

  it("adds the USCIS line only for users who need sponsorship", () => {
    expect(toEligibilityView(facts(), NEEDS, null, SPONSOR)?.sponsorHistory).toBe(
      sponsorHistoryLine(SPONSOR),
    );
    expect(toEligibilityView(facts(), NO_NEED, null, SPONSOR)?.sponsorHistory).toBeNull();
    expect(toEligibilityView(facts(), UNKNOWN, null, SPONSOR)?.sponsorHistory).toBeNull();
  });

  it("shows the USCIS line before the job has eligibility facts", () => {
    expect(toEligibilityView(null, NEEDS, null, SPONSOR)).toEqual({
      status: null,
      reasons: [],
      sponsorHistory: sponsorHistoryLine(SPONSOR),
    });
  });

  it("returns null when there's nothing to say", () => {
    expect(toEligibilityView(null, NEEDS, null, null)).toBeNull();
    expect(toEligibilityView({ junk: 1 }, NEEDS, null, null)).toBeNull();
    // Facts that don't read back are treated as no facts, so the USCIS line still shows.
    expect(toEligibilityView({ junk: 1 }, NEEDS, null, SPONSOR)).toEqual({
      status: null,
      reasons: [],
      sponsorHistory: sponsorHistoryLine(SPONSOR),
    });
    // A user who doesn't need sponsorship gets no USCIS line, so nothing to show.
    expect(toEligibilityView(null, NO_NEED, null, SPONSOR)).toBeNull();
  });

  it("drops the internal reason kind from what the dashboard receives", () => {
    const view = toEligibilityView(
      facts({ clearance: { value: true, quote: "TS/SCI" } }),
      NEEDS,
      null,
      null,
    );
    expect(view?.reasons.every((reason) => !("kind" in reason))).toBe(true);
  });

  it("shows the sponsor line only for a job where the user needs a sponsor", () => {
    const onsite = facts({ remoteScope: { value: "not_remote", quote: null } });
    expect(toEligibilityView(onsite, NO_NEED, "Bengaluru", SPONSOR)?.sponsorHistory).toBeNull();
    expect(toEligibilityView(onsite, NO_NEED, "Austin, TX", SPONSOR)?.sponsorHistory).toBe(
      sponsorHistoryLine(SPONSOR),
    );
  });
});

describe("loadEligibilityContext", () => {
  it("loads the list even when the profile can't be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      loadEligibilityContext("u", () => Promise.reject(new Error("database down"))),
    ).resolves.toEqual(unknownEligibilityContext());

    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.join(" "))).toContain("database down");
  });

  it("knows the ways of working they chose, when they have a job search", async () => {
    const read = vi.fn().mockResolvedValue({ location: {}, matching: { work_setups: ["hybrid"] } });

    expect(await loadEligibilityContext("u", read)).toMatchObject({ setups: ["hybrid"] });
  });

  it("reads the visa need and country from the profile", async () => {
    const read = vi.fn().mockResolvedValue({
      location: { visa_status: "H-1B, needs sponsorship", country: "India" },
    });

    await expect(loadEligibilityContext("u", read)).resolves.toEqual({
      rights: { countries: [], known: true, unsaid: ["IN"] },
      languages: [],
      home: ["IN"],
    });
    expect(read).toHaveBeenCalledWith("u");
  });

  it("reads the stored profile when no reader is given", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      location: { visa_status: "US citizen", country: "United States" },
    } as never);

    await expect(loadEligibilityContext("u")).resolves.toEqual({
      rights: { countries: ["US"], known: true },
      languages: [],
      home: ["US"],
    });
    expect(getProfile).toHaveBeenCalledWith("u");
  });

  it("counts the years of work on the CV", async () => {
    vi.mocked(getProfile).mockResolvedValue({ location: { country: "Brazil" } } as never);
    const experience = [{ company: "Acme", role: "Engineer", period: "2012 – 2020" }];
    vi.mocked(getCV).mockResolvedValue({ experience } as never);
    expect((await loadEligibilityContext("u")).years).toBe(8);
  });

  describe("languages the profile doesn't list", () => {
    const CV = { languages: [{ language: "Português", proficiency: "Nativo" }] };
    const profile = (languages?: object[]) => ({
      location: { country: "Brazil" },
      candidate: { ...(languages ? { languages } : {}) },
    });

    it("reads the CV for them, once", async () => {
      vi.mocked(getProfile).mockResolvedValue(profile() as never);
      vi.mocked(getCV).mockResolvedValue(CV as never);

      const { languages } = await loadEligibilityContext("u");

      expect(languages).toEqual(["pt", "en"]);
      expect(vi.mocked(getCV).mock.calls).toEqual([["u"]]);
    });

    it("reads the same ones the profile page offers to save", async () => {
      vi.mocked(getProfile).mockResolvedValue(profile() as never);
      for (const listed of [
        ["Português (Nativo)", "Inglês"],
        ["English, Spanish / Français", "German (B2 or above)"],
        ["Hindi & Telugu", "None", "हिन्दी", "Mandarin Chinese; Cantonese"],
      ]) {
        const languages = listed.map((language) => ({ language, proficiency: "" }));
        vi.mocked(getCV).mockResolvedValue({ languages } as never);

        const offered = prefillLanguages(null, languages).map(({ name }) => languageCode(name));

        const read = (await loadEligibilityContext("u")).languages;
        expect(new Set(read)).toEqual(new Set([...offered, "en"]));
      }
    });

    it("prefers the languages the profile lists", async () => {
      vi.mocked(getProfile).mockResolvedValue(profile([{ name: "German" }]) as never);
      vi.mocked(getCV).mockResolvedValue(CV as never);
      expect((await loadEligibilityContext("u")).languages).toEqual(["de"]);
    });

    it("leaves the CV alone when there is no profile, or it can't be read", async () => {
      vi.mocked(getProfile).mockResolvedValue(null);
      expect(await loadEligibilityContext("u")).toEqual(unknownEligibilityContext());

      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(getProfile).mockRejectedValue(new Error("database down"));
      expect(await loadEligibilityContext("u")).toEqual(unknownEligibilityContext());

      expect(getCV).not.toHaveBeenCalled();
    });

    it("keeps the rest of the profile when the CV can't be read", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(getProfile).mockResolvedValue(profile() as never);
      vi.mocked(getCV).mockRejectedValue(new Error("database down"));

      const context = await loadEligibilityContext("u");

      expect(context).toMatchObject({ languages: [], home: ["BR"] });
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]?.join(" ")).toContain("database down");
    });
  });
});

describe("rejudgeAfterProfileSave", () => {
  const profile = {
    location: { visa_status: "needs sponsorship", country: "India" },
  } as never;

  it("re-judges the stored jobs against the saved profile", async () => {
    vi.mocked(rejudgeJobs).mockResolvedValue(undefined);

    await rejudgeAfterProfileSave("u", profile, null);

    expect(rejudgeJobs).toHaveBeenCalledWith("u", profile, null);
  });

  it("passes on the CV it is given: its years and languages count", async () => {
    const cv = { languages: [{ language: "Hindi, Telugu", proficiency: "Native" }] } as never;

    await rejudgeAfterProfileSave("u", profile, cv);

    expect(rejudgeJobs).toHaveBeenCalledWith("u", profile, cv);
  });

  it("skips the re-judge when the profile couldn't be read back, and says so", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await rejudgeAfterProfileSave("u", null, null);

    // Judging a missing profile as "unknown" would turn every blocked job into a "check" (E-D8).
    expect(rejudgeJobs).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("logs and carries on when the re-judge fails, without leaking profile data", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(rejudgeJobs).mockRejectedValue(new Error("db down"));

    await expect(rejudgeAfterProfileSave("user-9", profile, null)).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]?.join(" "));
    expect(line).toContain("user-9");
    expect(line).not.toMatch(/sponsorship|India/);
  });
});

describe("isBlocked", () => {
  const withStatus = (status: EligibilityView["status"]) => ({
    eligibility: { status, reasons: [], sponsorHistory: null },
  });

  it("spots blocked jobs", () => {
    expect(isBlocked(withStatus("blocked"))).toBe(true);
    expect(isBlocked(withStatus("check"))).toBe(false);
    expect(isBlocked(withStatus("ok"))).toBe(false);
    expect(isBlocked(withStatus(null))).toBe(false);
    expect(isBlocked({ eligibility: null })).toBe(false);
  });
});

describe("blockedLast", () => {
  const job = (name: string, status: EligibilityView["status"], normStatus = "evaluated") => ({
    name,
    normStatus,
    eligibility: { status, reasons: [], sponsorHistory: null },
  });

  it("moves blocked jobs below the rest without reordering others", () => {
    const blocked = job("blocked", "blocked");
    const ok = job("ok", "ok");
    const check = job("check", "check");

    const sorted = [blocked, ok, check].sort(blockedLast);

    expect(sorted.map((j) => j.name)).toEqual(["ok", "check", "blocked"]);
  });

  it("is 0 unless exactly one of the two is blocked", () => {
    const blocked = job("a", "blocked");
    expect(blockedLast(blocked, job("b", "blocked"))).toBe(0);
    expect(blockedLast(job("a", "ok"), job("b", "check"))).toBe(0);
    expect(blockedLast({ eligibility: null, normStatus: "evaluated" }, job("b", "ok"))).toBe(0);
    expect(blockedLast(blocked, job("b", "ok"))).toBeGreaterThan(0);
    expect(blockedLast(job("b", "ok"), blocked)).toBeLessThan(0);
  });

  // FR3-M9: a job already applied to is never sunk, whatever its eligibility.
  it("never sinks a blocked job the user has already applied to", () => {
    const appliedBlocked = job("applied-blocked", "blocked", "applied");
    const interviewBlocked = job("interview-blocked", "blocked", "interview");
    const ok = job("ok", "ok");
    const notApplied = job("blocked", "blocked");

    const sorted = [notApplied, appliedBlocked, ok, interviewBlocked].sort(blockedLast);

    expect(sorted.map((j) => j.name)).toEqual([
      "applied-blocked",
      "ok",
      "interview-blocked",
      "blocked",
    ]);
    expect(blockedLast(appliedBlocked, ok)).toBe(0);
  });
});

describe("isAppliedOrLater", () => {
  it.each(["applied", "responded", "interview", "offer"])(
    "%s is applied or later",
    (normStatus) => {
      expect(isAppliedOrLater({ normStatus })).toBe(true);
    },
  );

  it.each(["evaluated", "skip", "rejected", "discarded", ""])("%j is not", (normStatus) => {
    expect(isAppliedOrLater({ normStatus })).toBe(false);
  });
});

describe("isBlockedUnapplied", () => {
  const row = (status: EligibilityView["status"], normStatus: string) => ({
    normStatus,
    eligibility: { status, reasons: [], sponsorHistory: null },
  });

  it("is what 'Hide jobs I can't get' hides: blocked and not yet applied to", () => {
    expect(isBlockedUnapplied(row("blocked", "evaluated"))).toBe(true);
    expect(isBlockedUnapplied(row("blocked", "skip"))).toBe(true);
    for (const normStatus of ["applied", "responded", "interview", "offer"]) {
      expect(isBlockedUnapplied(row("blocked", normStatus)), normStatus).toBe(false);
    }
    expect(isBlockedUnapplied(row("check", "evaluated"))).toBe(false);
    expect(isBlockedUnapplied({ eligibility: null, normStatus: "evaluated" })).toBe(false);
  });
});
