import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import type { Profile } from "../src/lib/profile-store.js";
import { TAILOR_ERRORS, type TailoredCv } from "../src/lib/tailor.js";
import { runRenderCv, runTailor, type RenderDeps, type TailorDeps } from "../src/lib/tailor-run.js";
import type { OwnedApplication } from "../src/lib/tailored-resume-store.js";
import { APP_ID, CV_FIXTURE, line, PROFILE_FIXTURE, USER_ID, VERIFIED } from "./fixtures/tailor.js";

// Every dependency is a stand-in: nothing here reaches Postgres, DynamoDB,
// object storage, a browser or an AI provider.

const FENCE = "`".repeat(3);

/** The Task 3 fixture, as the model would send it. */
const REPLY: TailoredCv = VERIFIED;

const APP: OwnedApplication = {
  id: APP_ID,
  company: "Acme",
  role: "Backend Engineer",
  score: "4.2/5",
  scoreNumeric: 4.2,
  url: "https://jobs.example.com/acme/1",
  jdText: null,
  reportName: "001-acme.md",
};

const REPORT =
  "## D) COMPENSATION\nx\n## E) CV PERSONALIZATION (Top 5 changes)\nLead with billing work\n## F) INTERVIEW PREP\ny";

/** CV_FIXTURE's "Cut payment failures by 30%…" with a number the CV doesn't have. */
const INVENTED = "Cut payment failures by 45% by adding retries and idempotency keys";

/** Words from the CV, the job description and the reply that must never reach a log line. */
const PRIVATE = /Initech|Globex|payment|billing|Python|Backend engineer|We use/i;

function fakeTailorDeps(overrides: Partial<TailorDeps> = {}): TailorDeps {
  return {
    loadApplication: vi.fn(async () => APP),
    loadCv: vi.fn(async () => CV_FIXTURE),
    loadJobDescription: vi.fn(async () => "We use Python."),
    loadReport: vi.fn(async () => REPORT),
    askModel: vi.fn(async () => JSON.stringify(REPLY)),
    saveDraft: vi.fn(async () => true),
    markFailed: vi.fn(),
    log: vi.fn(),
    ...overrides,
  };
}

/** What the run saved as the draft. */
function saved(deps: TailorDeps): TailoredCv {
  return vi.mocked(deps.saveDraft).mock.calls[0]?.[2] as TailoredCv;
}

function logged(deps: { log: TailorDeps["log"] }): string[] {
  return vi.mocked(deps.log).mock.calls.map((call) => call[0]);
}

describe("runTailor", () => {
  it("saves a verified draft from a fenced reply", async () => {
    const deps = fakeTailorDeps({
      askModel: async () => `${FENCE}json\n${JSON.stringify(REPLY)}\n${FENCE}`,
    });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({ ok: true });
    expect(saved(deps).experience.map((e) => e.source)).toEqual([0, 1]);
    expect(deps.saveDraft).toHaveBeenCalledWith(USER_ID, APP_ID, expect.anything());
    expect(deps.markFailed).not.toHaveBeenCalled();
  });

  it("loads the user's own application, CV and report", async () => {
    const deps = fakeTailorDeps();
    await runTailor(USER_ID, APP_ID, deps);
    expect(deps.loadApplication).toHaveBeenCalledWith(USER_ID, APP_ID);
    expect(deps.loadCv).toHaveBeenCalledWith(USER_ID);
    expect(deps.loadJobDescription).toHaveBeenCalledWith(APP);
    expect(deps.loadReport).toHaveBeenCalledWith(USER_ID, "001-acme.md");
  });

  it("passes section E of the report into the prompt", async () => {
    const deps = fakeTailorDeps();
    await runTailor(USER_ID, APP_ID, deps);
    const prompt = vi.mocked(deps.askModel).mock.calls[0]?.[0];
    expect(prompt).toContain("Lead with billing work");
    expect(prompt).not.toContain("INTERVIEW PREP");
    expect(prompt).toContain("JOB: Acme — Backend Engineer\n");
    expect(prompt).toContain("\n<<<JOB DESCRIPTION\nWe use Python.\nJOB DESCRIPTION>>>\n");
  });

  it("tailors without section E when the job has no report, or it can't be read", async () => {
    const noReport = fakeTailorDeps({ loadApplication: async () => ({ ...APP, reportName: "" }) });
    expect(await runTailor(USER_ID, APP_ID, noReport)).toEqual({ ok: true });
    expect(noReport.loadReport).not.toHaveBeenCalled();
    expect(vi.mocked(noReport.askModel).mock.calls[0]?.[0]).toMatch(/FIT CHECK.*\n\(none\)$/);

    const missing = fakeTailorDeps({ loadReport: async () => null });
    expect(await runTailor(USER_ID, APP_ID, missing)).toEqual({ ok: true });
    expect(vi.mocked(missing.askModel).mock.calls[0]?.[0]).toMatch(/\n\(none\)$/);

    const broken = fakeTailorDeps({
      loadReport: async () => {
        throw new Error("storage down");
      },
    });
    expect(await runTailor(USER_ID, APP_ID, broken)).toEqual({ ok: true });
    expect(vi.mocked(broken.askModel).mock.calls[0]?.[0]).toMatch(/\n\(none\)$/);
    expect(logged(broken)).toContain(
      `⚠️  Couldn't read the fit report for user ${USER_ID}, application ${APP_ID}: Error`,
    );
  });

  it("an invented number never reaches the saved draft", async () => {
    const reply: TailoredCv = {
      ...REPLY,
      experience: [
        { source: 0, highlights: [line(INVENTED, "experience[0].highlights[1]")] },
        REPLY.experience[1] as TailoredCv["experience"][number],
      ],
    };
    const deps = fakeTailorDeps({ askModel: async () => JSON.stringify(reply) });

    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({ ok: true });
    expect(saved(deps).experience[0]?.highlights[0]).toEqual({
      text: CV_FIXTURE.experience[0]?.highlights[1],
      source: "experience[0].highlights[1]",
      flags: ["reverted:number:45"],
    });
    expect(JSON.stringify(saved(deps))).not.toContain("45%");
    expect(logged(deps)).toContain("Reworded 1 line; put back 1");
  });

  it("never takes a flag from the model", async () => {
    const reply: TailoredCv = {
      ...REPLY,
      experience: [{ source: 0, highlights: [line(INVENTED, "experience[0].highlights[1]")] }],
    };
    (reply.experience[0]?.highlights[0] as { flags: string[] }).flags = ["yours"];
    const deps = fakeTailorDeps({ askModel: async () => JSON.stringify(reply) });

    await runTailor(USER_ID, APP_ID, deps);
    expect(saved(deps).experience[0]?.highlights[0]?.flags).toEqual(["reverted:number:45"]);
  });

  it("fails cleanly with a plain error on a fenced reply cut off mid-object", async () => {
    const deps = fakeTailorDeps({ askModel: async () => `${FENCE}json\n{"summary":{"text":"Back` });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.unreadable,
    });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.unreadable);
    expect(deps.saveDraft).not.toHaveBeenCalled();
  });

  it("asks once more when a reply can't be read, and saves the second one", async () => {
    const askModel = vi
      .fn<TailorDeps["askModel"]>()
      .mockResolvedValueOnce('{"summary":')
      .mockResolvedValueOnce(JSON.stringify(REPLY));
    const deps = fakeTailorDeps({ askModel });

    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({ ok: true });
    expect(askModel).toHaveBeenCalledTimes(2);
    expect(askModel.mock.calls[1]).toEqual(askModel.mock.calls[0]);
    expect(saved(deps).experience.map((e) => e.source)).toEqual([0, 1]);
    expect(deps.saveDraft).toHaveBeenCalledTimes(1);
    expect(deps.markFailed).not.toHaveBeenCalled();
    expect(logged(deps).join("\n")).not.toMatch(PRIVATE);
  });

  it("gives up after a second unreadable reply, and never asks twice for a readable one", async () => {
    const bad = fakeTailorDeps({ askModel: vi.fn(async () => "no JSON here") });
    expect((await runTailor(USER_ID, APP_ID, bad)).ok).toBe(false);
    expect(bad.askModel).toHaveBeenCalledTimes(2);
    expect(bad.markFailed).toHaveBeenCalledTimes(1);

    const good = fakeTailorDeps();
    await runTailor(USER_ID, APP_ID, good);
    expect(good.askModel).toHaveBeenCalledTimes(1);
  });

  it("logs only the shape of a reply it can't read, never its text", async () => {
    const raw = `${FENCE}json\n{"summary":{"text":"Backend engineer at Initech, billing in Python`;
    const deps = fakeTailorDeps({ askModel: async () => raw });

    await runTailor(USER_ID, APP_ID, deps);
    const shapeOfRaw = `AI reply couldn't be read (${raw.length} chars, fenced: yes, ends with "}": no)`;
    expect(logged(deps)).toEqual([shapeOfRaw, "Asking the AI once more.", shapeOfRaw]);

    const unfenced = '{"summary":{"text":"x"},"experience":"none"}';
    const shape = fakeTailorDeps({ askModel: async () => unfenced });
    expect(await runTailor(USER_ID, APP_ID, shape)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.unreadable,
    });
    expect(logged(shape)[0]).toBe(
      `AI reply couldn't be read (${unfenced.length} chars, fenced: no, ends with "}": yes)`,
    );
  });

  it("fails with a plain error when the AI call throws", async () => {
    const deps = fakeTailorDeps({
      askModel: async () => {
        throw new Error("429 rate limited");
      },
    });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.aiFailed,
    });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.aiFailed);
    expect(deps.saveDraft).not.toHaveBeenCalled();
    expect(logged(deps)).toEqual([
      `⚠️  The AI call failed for user ${USER_ID}, application ${APP_ID}: Error`,
    ]);
  });

  it("fails before calling the AI when the job description can't be read", async () => {
    for (const jd of [null, "", "   "]) {
      const deps = fakeTailorDeps({ loadJobDescription: async () => jd });
      expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({
        ok: false,
        error: TAILOR_ERRORS.noJobDescription,
      });
      expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.noJobDescription);
      expect(deps.askModel).not.toHaveBeenCalled();
    }
  });

  it("fails when the job is no longer the user's", async () => {
    const deps = fakeTailorDeps({ loadApplication: async () => null });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.noApplication,
    });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.noApplication);
    expect(deps.loadCv).not.toHaveBeenCalled();
    expect(deps.askModel).not.toHaveBeenCalled();
  });

  it("fails when there is no CV, or no job in it", async () => {
    const noCv = fakeTailorDeps({ loadCv: async () => null });
    expect(await runTailor(USER_ID, APP_ID, noCv)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.noCv,
    });
    expect(noCv.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.noCv);
    expect(noCv.loadJobDescription).not.toHaveBeenCalled();

    const noJobs = fakeTailorDeps({ loadCv: async () => ({ ...CV_FIXTURE, experience: [] }) });
    expect(await runTailor(USER_ID, APP_ID, noJobs)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.noExperience,
    });
    expect(noJobs.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.noExperience);
    expect(noJobs.askModel).not.toHaveBeenCalled();
  });

  it("fails closed on a partial CV instead of crashing", async () => {
    const partial = { experience: [CV_FIXTURE.experience[0]] } as unknown as CV;
    const deps = fakeTailorDeps({ loadCv: async () => partial });

    const outcome = await runTailor(USER_ID, APP_ID, deps);
    expect(outcome).toEqual({ ok: false, error: TAILOR_ERRORS.unknown });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.unknown);
    expect(deps.saveDraft).not.toHaveBeenCalled();
    expect(logged(deps)).toEqual([
      `⚠️  Tailoring failed for user ${USER_ID}, application ${APP_ID}: TypeError`,
    ]);
  });

  it("fails with the generic message when saving throws", async () => {
    const deps = fakeTailorDeps({
      saveDraft: vi.fn(async () => {
        throw new Error("connection reset; draft: Initech billing");
      }),
    });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.unknown,
    });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.unknown);
    expect(logged(deps).join("\n")).not.toMatch(PRIVATE);
  });

  it("leaves a row that moved on alone", async () => {
    const deps = fakeTailorDeps({ saveDraft: vi.fn(async () => false) });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.unknown,
    });
    expect(deps.markFailed).not.toHaveBeenCalled();
    expect(logged(deps)).toContain(
      "The résumé for this job changed while it was being tailored, so this draft wasn't saved.",
    );
  });

  it("still reports the failure when marking the row failed throws", async () => {
    const deps = fakeTailorDeps({
      loadApplication: async () => null,
      markFailed: vi.fn(async () => {
        throw new Error("db down");
      }),
    });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.noApplication,
    });
    expect(logged(deps)).toEqual([
      `⚠️  Couldn't mark the résumé failed for user ${USER_ID}, application ${APP_ID}: Error`,
    ]);
  });

  it("logs counts, never the CV, the job description or the reply", async () => {
    const deps = fakeTailorDeps();
    await runTailor(USER_ID, APP_ID, deps);
    expect(logged(deps)).toEqual(["Reworded 1 line; put back 0"]);
  });
});

// ─── render-cv ────────────────────────────────────────────────────────────────

const KEY = `cv/${USER_ID}/${APP_ID}.pdf`;

function row(draft: unknown, status = "rendering") {
  return { status, draft: draft as Prisma.JsonValue, createdAt: new Date("2026-12-10") };
}

function fakeRenderDeps(overrides: Partial<RenderDeps> = {}): RenderDeps {
  return {
    loadTailoredResume: vi.fn(async () => row(VERIFIED)),
    loadCv: vi.fn(async () => CV_FIXTURE),
    loadProfile: vi.fn(async () => PROFILE_FIXTURE),
    makePdf: vi.fn(async () => Buffer.from("%PDF")),
    uploadPdf: vi.fn(async () => KEY),
    markReady: vi.fn(async () => true),
    markFailed: vi.fn(),
    log: vi.fn(),
    ...overrides,
  };
}

/** The HTML the run asked to print. */
function html(deps: RenderDeps): string {
  return vi.mocked(deps.makePdf).mock.calls[0]?.[0] as string;
}

/** VERIFIED with its first job's only line set to `text`, flagged `flags`. */
function draftWith(text: string, flags: string[]): TailoredCv {
  return {
    ...VERIFIED,
    experience: [
      { source: 0, highlights: [line(text, "experience[0].highlights[1]", flags)] },
      VERIFIED.experience[1] as TailoredCv["experience"][number],
    ],
  };
}

describe("runRenderCv", () => {
  it("renders, stores under cv/<userId>/<applicationId>.pdf and marks ready", async () => {
    const deps = fakeRenderDeps();
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({ ok: true });
    expect(vi.mocked(deps.makePdf).mock.calls[0]?.[1]).toBe("letter");
    expect(html(deps)).toContain("Initech");
    expect(deps.loadTailoredResume).toHaveBeenCalledWith(USER_ID, APP_ID);
    expect(deps.uploadPdf).toHaveBeenCalledWith(USER_ID, APP_ID, Buffer.from("%PDF"));
    expect(deps.markReady).toHaveBeenCalledWith(USER_ID, APP_ID, `cv/${USER_ID}/${APP_ID}.pdf`);
    expect(deps.markFailed).not.toHaveBeenCalled();
    expect(logged(deps)).toEqual([]);
  });

  it("prints on A4 unless the profile says US or Canada", async () => {
    const india = fakeRenderDeps({
      loadProfile: async () => ({
        ...PROFILE_FIXTURE,
        location: { ...PROFILE_FIXTURE.location, country: "India" },
      }),
    });
    await runRenderCv(USER_ID, APP_ID, india);
    expect(vi.mocked(india.makePdf).mock.calls[0]?.[1]).toBe("a4");

    const { location: _location, ...older } = PROFILE_FIXTURE;
    const noLocation = fakeRenderDeps({
      loadProfile: async () => older as typeof PROFILE_FIXTURE,
    });
    expect(await runRenderCv(USER_ID, APP_ID, noLocation)).toEqual({ ok: true });
    expect(vi.mocked(noLocation.makePdf).mock.calls[0]?.[1]).toBe("a4");
  });

  describe("paper by the job's country", () => {
    const india = (): Profile => ({
      ...PROFILE_FIXTURE,
      location: { ...PROFILE_FIXTURE.location, country: "India" },
    });

    it("prints on the job's country's paper", async () => {
      const berlin = fakeRenderDeps({ loadJobLocation: async () => "Berlin, Germany" });
      expect(await runRenderCv(USER_ID, APP_ID, berlin)).toEqual({ ok: true });
      expect(vi.mocked(berlin.makePdf).mock.calls[0]?.[1]).toBe("a4");
      expect(html(berlin)).toContain("max-width: 210mm;");

      const toronto = fakeRenderDeps({
        loadProfile: async () => india(),
        loadJobLocation: async () => "Toronto, ON",
      });
      expect(await runRenderCv(USER_ID, APP_ID, toronto)).toEqual({ ok: true });
      expect(vi.mocked(toronto.makePdf).mock.calls[0]?.[1]).toBe("letter");
      expect(html(toronto)).toContain("max-width: 8.5in;");
    });

    it("asks for the location of this user's application", async () => {
      const loadJobLocation = vi.fn(async () => "Berlin, Germany");
      await runRenderCv(USER_ID, APP_ID, fakeRenderDeps({ loadJobLocation }));
      expect(loadJobLocation).toHaveBeenCalledWith(USER_ID, APP_ID);
    });

    it("uses the profile's paper when the job doesn't decide", async () => {
      for (const location of ["Remote", "", null]) {
        const deps = fakeRenderDeps({ loadJobLocation: async () => location });
        expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({ ok: true });
        expect(vi.mocked(deps.makePdf).mock.calls[0]?.[1], String(location)).toBe("letter");
      }
      const mixed = fakeRenderDeps({
        loadProfile: async () => india(),
        loadJobLocation: async () => "London, UK; New York, NY",
      });
      await runRenderCv(USER_ID, APP_ID, mixed);
      expect(vi.mocked(mixed.makePdf).mock.calls[0]?.[1]).toBe("a4");
    });

    it("reads a profile country written as a lower-case code", async () => {
      for (const country of ["ca", "Ca"]) {
        const deps = fakeRenderDeps({
          loadProfile: async () => ({
            ...PROFILE_FIXTURE,
            location: { ...PROFILE_FIXTURE.location, country },
          }),
          loadJobLocation: async () => "Remote",
        });
        expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({ ok: true });
        expect(vi.mocked(deps.makePdf).mock.calls[0]?.[1], country).toBe("letter");
      }
    });

    it("keeps a US user on Letter for a US job and for a location it can't read", async () => {
      for (const location of ["New York, NY", "Qzxv Wplk"]) {
        const deps = fakeRenderDeps({ loadJobLocation: async () => location });
        expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({ ok: true });
        expect(vi.mocked(deps.makePdf).mock.calls[0]?.[1], location).toBe("letter");
        expect(html(deps), location).toContain("max-width: 8.5in;");
      }
    });

    it("goes on when the job's location can't be read", async () => {
      const deps = fakeRenderDeps({
        loadJobLocation: vi.fn(async () => {
          throw new TypeError("db down");
        }),
      });
      expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({ ok: true });
      expect(vi.mocked(deps.makePdf).mock.calls[0]?.[1]).toBe("letter");
      expect(deps.markFailed).not.toHaveBeenCalled();
      const lines = logged(deps);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("Couldn't read the job's location");
      expect(lines[0]).toContain("TypeError");
      expect(lines.some((line) => line.includes("db down"))).toBe(false);
    });

    it("never logs the location it read", async () => {
      const deps = fakeRenderDeps({ loadJobLocation: async () => "Berlin, Germany" });
      await runRenderCv(USER_ID, APP_ID, deps);
      expect(logged(deps)).toEqual([]);
    });
  });

  it("never renders an unverified number unless the user typed it", async () => {
    const invented = fakeRenderDeps({
      loadTailoredResume: async () => row(draftWith(INVENTED, [])),
    });
    expect(await runRenderCv(USER_ID, APP_ID, invented)).toEqual({ ok: true });
    expect(html(invented)).not.toContain("failures by 45%");
    expect(html(invented)).toContain("failures by 30%");

    const yours = fakeRenderDeps({
      loadTailoredResume: async () => row(draftWith(INVENTED, ["yours"])),
    });
    expect(await runRenderCv(USER_ID, APP_ID, yours)).toEqual({ ok: true });
    expect(html(yours)).toContain("failures by 45%");
  });

  it("drops a stored flag the server never sets", async () => {
    const deps = fakeRenderDeps({
      loadTailoredResume: async () => row(draftWith(INVENTED, ["mine"])),
    });
    await runRenderCv(USER_ID, APP_ID, deps);
    expect(html(deps)).not.toContain("failures by 45%");
  });

  it("refuses a draft started before the CV changed", async () => {
    const deps = fakeRenderDeps({
      loadCv: async () => ({ ...CV_FIXTURE, updatedAt: "2026-12-11T00:00:00.000Z" }),
    });
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.cvChanged,
    });
    expect(deps.makePdf).not.toHaveBeenCalled();
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.cvChanged);
  });

  it("keeps the draft and reports a plain error when the PDF can't be made", async () => {
    const deps = fakeRenderDeps({
      makePdf: vi.fn(async () => {
        throw new Error("browserType.launch: Executable doesn't exist");
      }),
    });
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.pdfFailed,
    });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.pdfFailed);
    expect(deps.uploadPdf).not.toHaveBeenCalled();
    expect(deps.markReady).not.toHaveBeenCalled();
    expect(logged(deps)).toEqual([
      `⚠️  Printing the PDF failed for user ${USER_ID}, application ${APP_ID}: Error`,
    ]);
  });

  it("reports a plain error when the PDF can't be stored", async () => {
    const deps = fakeRenderDeps({
      uploadPdf: vi.fn(async () => {
        throw new Error("NoSuchBucket");
      }),
    });
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.saveFailed,
    });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.saveFailed);
    expect(deps.markReady).not.toHaveBeenCalled();
    expect(logged(deps)).toEqual([
      `⚠️  Storing the PDF failed for user ${USER_ID}, application ${APP_ID}: Error`,
    ]);
  });

  it("does nothing to a row that isn't waiting for a PDF", async () => {
    for (const found of [row(VERIFIED, "draft"), row(VERIFIED, "ready"), null]) {
      const deps = fakeRenderDeps({ loadTailoredResume: async () => found });
      expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
        ok: false,
        error: TAILOR_ERRORS.noDraft,
      });
      expect(deps.markFailed).not.toHaveBeenCalled();
      expect(deps.loadCv).not.toHaveBeenCalled();
      expect(deps.makePdf).not.toHaveBeenCalled();
    }
  });

  it("fails a rendering row whose draft is missing or unreadable", async () => {
    for (const draft of [null, "garbage", { summary: "x" }]) {
      const deps = fakeRenderDeps({ loadTailoredResume: async () => row(draft) });
      expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
        ok: false,
        error: TAILOR_ERRORS.noDraft,
      });
      expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.noDraft);
      expect(deps.makePdf).not.toHaveBeenCalled();
    }
  });

  it("fails when the CV or the profile is gone", async () => {
    const noCv = fakeRenderDeps({ loadCv: async () => null });
    expect(await runRenderCv(USER_ID, APP_ID, noCv)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.noCv,
    });
    expect(noCv.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.noCv);

    const noProfile = fakeRenderDeps({ loadProfile: async () => null });
    expect(await runRenderCv(USER_ID, APP_ID, noProfile)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.noProfile,
    });
    expect(noProfile.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.noProfile);
    expect(noProfile.makePdf).not.toHaveBeenCalled();
  });

  // Final review M9: the copy asks for a name, and a PDF with an empty name header is no use.
  it("fails with the profile message when the profile has no name", async () => {
    for (const candidate of [
      { ...PROFILE_FIXTURE.candidate, full_name: "" },
      { ...PROFILE_FIXTURE.candidate, full_name: "   " },
      undefined,
    ]) {
      const deps = fakeRenderDeps({
        loadProfile: async () => ({ ...PROFILE_FIXTURE, candidate }) as Profile,
      });
      expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
        ok: false,
        error: TAILOR_ERRORS.noProfile,
      });
      expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.noProfile);
      expect(deps.makePdf).not.toHaveBeenCalled();
    }
  });

  it("fails with the generic message when marking ready throws", async () => {
    const deps = fakeRenderDeps({
      markReady: vi.fn(async () => {
        throw new Error("transaction aborted");
      }),
    });
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.unknown,
    });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.unknown);
    expect(logged(deps)).toEqual([
      `⚠️  Making the PDF failed for user ${USER_ID}, application ${APP_ID}: Error`,
    ]);
  });

  it("fails closed on a partial CV instead of crashing", async () => {
    const partial = { experience: [CV_FIXTURE.experience[0]] } as unknown as CV;
    const deps = fakeRenderDeps({ loadCv: async () => partial });

    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.unknown,
    });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.unknown);
    expect(deps.makePdf).not.toHaveBeenCalled();
  });

  it("doesn't report success when the row moved on mid-render", async () => {
    const deps = fakeRenderDeps({ markReady: vi.fn(async () => false) });
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.unknown,
    });
    expect(deps.markFailed).not.toHaveBeenCalled();
    expect(logged(deps)).toEqual([
      "The résumé for this job changed while its PDF was being made, so it wasn't marked ready.",
    ]);
  });

  it("still reports the failure when marking the row failed throws", async () => {
    const deps = fakeRenderDeps({
      loadCv: async () => null,
      markFailed: vi.fn(async () => {
        throw new Error("db down");
      }),
    });
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.noCv,
    });
    expect(logged(deps)).toEqual([
      `⚠️  Couldn't mark the résumé failed for user ${USER_ID}, application ${APP_ID}: Error`,
    ]);
  });
});
