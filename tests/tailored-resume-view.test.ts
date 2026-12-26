import { describe, expect, it } from "vitest";

import { TAILOR_ERRORS, TAILOR_LINE_MAX_CHARS } from "../src/lib/tailor.js";
import {
  buildTailoredView,
  cvPdfFilename,
  editMaxLength,
  isUnchangedText,
  lineBadges,
  pdfDownloadLabel,
  retryAfterMs,
  reviewActions,
  rowPdfLabel,
  setLineText,
  shouldConfirmClose,
  shouldPoll,
  tailorButtonLabel,
  tailorPreconditions,
  TAILOR_POLL_MS,
  type TailorViewStatus,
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

  // P5-FW-I1: the stored PDF stays on offer once a key is stored, whatever the status. An edit or
  // "Tailor again" keeps the key, and the review calls it the last PDF.
  it("has a PDF once a key is stored, in every state", () => {
    for (const status of ["ready", "draft", "rendering", "failed", "drafting"]) {
      expect(buildTailoredView(row({ status, pdfKey: "cv/u/a.pdf" }), CV_FIXTURE).hasPdf).toBe(
        true,
      );
    }
  });

  it("has no PDF while no key is stored, even on a ready row", () => {
    for (const status of ["ready", "draft", "rendering", "failed", "drafting"]) {
      expect(buildTailoredView(row({ status, pdfKey: null }), CV_FIXTURE).hasPdf).toBe(false);
    }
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

  it("spells accented letters out plainly", () => {
    expect(cvPdfFilename("Müller GmbH")).toBe("resume-muller-gmbh.pdf");
    expect(cvPdfFilename("Nestlé")).toBe("resume-nestle.pdf");
    expect(cvPdfFilename("Łódź Straße")).toBe("resume-lodz-strasse.pdf");
    // A name with no Latin letters still has none left.
    expect(cvPdfFilename("楽天")).toBe("resume.pdf");
  });

  it("keeps only letters, digits and dashes, so the name can't break the header", () => {
    expect(cvPdfFilename('Evil"; filename="x.exe')).toBe("resume-evil-filename-x-exe.pdf");
    expect(cvPdfFilename("!!!")).toBe("resume.pdf");
  });
});

describe("review helpers", () => {
  it("replaces one line's text without touching the rest", () => {
    const next = setLineText(VERIFIED, { kind: "highlight", entry: 1, index: 0 }, "New text");
    expect(next.experience[1].highlights[0].text).toBe("New text");
    expect(VERIFIED.experience[1].highlights[0].text).not.toBe("New text");
    expect(setLineText(VERIFIED, { kind: "summary" }, "S").summary.text).toBe("S");
  });

  it("keeps every other line, each source and flag, and the skills as they were", () => {
    const next = setLineText(VERIFIED, { kind: "highlight", entry: 0, index: 1 }, "New text");
    expect(next.experience[0].highlights[1]).toEqual({
      ...VERIFIED.experience[0].highlights[1],
      text: "New text",
    });
    expect(next.summary).toEqual(VERIFIED.summary);
    expect(next.experience[0].highlights[0]).toEqual(VERIFIED.experience[0].highlights[0]);
    expect(next.experience[1]).toEqual(VERIFIED.experience[1]);
    expect(next.experience.map((e) => e.source)).toEqual([0, 1]);
    expect(next.skills).toEqual(VERIFIED.skills);
    // Only the text changes: the line keeps its source and its badges.
    expect(setLineText(VERIFIED, { kind: "summary" }, "S").summary).toEqual({
      text: "S",
      source: "summary",
      flags: ["rewritten"],
    });
    const flagged = {
      ...VERIFIED,
      experience: [
        { source: 0, highlights: [line("Ran a team", "experience[0].highlights[0]", ["yours"])] },
      ],
    };
    expect(
      setLineText(flagged, { kind: "highlight", entry: 0, index: 0 }, "Led").experience[0]
        .highlights[0],
    ).toEqual({ text: "Led", source: "experience[0].highlights[0]", flags: ["yours"] });
    // `entry` counts draft entries, not CV jobs: entry 0 here is CV job 0 only by chance.
    const reordered = { ...VERIFIED, experience: [VERIFIED.experience[1], VERIFIED.experience[0]] };
    const edited = setLineText(reordered, { kind: "highlight", entry: 0, index: 0 }, "X");
    expect(edited.experience[0]).toMatchObject({ source: 1 });
    expect(edited.experience[0].highlights[0].text).toBe("X");
  });

  it("polls only while a draft or PDF is being made", () => {
    expect(
      ["drafting", "rendering", "draft", "ready", "failed", "none"].map((s) =>
        shouldPoll(s as TailorViewStatus),
      ),
    ).toEqual([true, true, false, false, false, false]);
    expect(TAILOR_POLL_MS).toBe(3000);
  });

  it("labels the button by state", () => {
    expect(tailorButtonLabel(null)).toBe("Tailor my résumé");
    expect(tailorButtonLabel("drafting")).toBe("Tailoring your résumé…");
    expect(tailorButtonLabel("rendering")).toBe("Making your PDF…");
    expect(["draft", "ready", "failed"].map(tailorButtonLabel)).toEqual(
      Array(3).fill("Review tailored résumé"),
    );
  });

  // P5-T9concerns (4): a no-op PUT on a ready row sends it back to draft, to be approved again,
  // so a save that changes nothing isn't sent. The server trims what it gets.
  it("treats text the server would save as the same line as unchanged", () => {
    const text = "Cut payment failures by 30%";
    expect(isUnchangedText(text, text)).toBe(true);
    expect(isUnchangedText(text, `  ${text}\n`)).toBe(true);
    expect(isUnchangedText(text, `${text}.`)).toBe(false);
    expect(isUnchangedText(text, "")).toBe(false);
    // A stored line with stray spaces, left untouched, is still unchanged.
    expect(isUnchangedText(`${text} `, `${text} `)).toBe(true);
  });

  // P5-T3cap: the cap is for the user's own words. A line that's already longer (from the CV)
  // must not be cut or locked, so typing is capped only for lines that start within it.
  it("caps typing only for lines that start within the limit", () => {
    expect(editMaxLength("Short line")).toBe(TAILOR_LINE_MAX_CHARS);
    expect(editMaxLength("x".repeat(TAILOR_LINE_MAX_CHARS))).toBe(TAILOR_LINE_MAX_CHARS);
    expect(editMaxLength("x".repeat(TAILOR_LINE_MAX_CHARS + 1))).toBeUndefined();
  });

  it("waits as long as Retry-After says, within bounds, else the rate-limit window", () => {
    expect(retryAfterMs("7")).toBe(7000);
    expect(retryAfterMs("0")).toBe(1000);
    expect(retryAfterMs("3600")).toBe(60_000);
    expect(retryAfterMs(null)).toBe(10_000);
    expect(retryAfterMs("soon")).toBe(10_000);
  });

  it("shows each flag the review knows as one badge, coloured by kind", () => {
    expect(
      lineBadges([
        "rewritten",
        "yours",
        "reverted:source",
        "reverted:number:45%",
        "reverted:term:Kafka",
        "approved",
      ]),
    ).toEqual([
      { label: "Reworded", tone: "neutral" },
      { label: "Your words", tone: "blue" },
      {
        label: "Put back: the suggested line didn't match any line in your CV",
        tone: "amber",
      },
      { label: 'Put back: "45%" isn\'t in your original line', tone: "amber" },
      { label: 'Put back: "Kafka" isn\'t in your CV', tone: "amber" },
    ]);
    expect(lineBadges([])).toEqual([]);
  });

  // P5-T10unsaved: closing the review with a changed edit box open would lose the typed text.
  it("asks before closing only when an edit box holds changed text", () => {
    const original = "Cut payment failures by 30%";
    expect(shouldConfirmClose(null)).toBe(false);
    expect(shouldConfirmClose({ original, text: original })).toBe(false);
    // A difference only in whitespace is no change.
    expect(shouldConfirmClose({ original, text: `  ${original}\n` })).toBe(false);
    expect(shouldConfirmClose({ original, text: "Cut  payment failures\tby 30%" })).toBe(false);
    expect(shouldConfirmClose({ original: "", text: "   " })).toBe(false);
    expect(shouldConfirmClose({ original, text: `${original} with retries` })).toBe(true);
    expect(shouldConfirmClose({ original, text: "Cut payment failures by 40%" })).toBe(true);
    // Emptying the box is an edit too: saving it would put back the CV line.
    expect(shouldConfirmClose({ original, text: "" })).toBe(true);
  });

  describe("reviewActions", () => {
    const view = (
      status: TailorViewStatus,
      extra: Partial<Parameters<typeof reviewActions>[0]> = {},
    ) => reviewActions({ status, draft: VERIFIED, hasPdf: false, ...extra });
    const none = {
      canEdit: false,
      approve: false,
      tailorAgain: false,
      tryAgain: false,
      start: false,
      download: false,
    };

    it("offers to start when nothing has been tailored", () => {
      expect(view("none", { draft: null })).toEqual({ ...none, start: true });
    });

    it("offers nothing and locks the lines while a job is working", () => {
      expect(view("drafting", { draft: null })).toEqual(none);
      expect(view("rendering")).toEqual(none);
    });

    // P5-FW-I1: a draft made from a ready résumé still offers the last PDF it made.
    it("lets a draft be edited, approved or tailored again, and offers its last PDF", () => {
      expect(view("draft")).toEqual({ ...none, canEdit: true, approve: true, tailorAgain: true });
      expect(view("draft", { hasPdf: true })).toEqual({
        ...none,
        canEdit: true,
        approve: true,
        tailorAgain: true,
        download: true,
      });
    });

    it("lets a ready résumé be downloaded, edited or tailored again", () => {
      expect(view("ready", { hasPdf: true })).toEqual({
        ...none,
        canEdit: true,
        tailorAgain: true,
        download: true,
      });
      expect(view("ready", { hasPdf: false }).download).toBe(false);
    });

    it("retries a failed PDF from its draft, and a failed draft from the start", () => {
      expect(view("failed")).toEqual({ ...none, canEdit: true, approve: true, tailorAgain: true });
      expect(view("failed", { draft: null })).toEqual({ ...none, tryAgain: true });
    });

    // A failed "Tailor again" clears the draft but keeps the key: the last PDF still downloads.
    it("offers the last PDF from a failed résumé, with or without its draft", () => {
      expect(view("failed", { hasPdf: true })).toEqual({
        ...none,
        canEdit: true,
        approve: true,
        tailorAgain: true,
        download: true,
      });
      expect(view("failed", { draft: null, hasPdf: true })).toEqual({
        ...none,
        tryAgain: true,
        download: true,
      });
    });

    it("offers no download while a job is working, even with a stored PDF", () => {
      expect(view("drafting", { draft: null, hasPdf: true })).toEqual(none);
      expect(view("rendering", { hasPdf: true })).toEqual(none);
    });
  });

  describe("download labels", () => {
    it("calls only a ready résumé's PDF the PDF, and any other the last PDF", () => {
      expect(pdfDownloadLabel("ready")).toBe("Download PDF");
      for (const status of ["draft", "failed", "drafting", "rendering", "none", null]) {
        expect(pdfDownloadLabel(status)).toBe("Download last PDF");
      }
    });

    it("names the row's download icon the same way", () => {
      expect(rowPdfLabel("ready")).toBe("Download tailored résumé (PDF)");
      for (const status of ["draft", "failed", "drafting", "rendering", null]) {
        expect(rowPdfLabel(status)).toBe("Download tailored résumé (last PDF)");
      }
    });
  });
});
