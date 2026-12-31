import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres or the object store.
vi.mock("../src/lib/db.js", () => ({
  db: { user: { findUnique: vi.fn(), update: vi.fn() } },
}));
vi.mock("../src/lib/alerts.js", () => ({ setAlertsEnabled: vi.fn() }));
vi.mock("../src/lib/jobs.js", () => ({ cancelBackgroundJobs: vi.fn() }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: vi.fn(), patchProfile: vi.fn() }));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: vi.fn(), patchCV: vi.fn() }));
vi.mock("../src/lib/tracker.js", () => ({ rejudgeJobs: vi.fn() }));
vi.mock("../src/lib/preference-fit.js", () => ({ removeMisfits: vi.fn() }));
// The routes import these through the web app's "@/" alias, which vitest doesn't
// resolve: the eligibility helper is the real one, the rest are stand-ins.
vi.mock("@/lib/account-data", () => import("../web/lib/account-data.ts"));
vi.mock("@/lib/eligibility-rejudge", () => import("../web/lib/eligibility-rejudge.ts"));
vi.mock("@/lib/home-location", () => import("../web/lib/home-location.ts"));
vi.mock("@/lib/misfit-removal", () => import("../web/lib/misfit-removal.ts"));
vi.mock("@/lib/request-body", () => import("../web/lib/request-body.ts"));
vi.mock("@/lib/server-error", () => import("../web/lib/server-error.ts"));
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn(), userStillExists: vi.fn() }));
vi.mock("@/lib/storage", () => ({ downloadResume: vi.fn() }));
vi.mock("@/lib/resume-extract", async () => ({
  UnreadableResumeError: (await import("../web/lib/resume-extract.ts")).UnreadableResumeError,
  extractResumeText: vi.fn(),
  structureResume: vi.fn(),
}));
vi.mock("@/lib/resume-merge", () => import("../web/lib/resume-merge.ts"));

import { db } from "../src/lib/db.js";
import { setAlertsEnabled } from "../src/lib/alerts.js";
import { cancelBackgroundJobs } from "../src/lib/jobs.js";
import { getCV, patchCV } from "../src/lib/cv-store.js";
import { getProfile, patchProfile } from "../src/lib/profile-store.js";
import {
  eligibilityContext,
  judgeEligibility,
  type EligibilityFacts,
} from "../src/lib/eligibility.js";
import { removeMisfits } from "../src/lib/preference-fit.js";
import { rejudgeJobs } from "../src/lib/tracker.js";
import { requireUserId, userStillExists } from "@/lib/session";
import { downloadResume } from "@/lib/storage";
import { extractResumeText, structureResume } from "@/lib/resume-extract";
import { normalizeExtraction, UnreadableResumeError } from "../web/lib/resume-extract.ts";
import { onboardingWorkSave, openWhere, profileWorkSave } from "../web/lib/work-save.ts";
import { GET, PATCH } from "../web/app/api/profile/route.ts";
import { POST as postExtract } from "../web/app/api/profile/resume/extract/route.ts";
import { ACTION_FAILED } from "../web/lib/your-data.ts";

const USER = "user-1";
const NEEDS_SPONSORSHIP = {
  location: { visa_status: "H-1B, needs sponsorship", country: "United States" },
};
const US_CITIZEN = { location: { visa_status: "US citizen", country: "United States" } };

/** Asks for the stored résumé to be read; with no body, as before there were modes. */
const extractResume = (body?: unknown) =>
  postExtract(
    new Request("http://localhost/api/profile/resume/extract", {
      method: "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );

function save(body: unknown) {
  return PATCH(
    new Request("http://localhost/api/profile", { method: "PATCH", body: JSON.stringify(body) }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue(USER);
  vi.mocked(userStillExists).mockResolvedValue(true);
  vi.mocked(db.user.findUnique).mockResolvedValue({
    id: USER,
    resumeKey: "resumes/u.pdf",
  } as never);
  vi.mocked(getCV).mockResolvedValue(null);
  vi.mocked(rejudgeJobs).mockResolvedValue(undefined);
  vi.mocked(removeMisfits).mockResolvedValue({ status: "ok", removed: 0, ruledOut: 0 });
  vi.mocked(cancelBackgroundJobs).mockResolvedValue(0);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PATCH /api/profile", () => {
  it("re-judges stored statuses against the profile it just saved", async () => {
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);

    const res = await save({ profile: { location: NEEDS_SPONSORSHIP.location } });

    expect(res.status).toBe(200);
    expect(patchProfile).toHaveBeenCalledTimes(1);
    // Read after the save, or it would judge the old profile.
    expect(patchProfile.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(getProfile).mock.invocationCallOrder[0] as number,
    );
    expect(rejudgeJobs).toHaveBeenCalledWith(USER, NEEDS_SPONSORSHIP, null);
    expect(patchProfile.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(rejudgeJobs).mock.invocationCallOrder[0] as number,
    );
  });

  it("re-judges with the CV read in the same request", async () => {
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);
    vi.mocked(getCV).mockResolvedValue({ languages: [{ language: "Telugu" }] } as never);

    await save({ profile: { location: NEEDS_SPONSORSHIP.location } });

    expect(rejudgeJobs).toHaveBeenCalledWith(
      USER,
      NEEDS_SPONSORSHIP,
      expect.objectContaining({ languages: [{ language: "Telugu" }] }),
    );
    expect(getCV).toHaveBeenCalledTimes(1);
  });

  it("re-judges when only the CV was saved: its years of work count in the scores", async () => {
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);
    vi.mocked(getCV).mockResolvedValue({ experience: [] } as never);

    await save({ cv: { experience: [] } });

    expect(rejudgeJobs).toHaveBeenCalledWith(USER, NEEDS_SPONSORSHIP, { experience: [] });
  });

  it("leaves the jobs alone when the save touched neither", async () => {
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);
    vi.mocked(db.user.update).mockResolvedValue({} as never);

    const res = await save({ name: "Priya" });

    expect(res.status).toBe(200);
    expect(patchProfile).not.toHaveBeenCalled();
    expect(rejudgeJobs).not.toHaveBeenCalled();
  });

  it("doesn't re-judge when the saved profile can't be read back, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getProfile).mockRejectedValue(new Error("database down"));

    const res = await save({ profile: { location: NEEDS_SPONSORSHIP.location } });

    // Judged as "unknown", every stored "blocked" would become "check" (E-D8).
    expect(res.status).toBe(200);
    expect(rejudgeJobs).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("still saves when the re-judge fails, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);
    vi.mocked(rejudgeJobs).mockRejectedValue(new Error("db down"));

    const res = await save({ profile: { location: NEEDS_SPONSORSHIP.location } });

    expect(res.status).toBe(200);
    expect((await res.json()).profile).toEqual(NEEDS_SPONSORSHIP);
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe("PATCH /api/profile and the jobs that no longer fit", () => {
  const MATCHING = { include_titles: ["backend engineer"], preferred_locations: ["Pune"] };

  it("deletes them when the roles or places wanted are saved, and says how many", async () => {
    const stored = { matching: MATCHING, location: { country: "India" } };
    vi.mocked(getProfile).mockResolvedValue(stored as never);
    vi.mocked(removeMisfits).mockResolvedValue({ status: "ok", removed: 12, ruledOut: 2 });

    const res = await save({ profile: { matching: MATCHING } });

    expect(res.status).toBe(200);
    expect((await res.json()).removedJobs).toBe(12);
    // Judged with the profile read back after the save, not the one before it.
    expect(removeMisfits).toHaveBeenCalledWith(USER, stored);
    expect(patchProfile.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(removeMisfits).mock.invocationCallOrder[0] as number,
    );
  });

  it("deletes them when where the user lives or may work is saved", async () => {
    vi.mocked(getProfile).mockResolvedValue(US_CITIZEN as never);
    await save({ profile: { location: US_CITIZEN.location } });
    expect(removeMisfits).toHaveBeenCalledTimes(1);
  });

  it("leaves the list alone for a save of anything else", async () => {
    vi.mocked(getProfile).mockResolvedValue(US_CITIZEN as never);
    for (const body of [
      { name: "Sam" },
      { profile: { candidate: { full_name: "Sam", phone: "1" } } },
      { cv: { summary: "Engineer" } },
      { alertsEnabled: true },
    ]) {
      const res = await save(body);
      expect((await res.json()).removedJobs, JSON.stringify(body)).toBe(0);
    }
    expect(removeMisfits).not.toHaveBeenCalled();
  });

  it("answers 0 when the preferences aren't ready, as nothing was deleted", async () => {
    vi.mocked(getProfile).mockResolvedValue({ matching: {} } as never);
    vi.mocked(removeMisfits).mockResolvedValue({ status: "not_ready" });
    const res = await save({ profile: { matching: {} } });
    expect((await res.json()).removedJobs).toBe(0);
  });

  it("still saves when the delete fails, and logs no profile data", async () => {
    vi.mocked(getProfile).mockResolvedValue({ matching: MATCHING } as never);
    vi.mocked(removeMisfits).mockRejectedValue(new Error("connection lost"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await save({ profile: { matching: MATCHING } });

    expect(res.status).toBe(200);
    expect((await res.json()).removedJobs).toBe(0);
    expect(logged.mock.calls).toEqual([
      [
        `[preferences] could not remove the jobs that no longer fit for user ${USER}:`,
        "connection lost",
      ],
    ]);
  });

  it("deletes nothing when the saved profile can't be read back", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getProfile).mockRejectedValue(new Error("down"));
    const res = await save({ profile: { matching: MATCHING } });
    expect((await res.json()).removedJobs).toBe(0);
    expect(removeMisfits).not.toHaveBeenCalled();
  });
});

describe("POST /api/profile/resume/extract and the jobs that no longer fit", () => {
  it("deletes none: what a résumé filled in hasn't been looked over yet", async () => {
    vi.mocked(downloadResume).mockResolvedValue(Buffer.from("pdf") as never);
    vi.mocked(extractResumeText).mockResolvedValue("Sam, Backend Engineer" as never);
    vi.mocked(structureResume).mockResolvedValue({
      profile: { candidate: { full_name: "Sam" }, target_roles: { primary: ["Backend Engineer"] } },
      cv: {},
    } as never);
    vi.mocked(getProfile).mockResolvedValue(null);

    await extractResume();

    expect(removeMisfits).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/profile work countries and languages", () => {
  it("cleans work countries and languages before saving", async () => {
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);

    const res = await save({
      profile: {
        location: { country: "India", work_countries: ["in", "XX"] },
        candidate: { languages: ["Deutsch", { name: "German" }, 5] },
      },
    });

    expect(res.status).toBe(200);
    expect(patchProfile).toHaveBeenCalledWith(USER, {
      location: { country: "India", work_countries: ["IN"] },
      candidate: { languages: [{ name: "Deutsch" }] },
    });
  });
});

describe("PATCH /api/profile salary", () => {
  it("cleans the salary before saving", async () => {
    vi.mocked(getProfile).mockResolvedValue(US_CITIZEN as never);

    const res = await save({
      profile: {
        compensation: {
          target_range: " note ",
          min_amount: 200000,
          max_amount: 150000,
          currency_code: "usd",
          period: "week",
        },
      },
    });

    expect(res.status).toBe(200);
    expect(patchProfile).toHaveBeenCalledWith(USER, {
      compensation: {
        target_range: "",
        min_amount: 150000,
        max_amount: 200000,
        currency_code: "USD",
      },
    });
  });

  describe("with work countries, languages and the salary in one save", () => {
    const stored = {
      candidate: { full_name: "A" },
      compensation: { target_range: "€70k", currency: "", location_flexibility: "" },
      location: { country: "Germany", city: "", timezone: "Europe/Berlin", visa_status: "Citizen" },
    };
    const edits = {
      salary: {
        value: { from: "70,000", to: "80k", currency: "EUR", period: "year" as const },
        changed: true,
      },
      where: {
        ...openWhere(stored),
        answers: { yes: ["DE", "FR"], no: ["US"] },
        changed: true,
      },
      languages: { value: [{ name: "German", level: "C1" }], changed: true, text: "" },
    };
    const forms = {
      "the profile page": () => profileWorkSave(stored, { ...edits, timezone: "Europe/Berlin" }),
      "the onboarding card": () => onboardingWorkSave(stored, edits, "Asia/Tokyo"),
    };

    it.each(Object.entries(forms))("keeps them all: %s", async (_form, build) => {
      vi.mocked(getProfile).mockResolvedValue(US_CITIZEN as never);
      const body = build();
      if (!body.ok) throw new Error(body.error);

      const res = await save({ profile: body.profile });

      expect(res.status).toBe(200);
      expect(patchProfile).toHaveBeenCalledTimes(1);
      expect(patchProfile).toHaveBeenCalledWith(
        USER,
        expect.objectContaining({
          compensation: {
            target_range: "",
            location_flexibility: "Citizen",
            currency: "EUR",
            min_amount: 70000,
            max_amount: 80000,
            currency_code: "EUR",
            period: "year",
          },
          location: expect.objectContaining({
            country: "Germany",
            timezone: "Europe/Berlin",
            visa_status: "",
            work_countries: ["FR", "DE"],
            sponsor_countries: ["US"],
          }),
          candidate: { full_name: "A", languages: [{ name: "German", level: "C1" }] },
        }),
      );
    });
  });
});

describe("GET /api/profile", () => {
  it("returns whether automatic matching is on", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue({ id: USER, alertsEnabled: false } as never);

    const res = await GET();

    expect(res.status).toBe(200);
    expect((await res.json()).user).toMatchObject({ alertsEnabled: false });
    expect(vi.mocked(db.user.findUnique).mock.calls[0][0]).toMatchObject({
      where: { id: USER },
      select: { alertsEnabled: true },
    });
  });
});

describe("PATCH /api/profile alertsEnabled", () => {
  it("switches automatic matching off before reading the user back", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue({ id: USER, alertsEnabled: false } as never);

    const res = await save({ alertsEnabled: false });

    expect(res.status).toBe(200);
    expect(setAlertsEnabled).toHaveBeenCalledTimes(1);
    expect(setAlertsEnabled).toHaveBeenCalledWith(USER, false);
    // The answer must carry the new value, so the write comes before the read.
    expect(vi.mocked(setAlertsEnabled).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(db.user.findUnique).mock.invocationCallOrder[0] as number,
    );
    expect((await res.json()).user).toMatchObject({ alertsEnabled: false });
    expect(vi.mocked(db.user.findUnique).mock.calls[0][0]).toMatchObject({
      select: { alertsEnabled: true },
    });
  });

  it("switches it back on", async () => {
    const res = await save({ alertsEnabled: true });

    expect(res.status).toBe(200);
    expect(setAlertsEnabled).toHaveBeenCalledWith(USER, true);
  });

  it("reads the user back with the same fields as GET", async () => {
    await GET();
    await save({ alertsEnabled: true });

    const [fromGet, fromPatch] = vi.mocked(db.user.findUnique).mock.calls;
    expect(fromPatch[0]).toEqual(fromGet[0]);
  });

  it("ignores a value that isn't true or false, and still answers", async () => {
    for (const alertsEnabled of ["no", 0, 1, null, {}]) {
      const res = await save({ alertsEnabled });
      expect(res.status).toBe(200);
    }

    expect(setAlertsEnabled).not.toHaveBeenCalled();
  });

  it("doesn't re-judge eligibility when only the switch changed", async () => {
    // A profile that reads back fine, so only the route's own check can skip the re-judge.
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);

    const res = await save({ alertsEnabled: false });

    expect(res.status).toBe(200);
    expect(patchProfile).not.toHaveBeenCalled();
    expect(rejudgeJobs).not.toHaveBeenCalled();
  });

  it("fails the save, in plain words, when the switch can't be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(setAlertsEnabled).mockRejectedValue(new Error("db down"));

    const res = await save({ alertsEnabled: false });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: ACTION_FAILED });
    // The switch is still on, so a refresh that is running may carry on.
    expect(cancelBackgroundJobs).not.toHaveBeenCalled();
  });

  it("stops the user's background refresh once the switch is saved off", async () => {
    vi.mocked(cancelBackgroundJobs).mockResolvedValue(1);

    const res = await save({ alertsEnabled: false });

    expect(res.status).toBe(200);
    expect(cancelBackgroundJobs).toHaveBeenCalledTimes(1);
    expect(cancelBackgroundJobs).toHaveBeenCalledWith(USER);
    expect(vi.mocked(setAlertsEnabled).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(cancelBackgroundJobs).mock.invocationCallOrder[0] as number,
    );
  });

  it("cancels nothing when the switch goes on", async () => {
    const res = await save({ alertsEnabled: true });

    expect(res.status).toBe(200);
    expect(cancelBackgroundJobs).not.toHaveBeenCalled();
  });

  it("cancels nothing for a value that isn't true or false, or a save without the switch", async () => {
    for (const body of [
      { alertsEnabled: "false" },
      { alertsEnabled: 0 },
      { alertsEnabled: null },
      { name: "Priya" },
    ]) {
      const res = await save(body);
      expect(res.status).toBe(200);
    }

    expect(cancelBackgroundJobs).not.toHaveBeenCalled();
  });

  it("still saves the switch when the refresh can't be canceled, and logs the user and the reason", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(cancelBackgroundJobs).mockRejectedValue(new Error("db down"));
    vi.mocked(db.user.findUnique).mockResolvedValue({ id: USER, alertsEnabled: false } as never);

    const res = await save({ alertsEnabled: false });

    // The switch is saved, and a queued refresh checks it before doing anything.
    expect(res.status).toBe(200);
    expect(setAlertsEnabled).toHaveBeenCalledWith(USER, false);
    expect((await res.json()).user).toMatchObject({ alertsEnabled: false });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0].join(" ")).toContain(USER);
    expect(log.mock.calls[0].join(" ")).toContain("db down");
  });
});

describe("POST /api/profile/resume/extract", () => {
  beforeEach(() => {
    vi.mocked(downloadResume).mockResolvedValue({ buffer: Buffer.from("pdf") } as never);
    vi.mocked(extractResumeText).mockResolvedValue("x".repeat(100));
    vi.mocked(structureResume).mockResolvedValue({ profile: {}, cv: {} } as never);
  });

  it("says what to do about a file nobody can open, and saves nothing", async () => {
    vi.mocked(extractResumeText).mockRejectedValue(new UnreadableResumeError("Save it again."));
    const res = await extractResume();
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "Save it again." });
    expect(structureResume).not.toHaveBeenCalled();
    expect(patchProfile).not.toHaveBeenCalled();
  });

  it("says what to do when the AI gives no answer, and saves nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(structureResume).mockRejectedValue(new Error("429 quota exceeded for key nv-1"));
    const res = await extractResume();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error:
        "We couldn't read this résumé just now. Try again in a minute, or fill in your profile by hand.",
    });
    expect(patchProfile).not.toHaveBeenCalled();
  });

  it("cleans the résumé's languages before saving them", async () => {
    vi.mocked(structureResume).mockResolvedValue({
      profile: {
        candidate: {
          languages: [
            { name: "German", level: "" },
            { name: "Deutsch", level: "" },
            { name: "English", level: "" },
          ],
        },
      },
      cv: {},
    } as never);
    vi.mocked(getProfile).mockResolvedValue(US_CITIZEN as never);

    const res = await extractResume();

    expect(res.status).toBe(200);
    expect(patchProfile).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        candidate: { languages: [{ name: "German" }, { name: "English" }] },
      }),
    );
  });

  it("cleans the salary before saving, and keeps the amounts already stored", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...US_CITIZEN,
      compensation: { target_range: "note", min_amount: 9, max_amount: 5, period: "decade" },
    } as never);

    const res = await extractResume();

    expect(res.status).toBe(200);
    expect(patchProfile).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        compensation: { target_range: "", min_amount: 5, max_amount: 9 },
      }),
    );
  });

  describe("work countries the résumé adds", () => {
    /**
     * What the model would read from a résumé that states this citizenship, as the route gets it.
     */
    const resumeSays = (citizenship: string[], location: Record<string, string> = {}) => {
      vi.mocked(structureResume).mockResolvedValue(
        normalizeExtraction({ profile: { location: { ...location, citizenship } } }),
      );
    };
    const savedCountries = () =>
      (
        vi.mocked(patchProfile).mock.calls[0]?.[1] as {
          location?: { work_countries?: string[] };
        }
      ).location?.work_countries;

    it.each([
      ["Green card holder"],
      ["US permanent resident"],
      ["Authorized to work in the US (EAD)"],
      ["US citizen"],
    ])("keeps the US for %j when the résumé names another country", async (visa_status) => {
      resumeSays(["Indian"]);
      vi.mocked(getProfile).mockResolvedValue({
        location: { country: "United States", visa_status },
      } as never);

      const res = await extractResume();

      expect(res.status).toBe(200);
      expect(savedCountries()).toEqual(["IN", "US"]);
    });

    it("adds only the résumé's countries for a work visa, which reaches none", async () => {
      resumeSays(["Indian"]);
      vi.mocked(getProfile).mockResolvedValue({
        location: { country: "United States", visa_status: "H-1B" },
      } as never);

      await extractResume();

      expect(savedCountries()).toEqual(["IN"]);
    });

    it("saves no countries for someone with no visa status when the résumé names none of theirs", async () => {
      resumeSays(["Indian"]);
      vi.mocked(getProfile).mockResolvedValue({ location: { country: "Brazil" } } as never);

      await extractResume();

      expect(savedCountries()).toBeUndefined();
    });

    it("saves the résumé's countries as they are when one is where they live", async () => {
      resumeSays(["Brazilian", "Indian"]);
      vi.mocked(getProfile).mockResolvedValue({ location: { country: "Brazil" } } as never);

      await extractResume();

      expect(savedCountries()).toEqual(["BR", "IN"]);
    });

    it.each(["fill", "replace", "restart"])(
      "leaves the user's own answers as they are, a yes list emptied by hand too: %s",
      async (mode) => {
        resumeSays(["Brazilian", "Indian"], { visa_status: "Indian citizen" });
        const answers = { work_countries: [], sponsor_countries: ["BR", "IN"] };
        vi.mocked(getProfile).mockResolvedValue({
          location: { country: "Brazil", ...answers },
        } as never);

        const res = await extractResume({ mode });

        expect(res.status).toBe(200);
        expect(vi.mocked(patchProfile).mock.calls[0]?.[1]).toMatchObject({ location: answers });
      },
    );

    describe("a US user who never stated a visa", () => {
      const BLANK_STATUS = { country: "United States", visa_status: "" };
      /** Onsite in Austin; the posting can't sponsor. */
      const CANT_SPONSOR: EligibilityFacts = {
        sponsorship: { value: "no", quote: "We cannot sponsor visas" },
        workAuthorization: { value: [], quote: null },
        minYears: { value: null, quote: null },
        clearance: { value: false, quote: null },
        remoteScope: { value: "not_remote", quote: null },
        languages: { value: [], quote: null },
      };
      /** How that posting reads for the profile as it is after the save. */
      const statusAfterSave = () => {
        const saved = vi.mocked(patchProfile).mock.calls[0]?.[1] as { location?: object };
        const profile = { location: { ...BLANK_STATUS, ...saved.location } };
        return judgeEligibility(CANT_SPONSOR, eligibilityContext(profile as never), "Austin, TX")
          .status;
      };

      it("saves no countries when the résumé names none of the places they live, so the job still reads check", async () => {
        resumeSays(["Indian"]);
        vi.mocked(getProfile).mockResolvedValue({ location: BLANK_STATUS } as never);

        await extractResume();

        expect(savedCountries()).toBeUndefined();
        expect(statusAfterSave()).toBe("check");
      });

      it("saves no countries for a status the reader can't use, either", async () => {
        resumeSays(["Indian citizen"]);
        vi.mocked(getProfile).mockResolvedValue({
          location: { ...BLANK_STATUS, visa_status: "Other" },
        } as never);

        await extractResume();

        expect(savedCountries()).toBeUndefined();
      });

      it.each([["American"], ["US citizen"]])(
        "saves the résumé's countries, and nothing more, when it says %j",
        async (citizenship) => {
          resumeSays([citizenship]);
          vi.mocked(getProfile).mockResolvedValue({ location: BLANK_STATUS } as never);

          await extractResume();

          expect(savedCountries()).toEqual(["US"]);
        },
      );
    });

    describe("with no profile yet, where they live is what the résumé says", () => {
      beforeEach(() => {
        vi.mocked(getProfile)
          .mockResolvedValueOnce(null)
          .mockResolvedValue(US_CITIZEN as never);
      });

      it.each([["India"], ["Bengaluru, India"]])(
        "saves the résumé's countries when its location is %j",
        async (country) => {
          resumeSays(["Indian"], { country });

          await extractResume();

          expect(savedCountries()).toEqual(["IN"]);
        },
      );

      it("saves no countries when its location is another country and it states no visa", async () => {
        resumeSays(["Indian"], { country: "United States" });

        await extractResume();

        expect(savedCountries()).toBeUndefined();
      });

      it("saves no countries when it says nothing about where they live", async () => {
        resumeSays(["Indian"]);

        await extractResume();

        expect(savedCountries()).toBeUndefined();
      });
    });

    it("lets the country they saved win over the résumé's, and so saves no countries", async () => {
      resumeSays(["Indian"], { country: "India" });
      vi.mocked(getProfile).mockResolvedValue({
        location: { country: "United States", visa_status: "" },
      } as never);

      await extractResume();

      expect(savedCountries()).toBeUndefined();
    });

    it("never touches a list the user already saved", async () => {
      resumeSays(["Indian"]);
      vi.mocked(getProfile).mockResolvedValue({
        location: { country: "United States", visa_status: "US citizen", work_countries: ["GB"] },
      } as never);

      await extractResume();

      expect(savedCountries()).toEqual(["GB"]);
    });

    it("saves an empty list, not the profile's own countries, when the résumé names none", async () => {
      resumeSays(["Martian"]);
      vi.mocked(getProfile).mockResolvedValue({
        location: { country: "United States", visa_status: "US citizen" },
      } as never);

      await extractResume();

      expect(savedCountries()).toEqual([]);
    });
  });

  it("re-judges stored statuses against the profile the résumé produced", async () => {
    // First read: what was there before. Second: what the résumé filled in.
    vi.mocked(getProfile)
      .mockResolvedValueOnce(US_CITIZEN as never)
      .mockResolvedValueOnce(NEEDS_SPONSORSHIP as never);

    const res = await extractResume();

    expect(res.status).toBe(200);
    expect(patchProfile).toHaveBeenCalledTimes(1);
    expect(patchCV).toHaveBeenCalledTimes(1);
    expect(vi.mocked(getProfile).mock.calls).toEqual([[USER], [USER]]);
    expect(rejudgeJobs).toHaveBeenCalledTimes(1);
    expect(rejudgeJobs).toHaveBeenCalledWith(USER, NEEDS_SPONSORSHIP, null);
  });

  it("re-judges with the languages of the résumé just read, when the profile lists none", async () => {
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);
    vi.mocked(getCV).mockResolvedValue({ languages: [{ language: "Telugu" }] } as never);

    await extractResume();

    expect(rejudgeJobs).toHaveBeenCalledWith(
      USER,
      NEEDS_SPONSORSHIP,
      expect.objectContaining({ languages: [{ language: "Telugu" }] }),
    );
  });

  it("doesn't re-judge when the profile can't be read back, and still answers", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getProfile)
      .mockResolvedValueOnce(US_CITIZEN as never)
      .mockRejectedValueOnce(new Error("database down"));

    const res = await extractResume();

    expect(res.status).toBe(200);
    expect(rejudgeJobs).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("still answers when the re-judge fails, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getProfile).mockResolvedValue(NEEDS_SPONSORSHIP as never);
    vi.mocked(rejudgeJobs).mockRejectedValue(new Error("db down"));

    const res = await extractResume();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, profile: NEEDS_SPONSORSHIP });
    expect(log).toHaveBeenCalledTimes(1);
  });

  describe("a résumé uploaded over saved details", () => {
    const SAVED_CV = {
      summary: "Old summary",
      skills: [{ category: "BI", items: ["Tableau"] }],
      experience: [{ company: "Old Co", role: "Analyst" }],
      projects: [{ name: "Old project" }],
      certifications: [],
    };
    const SAVED_PROFILE = {
      ...US_CITIZEN,
      candidate: { full_name: "Old Name" },
      matching: { include_titles: ["Analyst"], preferred_locations: ["Austin"] },
    };
    const NEW = normalizeExtraction({
      profile: {
        candidate: { full_name: "New Name" },
        target_roles: { primary: ["Backend Engineer"] },
      },
      cv: {
        summary: "New summary",
        skills: [{ category: "Languages", items: ["Go"] }],
        experience: [{ company: "New Co", role: "Engineer" }],
        certifications: [{ name: "CKA" }],
      },
    });
    const sent = () => ({
      profile: vi.mocked(patchProfile).mock.calls[0]?.[1] as Record<string, unknown>,
      cv: vi.mocked(patchCV).mock.calls[0]?.[1],
    });
    beforeEach(() => {
      vi.mocked(getProfile).mockResolvedValue(SAVED_PROFILE as never);
      vi.mocked(getCV).mockResolvedValue(SAVED_CV as never);
      vi.mocked(structureResume).mockResolvedValue(NEW);
    });

    it("only fills what is empty when no mode is asked for", async () => {
      expect((await extractResume()).status).toBe(200);
      expect(sent().cv).toMatchObject({ ...SAVED_CV, certifications: NEW.cv.certifications });
      expect(sent().profile).toMatchObject(SAVED_PROFILE);
    });

    it("saves the new résumé's details when asked to replace, and keeps the job preferences", async () => {
      expect((await extractResume({ mode: "replace" })).status).toBe(200);
      expect(sent().cv).toEqual(NEW.cv);
      expect(sent().profile).toMatchObject({
        candidate: { full_name: "New Name" },
        matching: SAVED_PROFILE.matching,
        location: US_CITIZEN.location,
      });
    });

    it("moves the home with the new résumé's address, and keeps what an older visa status said", async () => {
      vi.mocked(getProfile).mockResolvedValue({
        ...SAVED_PROFILE,
        candidate: { full_name: "Old Name", location: "Pune, India" },
        location: { country: "India", city: "Pune", visa_status: "Citizen" },
      } as never);
      vi.mocked(structureResume).mockResolvedValue(
        normalizeExtraction({
          profile: {
            candidate: { location: "Berlin, Germany" },
            location: { country: "Germany", city: "Berlin", citizenship: ["German"] },
          },
          cv: { skills: [{ category: "Languages", items: ["Go"] }] },
        }),
      );
      expect((await extractResume({ mode: "replace" })).status).toBe(200);
      expect(sent().profile).toMatchObject({
        candidate: { location: "Berlin, Germany" },
        // They'd work in Austin too, and a citizen of India needs a sponsor there.
        location: {
          country: "Germany",
          city: "Berlin",
          work_countries: ["IN"],
          sponsor_countries: ["US"],
        },
      });
    });

    it("replaces nothing with a résumé that no CV entry could be read from", async () => {
      vi.mocked(structureResume).mockResolvedValue(
        normalizeExtraction({ profile: { candidate: { full_name: "New Name" } }, cv: {} }),
      );
      for (const mode of ["replace", "restart"]) {
        const res = await extractResume({ mode });
        expect(res.status).toBe(422);
        expect((await res.json()).error).toMatch(/nothing was replaced/);
      }
      expect(patchProfile).not.toHaveBeenCalled();
      expect(patchCV).not.toHaveBeenCalled();
    });

    it("refuses a mode it doesn't know before it reads the résumé", async () => {
      expect((await extractResume({ mode: "everything" })).status).toBe(400);
      expect(structureResume).not.toHaveBeenCalled();
    });

    it("says whether anything changed", async () => {
      expect(await (await extractResume({ mode: "fill" })).json()).toMatchObject({
        changed: false,
      });
      vi.mocked(getCV)
        .mockResolvedValueOnce({ ...SAVED_CV, updatedAt: "2026-12-27T10:00:00.000Z" } as never)
        .mockResolvedValueOnce({ ...NEW.cv, updatedAt: "2026-12-27T11:00:00.000Z" } as never);
      expect(await (await extractResume({ mode: "replace" })).json()).toMatchObject({
        changed: true,
      });
    });
  });

  it("writes nothing when the account was deleted while the résumé was being read", async () => {
    // The AI call runs for seconds; a delete can finish meanwhile. The update commands would
    // create PROFILE#<id> and CV#<id> again, and nothing would ever delete them.
    vi.mocked(getProfile).mockResolvedValue(US_CITIZEN as never);
    vi.mocked(userStillExists).mockResolvedValue(false);

    const res = await extractResume();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(userStillExists).toHaveBeenCalledWith(USER);
    expect(structureResume).toHaveBeenCalledTimes(1);
    expect(patchProfile).not.toHaveBeenCalled();
    expect(patchCV).not.toHaveBeenCalled();
    expect(rejudgeJobs).not.toHaveBeenCalled();
  });

  it("checks the user again after the AI call, right before it writes", async () => {
    vi.mocked(getProfile).mockResolvedValue(US_CITIZEN as never);

    await extractResume();

    const order = (fn: unknown) =>
      (fn as { mock: { invocationCallOrder: number[] } }).mock.invocationCallOrder;
    expect(userStillExists).toHaveBeenCalledTimes(1);
    expect(order(structureResume)[0]).toBeLessThan(order(userStillExists)[0]);
    expect(order(userStillExists)[0]).toBeLessThan(order(patchProfile)[0]);
    expect(order(userStillExists)[0]).toBeLessThan(order(patchCV)[0]);
  });
});
