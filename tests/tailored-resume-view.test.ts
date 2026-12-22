import { describe, expect, it } from "vitest";

import { TAILOR_ERRORS } from "../src/lib/tailor.js";
import {
  buildTailoredView,
  cvPdfFilename,
  tailorPreconditions,
} from "../web/lib/tailored-resume.ts";
import { CV_FIXTURE, line, VERIFIED } from "./fixtures/tailor.js";

type Row = NonNullable<Parameters<typeof buildTailoredView>[0]>;

function row(overrides: Partial<Row> = {}): Row {
  return {
    status: "draft",
    draft: VERIFIED as unknown as Row["draft"],
    error: null,
    pdfKey: null,
    createdAt: new Date("2026-12-10"),
    ...overrides,
  };
}

describe("buildTailoredView", () => {
  it("shows status none when nothing has been tailored", () => {
    expect(buildTailoredView(null, CV_FIXTURE)).toEqual({
      status: "none",
      error: null,
      draft: null,
      originals: {},
      jobs: [],
      hasPdf: false,
      cvChanged: false,
    });
  });

  it("lists the CV text for each source and each job's header from the CV", () => {
    const v = buildTailoredView(row({ draft: VERIFIED as unknown as Row["draft"] }), CV_FIXTURE);
    expect(v.originals["experience[0].highlights[1]"]).toBe(CV_FIXTURE.experience[0].highlights[1]);
    expect(v.jobs[0]).toEqual({
      source: 0,
      company: "Initech",
      role: "Senior Software Engineer",
      period: "2021 – Present",
    });
  });

  it("gives every source in the draft its CV text, and one header per entry in draft order", () => {
    const v = buildTailoredView(row(), CV_FIXTURE);
    expect(v.originals).toEqual({
      summary: CV_FIXTURE.summary,
      "experience[0].highlights[1]": CV_FIXTURE.experience[0].highlights[1],
      "experience[0].highlights[0]": CV_FIXTURE.experience[0].highlights[0],
      "experience[1].highlights[0]": CV_FIXTURE.experience[1].highlights[0],
    });
    expect(v.jobs.map((j) => j.source)).toEqual([0, 1]);
    expect(v.jobs[1]).toEqual({
      source: 1,
      company: "Globex",
      role: "Software Engineer",
      period: "2018 – 2021",
    });
  });

  // P5-K4: the stored draft is read with readStoredDraft, so the badges survive.
  it("keeps the badges the server stored", () => {
    expect(
      buildTailoredView(row({ draft: VERIFIED as unknown as Row["draft"] }), CV_FIXTURE).draft
        ?.summary.flags,
    ).toEqual(["rewritten"]);
  });

  it("keeps the user's own lines marked as theirs and drops flags the server never sets", () => {
    const stored = {
      ...VERIFIED,
      experience: [
        {
          source: 0,
          highlights: [
            line("Led a team of 4 engineers", "experience[0].highlights[0]", ["yours"]),
            line(CV_FIXTURE.experience[0].highlights[1], "experience[0].highlights[1]", [
              "approved",
            ]),
          ],
        },
      ],
    };
    const v = buildTailoredView(row({ draft: stored as unknown as Row["draft"] }), CV_FIXTURE);
    expect(v.draft?.experience[0].highlights.map((l) => l.flags)).toEqual([["yours"], []]);
  });

  it("shows a stored draft as stored: it isn't checked again", () => {
    // A put-back line holds its CV text. Checking it again would find nothing wrong and clear
    // the "Put back" badge, so the user would no longer see why the line was put back.
    const putBack = line(CV_FIXTURE.experience[0].highlights[1], "experience[0].highlights[1]", [
      "reverted:number:45%",
    ]);
    const stored = { ...VERIFIED, experience: [{ source: 0, highlights: [putBack] }] };
    const v = buildTailoredView(row({ draft: stored as unknown as Row["draft"] }), CV_FIXTURE);
    expect(v.draft?.experience).toEqual([{ source: 0, highlights: [putBack] }]);
  });

  it("has no draft while drafting, and no originals or headers without one", () => {
    const v = buildTailoredView(row({ status: "drafting", draft: null }), CV_FIXTURE);
    expect(v).toMatchObject({ status: "drafting", draft: null, originals: {}, jobs: [] });
  });

  it("passes the stored error through", () => {
    const v = buildTailoredView(row({ status: "failed", error: TAILOR_ERRORS.stuck }), CV_FIXTURE);
    expect(v).toMatchObject({ status: "failed", error: TAILOR_ERRORS.stuck });
  });

  it("shows a status it doesn't know as failed", () => {
    const v = buildTailoredView(row({ status: "exploded", error: null }), CV_FIXTURE);
    expect(v).toMatchObject({ status: "failed", error: TAILOR_ERRORS.unknown });
  });

  it("says the CV changed when it was saved after the draft started", () => {
    expect(
      buildTailoredView(row({ createdAt: new Date("2026-11-30") }), CV_FIXTURE).cvChanged,
    ).toBe(true);
    expect(
      buildTailoredView(row({ createdAt: new Date("2026-12-02") }), CV_FIXTURE).cvChanged,
    ).toBe(false);
  });

  it("leaves blank text and headers where the CV is gone", () => {
    const v = buildTailoredView(row(), null);
    expect(v.originals.summary).toBe("");
    expect(v.jobs[0]).toEqual({ source: 0, company: "", role: "", period: "" });
    expect(v.cvChanged).toBe(false);
  });

  // P5-T8pdfget: the PDF downloads only from a ready row, so only a ready row has one.
  it("has a PDF once a key is stored on a ready résumé", () => {
    expect(
      buildTailoredView(row({ status: "ready", pdfKey: "cv/u/a.pdf" }), CV_FIXTURE).hasPdf,
    ).toBe(true);
  });

  it("has no PDF to download after the user edits a ready résumé", () => {
    // Editing sends the row back to draft; the old key stays, but its PDF no longer matches.
    for (const status of ["draft", "rendering", "failed", "drafting"]) {
      expect(buildTailoredView(row({ status, pdfKey: "cv/u/a.pdf" }), CV_FIXTURE).hasPdf).toBe(
        false,
      );
    }
    expect(buildTailoredView(row({ status: "ready", pdfKey: null }), CV_FIXTURE).hasPdf).toBe(
      false,
    );
  });
});

describe("tailorPreconditions", () => {
  it("only tailors scored jobs for users with a CV that has a job in it", () => {
    expect(tailorPreconditions({ score: "N/A", scoreNumeric: null }, CV_FIXTURE)).toBe(
      TAILOR_ERRORS.notScored,
    );
    expect(tailorPreconditions({ score: "4.2/5", scoreNumeric: null }, null)).toBe(
      TAILOR_ERRORS.noCv,
    );
    expect(
      tailorPreconditions({ score: "N/A", scoreNumeric: 4.2 }, { ...CV_FIXTURE, experience: [] }),
    ).toBe(TAILOR_ERRORS.noExperience);
    expect(tailorPreconditions({ score: "4.2/5", scoreNumeric: 4.2 }, CV_FIXTURE)).toBeNull();
  });

  // P5-D14: the dashboard shows the Tailor button when `Application.score !== null`, which is
  // `scoreNumeric ?? /(\d+\.?\d*)\/5/` (web/lib/tracker.ts). The API uses the same rule, so the
  // button never shows for a job the API then refuses.
  it.each([
    ["4.2/5", true],
    ["4/5", true],
    ["3.5/5 (re-scored)", true],
    ["N/A", false],
    ["N/A/5", false],
    ["", false],
    ["/5", false],
  ])("treats the score cell %j as scored: %s, as the dashboard does", (score, scored) => {
    const problem = tailorPreconditions({ score, scoreNumeric: null }, CV_FIXTURE);
    expect(problem).toBe(scored ? null : TAILOR_ERRORS.notScored);
  });
});

describe("cvPdfFilename", () => {
  it("names the download after the company", () => {
    expect(cvPdfFilename("Acme Corp")).toBe("resume-acme-corp.pdf");
    expect(cvPdfFilename("")).toBe("resume.pdf");
  });

  it("keeps only letters, digits and dashes, so the name can't break the header", () => {
    expect(cvPdfFilename('Evil"; filename="x.exe')).toBe("resume-evil-filename-x-exe.pdf");
    expect(cvPdfFilename("!!!")).toBe("resume.pdf");
  });
});
