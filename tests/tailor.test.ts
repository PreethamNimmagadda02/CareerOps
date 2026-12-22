import { describe, expect, it } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import {
  coerceTailoredCv,
  describeFlag,
  findNewNumbers,
  isDraftStale,
  mergeUserEdits,
  readStoredDraft,
  TAILOR_ERRORS,
  verifyTailoredCv,
  type Line,
  type TailoredCv,
  type TailoredExperience,
} from "../src/lib/tailor.js";
import { CV_FIXTURE, line, VERIFIED } from "./fixtures/tailor.js";

const HIGHLIGHT_PATH = /^experience\[(\d+)\]\.highlights\[(\d+)\]$/;

function verify(overrides: Partial<TailoredCv>): TailoredCv {
  return verifyTailoredCv({ ...VERIFIED, ...overrides }, CV_FIXTURE);
}

/** Verify a draft whose only highlight is this line, in the entry its path names; return that line. */
function verifyLine(text: string, source: string, flags: string[] = []): Line {
  const match = HIGHLIGHT_PATH.exec(source);
  if (!match) throw new Error(`verifyLine needs a highlight path, got ${source}`);
  const entry = Number(match[1]);
  const out = verify({ experience: [{ source: entry, highlights: [line(text, source, flags)] }] });
  // A dropped line would leave the entry refilled from the CV: fail loudly instead.
  expect(out.experience[entry].highlights).toHaveLength(1);
  return out.experience[entry].highlights[0];
}

const highlightSources = (draft: TailoredCv, entry: number) =>
  draft.experience[entry].highlights.map((l) => l.source);

describe("verifyTailoredCv: numbers", () => {
  it("reverts a line with an invented number", () => {
    expect(
      verifyLine(
        "Cut payment failures by 45% with retries and idempotency keys",
        "experience[0].highlights[1]",
      ),
    ).toEqual(
      line(CV_FIXTURE.experience[0].highlights[1], "experience[0].highlights[1]", [
        "reverted:number:45",
      ]),
    );
  });
  it("treats a year written into a line as an invented number", () => {
    expect(
      verifyLine(
        "Since 2019, ran a team of 4 engineers rebuilding billing in Python",
        "experience[0].highlights[0]",
      ).flags,
    ).toEqual(["reverted:number:2019"]);
  });
  it("compares numbers ignoring thousands separators", () => {
    expect(findNewNumbers("Served 10,000 users", "Served 10000 users")).toEqual([]);
    expect(findNewNumbers("Raised revenue to $1.2M", "Raised revenue to $1.5M")).toEqual(["1.2"]);
  });
});

describe("verifyTailoredCv: numbers written as words", () => {
  it("reverts a number word the source line doesn't have", () => {
    expect(
      verifyLine(
        "Ran a team of five engineers rebuilding the billing service in Python",
        "experience[0].highlights[0]",
      ).flags,
    ).toEqual(["reverted:number:five"]);
  });
  it("keeps a number word whose value is in the source line", () => {
    expect(
      verifyLine(
        "Ran a team of four engineers rebuilding the billing service in Python",
        "experience[0].highlights[0]",
      ).flags,
    ).toEqual(["rewritten"]);
  });
  it("reverts a fraction the source line doesn't have", () => {
    expect(
      verifyLine(
        "Cut payment failures by a third by adding retries and idempotency keys",
        "experience[0].highlights[1]",
      ).flags,
    ).toEqual(["reverted:number:third"]);
    expect(findNewNumbers("Cut costs by a third", "Cut costs by 30%")).toEqual(["third"]);
  });
  it("matches a number word to the source as the same word or as its digits", () => {
    expect(findNewNumbers("Led Five engineers", "Led five engineers")).toEqual([]);
    expect(findNewNumbers("Led five engineers", "Led 5 engineers")).toEqual([]);
    expect(findNewNumbers("Led 5 engineers", "Led five engineers")).toEqual([]);
    expect(findNewNumbers("Shipped 12 services", "Shipped a dozen services")).toEqual([]);
    expect(findNewNumbers("Shipped a dozen services", "Shipped 12 services")).toEqual([]);
    expect(findNewNumbers("Cut the cost by half", "Cut the cost in half")).toEqual([]);
  });
  it("lists new digits and number words in the order they appear, words lower-cased", () => {
    expect(findNewNumbers("Grew five teams over 3 years", "Grew 2 teams")).toEqual(["five", "3"]);
    expect(findNewNumbers("Served a Million users, twice", "Served users")).toEqual([
      "million",
      "twice",
    ]);
  });
  it("matches number words only as whole words", () => {
    expect(
      findNewNumbers("Someone often wrote on behalf of the team", "Wrote for the team"),
    ).toEqual([]);
  });

  describe("plural number words", () => {
    const withLine = (highlight: string): CV => ({
      ...CV_FIXTURE,
      experience: [
        { ...CV_FIXTURE.experience[0], highlights: [highlight] },
        CV_FIXTURE.experience[1],
      ],
    });
    const verifyFirstLine = (text: string, cv: CV): Line =>
      verifyTailoredCv(
        {
          ...VERIFIED,
          experience: [{ source: 0, highlights: [line(text, "experience[0].highlights[0]")] }],
        },
        cv,
      ).experience[0].highlights[0];

    it("reverts a plural number word the source line doesn't have", () => {
      const cv = withLine("Served 1,200 users of the billing service");
      expect(verifyFirstLine("Served thousands of users of the billing service", cv).flags).toEqual(
        ["reverted:number:thousands"],
      );
    });
    it("keeps a plural number word the source line has", () => {
      const cv = withLine("Served thousands of users of the billing service");
      expect(verifyFirstLine("Served thousands of billing service users", cv).flags).toEqual([
        "rewritten",
      ]);
      expect(findNewNumbers("Served Thousands of users", "served thousands of users")).toEqual([]);
    });
    it("counts every plural, whole-word and case-insensitive, with no digit form", () => {
      expect(
        findNewNumbers(
          "Hundreds of jobs, Thousands of users, millions of rows, billions of events, dozens of teams",
          "Served users",
        ),
      ).toEqual(["hundreds", "thousands", "millions", "billions", "dozens"]);
      expect(findNewNumbers("Served thousands of users", "Served a thousand users")).toEqual([
        "thousands",
      ]);
      expect(findNewNumbers("Served thousands of users", "Served 1000 users")).toEqual([
        "thousands",
      ]);
    });
  });
});

describe("verifyTailoredCv: skills and tool names", () => {
  it("reverts a line naming a tool the CV doesn't have", () => {
    expect(
      verifyLine(
        "Made internal Kubernetes dashboards for the finance team",
        "experience[0].highlights[2]",
      ).flags,
    ).toEqual(["reverted:term:Kubernetes"]);
  });
  it("catches a known skill written in lower case", () => {
    expect(
      verifyLine("Made kafka-fed dashboards for the finance team", "experience[0].highlights[2]")
        .flags,
    ).toEqual(["reverted:term:kafka"]);
  });
  it("catches a capitalised name in the middle of a sentence", () => {
    expect(
      verifyLine(
        "Made internal dashboards in Looker for the finance team",
        "experience[0].highlights[2]",
      ).flags,
    ).toEqual(["reverted:term:Looker"]);
  });
  it("treats EC2 as a name, not a number", () => {
    expect(
      verifyLine(
        "Migrated 12 services from a monolith to Docker on EC2",
        "experience[1].highlights[0]",
      ).flags,
    ).toEqual(["reverted:term:EC2"]);
  });
  it('does not flag "Led" or "Built" at the start of a sentence', () => {
    expect(
      verifyLine("Built internal dashboards for the finance team", "experience[0].highlights[2]")
        .flags,
    ).toEqual(["rewritten"]);
    expect(
      verifyLine(
        "Led work on internal dashboards. Built them for the finance team",
        "experience[0].highlights[2]",
      ).flags,
    ).toEqual(["rewritten"]);
  });
  it('does not flag "API", a generic word, even though the CV never says it', () => {
    expect(
      verifyLine(
        "Ran a team of 4 engineers rebuilding the billing API in Python",
        "experience[0].highlights[0]",
      ).flags,
    ).toEqual(["rewritten"]);
  });
  it("matches CV words regardless of case or plural", () => {
    expect(
      verifyLine(
        "Migrated 12 services from a monolith to a Docker Container on AWS",
        "experience[1].highlights[0]",
      ).flags,
    ).toEqual(["rewritten"]);
    expect(
      verifyLine(
        "Wrote Postgresql queries that cut report time from 9 minutes to 40 seconds",
        "experience[1].highlights[1]",
      ).flags,
    ).toEqual(["rewritten"]);
  });
  it("keeps only skills from the CV, in the CV's spelling", () => {
    expect(verify({ skills: ["python", "Kubernetes", "AWS", "aws", "Docker"] }).skills).toEqual([
      "Python",
      "AWS",
      "Docker",
    ]);
  });
  it("falls back to the CV's skills when none survive", () => {
    expect(verify({ skills: ["Rust"] }).skills).toEqual([
      "Python",
      "TypeScript",
      "SQL",
      "PostgreSQL",
      "Docker",
      "AWS",
    ]);
  });
});

describe("verifyTailoredCv: sources", () => {
  const kept = line(CV_FIXTURE.experience[0].highlights[0], "experience[0].highlights[0]");

  it("drops a highlight whose source doesn't resolve", () => {
    const out = verify({
      experience: [
        {
          source: 0,
          highlights: [kept, line("Ran the billing service", "experience[0].highlights[9]")],
        },
      ],
    });
    expect(highlightSources(out, 0)).toEqual(["experience[0].highlights[0]"]);
  });
  it("drops a highlight that cites another job's line", () => {
    const out = verify({
      experience: [
        {
          source: 0,
          highlights: [
            kept,
            line(CV_FIXTURE.experience[1].highlights[0], "experience[1].highlights[0]"),
          ],
        },
      ],
    });
    expect(highlightSources(out, 0)).toEqual(["experience[0].highlights[0]"]);
  });
  it("drops a second line citing the same source", () => {
    const out = verify({
      experience: [
        {
          source: 0,
          highlights: [kept, line("Ran a team of 4 engineers", "experience[0].highlights[0]")],
        },
      ],
    });
    expect(out.experience[0].highlights).toEqual([kept]);
  });
  it("drops a line that cites a CV line under another spelling of its path", () => {
    const out = verify({
      experience: [
        {
          source: 0,
          highlights: [kept, line("Ran a team of 4 engineers", "experience[0].highlights[00]")],
        },
      ],
    });
    expect(out.experience[0].highlights).toEqual([kept]);
  });
  it('puts the CV summary back when the summary cites anything but "summary"', () => {
    expect(verify({ summary: line("Engineer.", "experience[0].highlights[0]") }).summary).toEqual(
      line(CV_FIXTURE.summary, "summary", ["reverted:source"]),
    );
  });
  it("leaves the summary empty when the CV has none", () => {
    for (const summary of ["", "  "]) {
      const cv: CV = { ...CV_FIXTURE, summary };
      expect(verifyTailoredCv(VERIFIED, cv).summary).toEqual({
        text: "",
        source: "summary",
        flags: [],
      });
    }
  });
  it("never cites a blank CV line, and leaves blank lines out when filling a job in", () => {
    const cv: CV = {
      ...CV_FIXTURE,
      experience: [
        { ...CV_FIXTURE.experience[0], highlights: ["", "Made internal dashboards"] },
        CV_FIXTURE.experience[1],
      ],
    };
    const out = verifyTailoredCv(
      {
        ...VERIFIED,
        experience: [
          { source: 0, highlights: [line("Ran billing", "experience[0].highlights[0]")] },
        ],
      },
      cv,
    );
    expect(out.experience[0].highlights).toEqual([
      line("Made internal dashboards", "experience[0].highlights[1]"),
    ]);
  });
});

describe("verifyTailoredCv: company, role and dates", () => {
  it("never carries a company, role or dates from the model", () => {
    const out = verify({
      experience: [
        {
          source: 0,
          company: "Google",
          role: "Staff Engineer",
          period: "2010 – Present",
          highlights: [line(CV_FIXTURE.experience[0].highlights[0], "experience[0].highlights[0]")],
        } as unknown as TailoredExperience,
      ],
    });
    expect(Object.keys(out.experience[0]).sort()).toEqual(["highlights", "source"]);
  });
  it("keeps every CV job in CV order, filling in jobs the model left out", () => {
    const out = verify({
      experience: [
        { source: 1, highlights: [] },
        { source: 7, highlights: [] },
      ],
    });
    expect(out.experience.map((e) => e.source)).toEqual([0, 1]);
    expect(out.experience[0].highlights.map((l) => l.text)).toEqual(
      CV_FIXTURE.experience[0].highlights,
    );
    expect(out.experience[1].highlights).toHaveLength(2);
  });
});

it('leaves "your words" lines alone', () => {
  const l = line("Cut payment failures by 45%", "experience[0].highlights[1]", ["yours"]);
  expect(verifyLine(l.text, l.source, l.flags)).toEqual(l);
});

it("passes the VERIFIED fixture through unchanged", () => {
  expect(verifyTailoredCv(VERIFIED, CV_FIXTURE)).toEqual(VERIFIED);
});

describe("coerceTailoredCv", () => {
  it("drops malformed lines and any flags the model sent", () => {
    const reply = {
      summary: { text: "  Backend engineer.  ", flags: ["yours"] },
      experience: [
        {
          source: 0,
          company: "Google",
          highlights: [
            { text: 3, source: "experience[0].highlights[0]" },
            { text: "Ran billing", source: "experience[0].highlights[0]", flags: ["yours"] },
            { text: "No source" },
          ],
        },
        { source: -1, highlights: [] },
        { source: 1.5, highlights: [] },
        { source: "1", highlights: [] },
      ],
      skills: [" Python ", "", 4],
    };
    expect(coerceTailoredCv(reply)).toEqual({
      summary: line("Backend engineer.", "summary"),
      experience: [{ source: 0, highlights: [line("Ran billing", "experience[0].highlights[0]")] }],
      skills: ["Python"],
    });
  });
  it("gives an empty summary when the reply's summary is malformed", () => {
    expect(coerceTailoredCv({ summary: { text: 5 }, experience: [] })?.summary).toEqual(
      line("", "summary"),
    );
  });
  it("returns null when the reply has no experience array", () => {
    expect(coerceTailoredCv({ summary: { text: "x" } })).toBeNull();
    expect(coerceTailoredCv("nope")).toBeNull();
  });
  it("keeps at most 8 highlights per job", () => {
    const highlights = Array.from({ length: 10 }, (_, j) =>
      line(`Line ${j}`, `experience[0].highlights[${j}]`),
    );
    const out = coerceTailoredCv({
      summary: VERIFIED.summary,
      experience: [{ source: 0, highlights }],
    });
    expect(out?.experience[0].highlights).toEqual(highlights.slice(0, 8));
  });
  it("clears every flag, even on a saved draft", () => {
    const out = coerceTailoredCv(VERIFIED);
    expect(out?.summary.flags).toEqual([]);
    expect(out?.summary.text).toBe(VERIFIED.summary.text);
  });
});

describe("readStoredDraft", () => {
  it("keeps the flags the server computed", () => {
    expect(readStoredDraft(VERIFIED)).toEqual(VERIFIED);
  });
  it("keeps every flag verification and editing write, and drops any other", () => {
    const flagged = (flags: unknown) => ({
      ...VERIFIED,
      experience: [
        {
          source: 0,
          highlights: [{ text: "Ran billing", source: "experience[0].highlights[0]", flags }],
        },
      ],
    });
    const flagsOf = (flags: unknown) =>
      readStoredDraft(flagged(flags))?.experience[0].highlights[0].flags;
    expect(flagsOf(["rewritten", "bogus", 7])).toEqual(["rewritten"]);
    expect(
      flagsOf(["yours", "reverted:source", "reverted:number:45", "reverted:term:Kubernetes"]),
    ).toEqual(["yours", "reverted:source", "reverted:number:45", "reverted:term:Kubernetes"]);
    expect(flagsOf(["reverted:number:", "reverted:other:x", " rewritten"])).toEqual([]);
    expect(flagsOf("rewritten")).toEqual([]);
  });
  it("returns null when there's no experience array", () => {
    expect(readStoredDraft("nope")).toBeNull();
    expect(readStoredDraft({ summary: {} })).toBeNull();
  });
  it("applies the same shape rules as coerceTailoredCv", () => {
    const stored = {
      summary: "not a line",
      experience: [
        {
          source: 0,
          role: "Staff Engineer",
          highlights: [
            { text: 3, source: "experience[0].highlights[0]", flags: ["rewritten"] },
            ...Array.from({ length: 9 }, (_, j) =>
              line(`Line ${j}`, `experience[0].highlights[${j}]`, ["rewritten"]),
            ),
          ],
        },
        { source: -1, highlights: [] },
      ],
      skills: ["AWS", " ", null],
      extra: true,
    };
    const read = readStoredDraft(stored);
    expect(read?.summary).toEqual(line("", "summary"));
    expect(read?.experience).toHaveLength(1);
    expect(Object.keys(read?.experience[0] ?? {}).sort()).toEqual(["highlights", "source"]);
    expect(read?.experience[0].highlights.map((l) => l.text)).toEqual(
      Array.from({ length: 8 }, (_, j) => `Line ${j}`),
    );
    expect(read?.skills).toEqual(["AWS"]);
    expect(Object.keys(read ?? {}).sort()).toEqual(["experience", "skills", "summary"]);
    // The contrast: a model reply with the same shape loses every flag.
    expect(coerceTailoredCv(stored)?.experience[0].highlights[0].flags).toEqual([]);
  });
});

describe("mergeUserEdits", () => {
  const edit = (change: (draft: TailoredCv) => void): TailoredCv => {
    const draft = structuredClone(VERIFIED);
    change(draft);
    return draft;
  };
  const merged = (submitted: unknown, cv: CV = CV_FIXTURE): TailoredCv => {
    const result = mergeUserEdits(VERIFIED, submitted, cv);
    if (!result.ok) throw new Error(result.error);
    return result.draft;
  };

  it('marks a changed line "yours", even with a number the CV lacks', () => {
    const out = merged(
      edit((d) => {
        d.experience[0].highlights[0].text = "  Cut payment failures by 45%\u0000 ";
      }),
    );
    expect(out.experience[0].highlights[0]).toEqual(
      line("Cut payment failures by 45%", "experience[0].highlights[1]", ["yours"]),
    );
  });
  it("clears the flags when the user puts the CV text back", () => {
    const out = merged(
      edit((d) => {
        d.summary.text = CV_FIXTURE.summary;
      }),
    );
    expect(out.summary).toEqual(line(CV_FIXTURE.summary, "summary"));
  });
  it("still knows the CV text when the CV line has stray spaces", () => {
    const out = merged(
      edit((d) => {
        d.summary.text = CV_FIXTURE.summary;
      }),
      { ...CV_FIXTURE, summary: `${CV_FIXTURE.summary}  ` },
    );
    expect(out.summary).toEqual(line(CV_FIXTURE.summary, "summary"));
  });
  it("an empty line goes back to the CV text", () => {
    const out = merged(
      edit((d) => {
        d.summary.text = "   ";
      }),
    );
    expect(out.summary).toEqual(line(CV_FIXTURE.summary, "summary"));
  });
  it("an empty line stays empty when its CV line is blank", () => {
    const out = merged(
      edit((d) => {
        d.summary.text = "";
      }),
      { ...CV_FIXTURE, summary: "" },
    );
    expect(out.summary).toEqual({ text: "", source: "summary", flags: [] });
  });
  it("keeps the saved flags when the text is unchanged, whatever flags the client sends", () => {
    const out = merged(
      edit((d) => {
        d.summary.flags = ["yours"];
        d.experience[0].highlights[0].flags = ["yours"];
      }),
    );
    expect(out).toEqual(VERIFIED);
  });
  it("takes the skills from the saved draft", () => {
    expect(
      merged(
        edit((d) => {
          d.skills = ["Kubernetes"];
        }),
      ).skills,
    ).toEqual(VERIFIED.skills);
  });
  it("rejects a draft whose lines don't match the saved one", () => {
    expect(mergeUserEdits(VERIFIED, { ...VERIFIED, experience: [] }, CV_FIXTURE)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.draftMismatch,
    });
    const mismatches: unknown[] = [
      "nope",
      edit((d) => {
        d.experience[1].source = 0;
      }),
      edit((d) => {
        d.experience[0].highlights.pop();
      }),
      edit((d) => {
        d.experience[0].highlights[0].source = "experience[0].highlights[2]";
      }),
      edit((d) => {
        d.summary.source = "experience[0].highlights[0]";
      }),
      { ...VERIFIED, summary: { source: "summary" } },
    ];
    for (const submitted of mismatches) {
      expect(mergeUserEdits(VERIFIED, submitted, CV_FIXTURE)).toEqual({
        ok: false,
        error: TAILOR_ERRORS.draftMismatch,
      });
    }
  });
  it("rejects a line longer than 500 characters", () => {
    const long = { ...VERIFIED, summary: { ...VERIFIED.summary, text: "x".repeat(501) } };
    expect(mergeUserEdits(VERIFIED, long, CV_FIXTURE)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.lineTooLong,
    });
  });
  it("caps only the user's own words: a long CV line passes, a long typed line doesn't", () => {
    const longSummary = `Backend engineer. ${"Python and PostgreSQL. ".repeat(30)}`.trim();
    const cv: CV = { ...CV_FIXTURE, summary: longSummary };
    const saved = verifyTailoredCv({ ...VERIFIED, summary: line("", "summary") }, cv);
    expect(saved.summary).toEqual(line(longSummary, "summary"));
    expect(saved.summary.text.length).toBeGreaterThan(500);
    expect(mergeUserEdits(saved, structuredClone(saved), cv)).toEqual({ ok: true, draft: saved });

    const typed = structuredClone(saved);
    typed.summary.text = `${longSummary} Also Python.`;
    expect(mergeUserEdits(saved, typed, cv)).toEqual({
      ok: false,
      error: TAILOR_ERRORS.lineTooLong,
    });
  });
});

it("describes each flag in plain words", () => {
  expect(describeFlag("rewritten")).toBe("Reworded");
  expect(describeFlag("yours")).toBe("Your words");
  expect(describeFlag("reverted:number:45")).toBe('Put back: "45" isn\'t in your original line');
  expect(describeFlag("reverted:term:Kubernetes")).toBe('Put back: "Kubernetes" isn\'t in your CV');
  expect(describeFlag("reverted:source")).toBe(
    "Put back: the suggested line didn't match any line in your CV",
  );
  expect(describeFlag("other")).toBeNull();
});

it("calls a draft stale only when the CV was saved after it started", () => {
  const started = new Date("2026-12-10T00:00:00Z");
  expect(isDraftStale("2026-12-11T00:00:00.000Z", started)).toBe(true);
  expect(isDraftStale("2026-12-09T00:00:00.000Z", started)).toBe(false);
  expect(isDraftStale(undefined, started)).toBe(false);
});
