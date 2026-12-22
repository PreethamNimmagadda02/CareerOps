import { describe, expect, it } from "vitest";

import {
  buildTailorPrompt,
  cvLinesForPrompt,
  extractReportSection,
  parseTailoredJson,
} from "../src/lib/tailor-prompt.js";
import { TAILOR_ERRORS } from "../src/lib/tailor.js";
import { CV_FIXTURE } from "./fixtures/tailor.js";

const FENCE = "`".repeat(3);
const UNREADABLE = { ok: false, error: TAILOR_ERRORS.unreadable };

describe("cvLinesForPrompt", () => {
  it("lists every CV line with its path", () => {
    const text = cvLinesForPrompt(CV_FIXTURE);
    expect(text).toContain(`summary: ${CV_FIXTURE.summary}`);
    expect(text).toContain("experience[0]: Senior Software Engineer at Initech, 2021 – Present");
    expect(text).toContain(
      "  experience[1].highlights[0]: Migrated 12 services from a monolith to Docker containers on AWS",
    );
    expect(text).toContain("skills: Python, TypeScript, SQL, PostgreSQL, Docker, AWS");
  });

  it("leaves the summary line out when the CV has none", () => {
    expect(cvLinesForPrompt({ ...CV_FIXTURE, summary: "" })).not.toContain("summary:");
    expect(cvLinesForPrompt({ ...CV_FIXTURE, summary: "   " })).not.toContain("summary:");
  });
});

describe("extractReportSection", () => {
  it("pulls section E out of a report", () => {
    const md =
      "## D) COMPENSATION\nx\n## E) CV PERSONALIZATION (Top 5 changes)\n| 1 | Summary | … |\n## F) INTERVIEW PREP\ny";
    expect(extractReportSection(md, "E")).toBe("| 1 | Summary | … |");
    expect(extractReportSection("## A) ROLE SUMMARY\nx", "E")).toBe("");
  });
});

describe("buildTailorPrompt", () => {
  const build = (sectionE: string) =>
    buildTailorPrompt({
      cv: CV_FIXTURE,
      jdText: "We use Kafka.",
      sectionE,
      company: "Acme",
      role: "Backend Engineer",
    });

  it("puts the rules, the CV, the job and section E in the prompt", () => {
    const p = build("Lead with billing work");
    expect(p).toContain("Never add a fact that isn't in the cited line");
    expect(p).toContain("Reply with JSON only");
    expect(p).toContain("JOB: Acme — Backend Engineer\nWe use Kafka.");
    expect(p).toContain("Lead with billing work");
    expect(p).toContain(cvLinesForPrompt(CV_FIXTURE));
    expect(
      buildTailorPrompt({ cv: CV_FIXTURE, jdText: "x", sectionE: " ", company: "A", role: "B" }),
    ).toContain("(none)");
  });

  // P5-D1: the truth check counts number words as numbers, so the prompt has to say so.
  it("tells the model that number words are numbers too", () => {
    expect(build("x")).toContain(
      "4. Copy every number exactly as the cited line has it, whether it is written in digits or in words. Don't round, convert or combine numbers, and don't write a number in words that the cited line gives in digits, or the other way round.",
    );
  });

  it("caps the skills list at the shared limit", () => {
    expect(build("x")).toContain('12. "skills" lists up to 15 skills');
  });
});

describe("parseTailoredJson", () => {
  it("parses a plain JSON reply", () => {
    expect(parseTailoredJson('{"experience":[]}')).toEqual({ ok: true, value: { experience: [] } });
  });

  it("parses a reply wrapped in a json code fence", () => {
    expect(parseTailoredJson(`${FENCE}json\n{"experience":[]}\n${FENCE}`)).toEqual({
      ok: true,
      value: { experience: [] },
    });
  });

  it("parses a reply with a sentence before and after the JSON", () => {
    expect(parseTailoredJson('Here you go:\n{"experience":[]}\nHope this helps.').ok).toBe(true);
  });

  it("fails cleanly on a fenced reply cut off mid-object", () => {
    const cut = `${FENCE}json\n{"summary":{"text":"Backend engineer","source":"summary"},"experience":[{"source":0,"highlights":[{"text":"Ran a te`;
    expect(parseTailoredJson(cut)).toEqual(UNREADABLE);
  });

  it("fails cleanly on an empty reply or a JSON array", () => {
    expect(parseTailoredJson("  ")).toEqual(UNREADABLE);
    expect(parseTailoredJson("[1,2]")).toEqual(UNREADABLE);
  });
});
