import { describe, expect, it } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import {
  coerceTailoredCv,
  cvSearchText,
  describeFlag,
  findNewNumbers,
  findUnknownTerms,
  isDraftStale,
  mergeUserEdits,
  readStoredDraft,
  TAILOR_ERRORS,
  verifyTailoredCv,
  type Line,
  type TailoredCv,
  type TailoredExperience,
} from "../src/lib/tailor.js";
import {
  AMBIGUOUS_SKILLS,
  COMMON_TERMS,
  FUNCTION_WORDS,
  HYPHEN_PREFIXES,
  KNOWN_SKILLS,
  RESUME_VERBS,
} from "../src/lib/skill-lexicon.js";
import { findNewClaim } from "../src/lib/tailor-claims.js";
import { CV_FIXTURE, line, VERIFIED } from "./fixtures/tailor.js";

const HIGHLIGHT_PATH = /^experience\[(\d+)\]\.highlights\[(\d+)\]$/;

function verify(overrides: Partial<TailoredCv>): TailoredCv {
  return verifyTailoredCv({ ...VERIFIED, ...overrides }, CV_FIXTURE);
}

/** Verify a draft whose only highlight is this line, in the entry its path names; return that line. */
function verifyLine(text: string, source: string, flags: string[] = []): Line {
  return verifyLineIn(CV_FIXTURE, text, source, flags);
}

/** verifyLine against another CV. */
function verifyLineIn(cv: CV, text: string, source: string, flags: string[] = []): Line {
  const match = HIGHLIGHT_PATH.exec(source);
  if (!match) throw new Error(`verifyLine needs a highlight path, got ${source}`);
  const entry = Number(match[1]);
  const draft = {
    ...VERIFIED,
    experience: [{ source: entry, highlights: [line(text, source, flags)] }],
  };
  const out = verifyTailoredCv(draft, cv);
  // A dropped line would leave the entry refilled from the CV: fail loudly instead.
  expect(out.experience[entry].highlights).toHaveLength(1);
  return out.experience[entry].highlights[0];
}

/** CV_FIXTURE with more words in its summary. */
const withSummary = (extra: string): CV => ({ ...CV_FIXTURE, summary: CV_FIXTURE.summary + extra });

/** CV_FIXTURE whose first job has this one highlight, cited as experience[0].highlights[0]. */
const withFirstLine = (highlight: string): CV => ({
  ...CV_FIXTURE,
  experience: [{ ...CV_FIXTURE.experience[0], highlights: [highlight] }, CV_FIXTURE.experience[1]],
});

const verifySummary = (text: string, cv: CV = CV_FIXTURE): Line =>
  verifyTailoredCv({ ...VERIFIED, summary: line(text, "summary") }, cv).summary;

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

describe("verifyTailoredCv: language", () => {
  const first = (original: string, suggested: string) =>
    verifyLineIn(
      {
        ...CV_FIXTURE,
        experience: [
          { ...CV_FIXTURE.experience[0], highlights: [original] },
          ...CV_FIXTURE.experience.slice(1),
        ],
      },
      suggested,
      "experience[0].highlights[0]",
    );

  it.each([
    ["70 modelos en dbt y Snowflake para 9 equipos", "70 models in dbt and Snowflake for 9 teams"],
    ["Cut the monthly cost of the warehouse by 35%", "Costo mensual del almacén reducido 35%"],
  ])("puts back a translated line: %s", (line, suggested) => {
    const out = first(line, suggested);
    expect(out).toMatchObject({ text: line, flags: ["reverted:language"] });
    expect(describeFlag("reverted:language")).toBe(
      "Put back: the suggested line changed the language",
    );
  });

  it("keeps a line reworded in its own language, whichever that is", () => {
    for (const [line, suggested] of [
      [
        "70 modelos en dbt y Snowflake para 9 equipos",
        "Modelos en dbt y Snowflake: 70 para 9 equipos",
      ],
      ["Led the move of 12 services to AWS", "Moved 12 services to AWS"],
      ["Wrote a résumé parser in the first week", "Résumé parser, first week"],
    ] as const) {
      expect(first(line, suggested)).toMatchObject({ text: suggested, flags: ["rewritten"] });
    }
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

it('keeps a summary in "your words" even when the CV has no summary', () => {
  const mine = line("My own summary", "summary", ["yours"]);
  expect(
    verifyTailoredCv({ ...VERIFIED, summary: mine }, { ...CV_FIXTURE, summary: "" }).summary,
  ).toEqual(mine);
});

describe("verifyTailoredCv: tool names at the start of a sentence (I1)", () => {
  const dashboards = "experience[0].highlights[2]";
  const flagsOf = (text: string, cv: CV = CV_FIXTURE) => verifyLineIn(cv, text, dashboards).flags;

  it("catches a tool name that starts a highlight", () => {
    expect(flagsOf("React dashboards for the finance team")).toEqual(["reverted:term:React"]);
    expect(flagsOf("Stripe dashboards for the finance team")).toEqual(["reverted:term:Stripe"]);
  });
  it("catches a tool name that starts a later sentence of a highlight", () => {
    expect(flagsOf("Made internal dashboards. Heroku hosted them for the finance team")).toEqual([
      "reverted:term:Heroku",
    ]);
  });
  it('doesn\'t treat ":" or ";" as the end of a sentence', () => {
    expect(flagsOf("Made internal dashboards for the finance team: Metabase and SQL")).toEqual([
      "reverted:term:Metabase",
    ]);
    expect(flagsOf("Made internal dashboards for the finance team; Metabase fed them")).toEqual([
      "reverted:term:Metabase",
    ]);
  });
  it("doesn't treat e.g., i.e., etc., vs. or cf. as the end of a sentence", () => {
    expect(flagsOf("Made internal dashboards for the finance team, e.g. Stripe payouts")).toEqual([
      "reverted:term:Stripe",
    ]);
    for (const abbreviation of ["i.e.", "etc.", "vs.", "cf.", "(e.g."]) {
      expect(
        flagsOf(`Made internal dashboards for the finance team, ${abbreviation} Stripe payouts`),
      ).toEqual(["reverted:term:Stripe"]);
    }
  });
  it("needs a skill that is also an English word in the CV's own capitalised spelling", () => {
    expect(
      flagsOf(
        "Made internal dashboards in Go for the finance team",
        withSummary(" Owned go-to-market tooling."),
      ),
    ).toEqual(["reverted:term:Go"]);
    expect(
      flagsOf(
        "Made internal dashboards in React for the finance team",
        withSummary(" Quick to react to incidents."),
      ),
    ).toEqual(["reverted:term:React"]);
  });
  it("keeps such a skill when the CV spells it the same way", () => {
    expect(
      flagsOf(
        "Made internal dashboards in Go for the finance team",
        withSummary(" Wrote services in Go."),
      ),
    ).toEqual(["rewritten"]);
    expect(
      flagsOf("React dashboards for the finance team", withSummary(" Built UIs in React.js.")),
    ).toEqual(["rewritten"]);
  });
  it("doesn't count the same word in lower case", () => {
    expect(
      flagsOf("Made internal dashboards to react to go-live issues for the finance team"),
    ).toEqual(["rewritten"]);
  });
  it("keeps a highlight that starts with an action verb or a CV word", () => {
    for (const verb of ["Led", "Built", "Shipped", "Ran", "Oversaw", "Rebuilt", "Co-founded"]) {
      expect(flagsOf(`${verb} internal dashboards for the finance team`)).toEqual(["rewritten"]);
    }
    expect(flagsOf("Internal dashboards made for the finance team")).toEqual(["rewritten"]);
  });
  it("keeps the summary's exemption for an ordinary capitalised first word", () => {
    expect(
      verifySummary("Pragmatic backend engineer with 6 years building payment systems in Python."),
    ).toEqual(
      line(
        "Pragmatic backend engineer with 6 years building payment systems in Python.",
        "summary",
        ["rewritten"],
      ),
    );
    // The same word starting a highlight is a name the CV doesn't have.
    expect(flagsOf("Pragmatic dashboards for the finance team")).toEqual([
      "reverted:term:Pragmatic",
    ]);
  });
  it("still checks the summary for tools after a colon and for skills that are English words", () => {
    expect(
      verifySummary("Backend engineer with 6 years building payment systems: Stripe and Python.")
        .flags,
    ).toEqual(["reverted:term:Stripe"]);
    expect(
      verifySummary("React engineer with 6 years building payment systems in Python.").flags,
    ).toEqual(["reverted:term:React"]);
  });
  it("keeps the word lists apart: no verb or English-word skill is also a known skill", () => {
    const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
      [...a].filter((word) => b.has(word));
    expect(overlap(AMBIGUOUS_SKILLS, KNOWN_SKILLS)).toEqual([]);
    expect(overlap(AMBIGUOUS_SKILLS, COMMON_TERMS)).toEqual([]);
    expect(overlap(RESUME_VERBS, KNOWN_SKILLS)).toEqual([]);
    expect(overlap(RESUME_VERBS, AMBIGUOUS_SKILLS)).toEqual([]);
    expect([...AMBIGUOUS_SKILLS, ...RESUME_VERBS].filter((w) => w !== w.toLowerCase())).toEqual([]);
  });
  it("lets a caller choose the summary's rule", () => {
    const cvText = cvSearchText(CV_FIXTURE);
    expect(findUnknownTerms("Pragmatic engineer", cvText)).toEqual(["Pragmatic"]);
    expect(findUnknownTerms("Pragmatic engineer", cvText, { summary: true })).toEqual([]);
  });
});

describe("verifyTailoredCv: ordinary words that start a highlight (P5-T3I1widen)", () => {
  const dashboards = "experience[0].highlights[2]";
  // CV_FIXTURE's summary says "with": this CV has none of the opening words tested below.
  const cv: CV = { ...CV_FIXTURE, summary: "Backend engineer building payment systems in Python." };
  const cvLacks = (word: string) =>
    expect(new RegExp(`(^|[^a-z])${word.toLowerCase()}($|[^a-z])`).test(cvSearchText(cv))).toBe(
      false,
    );
  const flagsOf = (text: string) => verifyLineIn(cv, text, dashboards).flags;

  it("keeps a highlight that starts with an inflected résumé verb", () => {
    for (const word of ["Leads", "Leading", "Managing", "Running", "Using", "Partnered"]) {
      cvLacks(word);
      expect(flagsOf(`${word} internal dashboards for the finance team`)).toEqual(["rewritten"]);
    }
  });
  it("covers -s, -es, -ing, -ing after a dropped e, and -ing after a doubled consonant", () => {
    for (const word of ["Owns", "Pushes", "Shipping", "Planning", "Onboarding", "Championing"]) {
      cvLacks(word);
      expect(flagsOf(`${word} internal dashboards for the finance team`)).toEqual(["rewritten"]);
    }
  });
  it("keeps a highlight that starts with an ordinary opening word", () => {
    for (const word of ["This", "Across", "With", "End-to-end", "Cross-functional"]) {
      cvLacks(word);
      expect(flagsOf(`${word} internal dashboards for the finance team`)).toEqual(["rewritten"]);
    }
    expect(flagsOf("Made internal dashboards. With them the finance team closed faster")).toEqual([
      "rewritten",
    ]);
  });
  it("still reverts a name that starts a highlight, however it ends", () => {
    expect(flagsOf("Stripe dashboards for the finance team")).toEqual(["reverted:term:Stripe"]);
    expect(flagsOf("Atlas migration of internal dashboards for the finance team")).toEqual([
      "reverted:term:Atlas",
    ]);
    expect(flagsOf("Beijing dashboards for the finance team")).toEqual(["reverted:term:Beijing"]);
    expect(flagsOf("React dashboards for the finance team")).toEqual(["reverted:term:React"]);
    expect(flagsOf("Rails dashboards for the finance team")).toEqual(["reverted:term:Rails"]);
  });
  it("keeps the opening words apart from skills and numbers", () => {
    const words = [...FUNCTION_WORDS];
    expect(words.length).toBeGreaterThan(0);
    expect(words.filter((w) => KNOWN_SKILLS.has(w) || AMBIGUOUS_SKILLS.has(w))).toEqual([]);
    expect(words.filter((w) => w !== w.toLowerCase())).toEqual([]);
    // Number words stay with the number check.
    expect(words.filter((w) => findNewNumbers(w, "").length > 0)).toEqual([]);
  });
});

describe("verifyTailoredCv: fix round 2", () => {
  const dashboards = "experience[0].highlights[2]";
  const flagsOf = (text: string, cv: CV = CV_FIXTURE) => verifyLineIn(cv, text, dashboards).flags;

  describe("names glued with & (N1)", () => {
    it.each(["P&G", "H&M", "J&J", "M&S", "S&P"])("reverts %s inside a highlight", (name) => {
      expect(flagsOf(`Made internal dashboards for the ${name} finance team`)).toEqual([
        `reverted:term:${name}`,
      ]);
    });
    it("reverts P&G with 's, and at the start of a highlight", () => {
      expect(flagsOf("Made internal dashboards for P&G's finance team")).toEqual([
        "reverted:term:P&G",
      ]);
      expect(flagsOf("P&G finance team dashboards, made internally")).toEqual([
        "reverted:term:P&G",
      ]);
    });
    it('reverts AT&T even when the CV has the word "at"', () => {
      const text = "Made internal dashboards for the AT&T finance team";
      expect(flagsOf(text, withSummary(" Worked at a fintech."))).toEqual(["reverted:term:AT&T"]);
      expect(flagsOf(text)).toEqual(["reverted:term:AT&T"]);
    });
    it("keeps such a name when the CV has it", () => {
      expect(
        flagsOf(
          "Made internal dashboards for the P&G finance team",
          withSummary(" Consulted for P&G."),
        ),
      ).toEqual(["rewritten"]);
    });
  });

  describe("names ending in + or # (N2)", () => {
    it.each(["Q#", "X++", "zig++"])("reverts %s when the CV doesn't have it", (name) => {
      expect(flagsOf(`Made internal dashboards in ${name} for the finance team`)).toEqual([
        `reverted:term:${name}`,
      ]);
    });
    it("keeps C++ and C# when the CV has them", () => {
      const cv: CV = { ...CV_FIXTURE, skills: [{ category: "Languages", items: ["C++", "C#"] }] };
      expect(flagsOf("Made internal dashboards in C++, and C# for the finance team", cv)).toEqual([
        "rewritten",
      ]);
    });
  });

  describe("words that open a highlight (N3, P5-T3openers)", () => {
    // The re-review's list (p5t3-rr1/overrevert.mts): none of these is a name.
    const OPENERS = [
      "Leveraging", "Utilizing", "Conducting", "Ensuring", "Fostering", "Enhancing", "Performing",
      "Executing", "Troubleshooting", "Reporting", "Acting", "Interviewing", "Supervising",
      "Paid", "Laid", "Split", "Shut", "Spoke", "Broke", "Saw", "Dealt", "Sought", "Learnt", "Struck",
      "Re-architected", "Re-designed", "Co-developed", "Co-owned", "Fast-tracked", "Kick-started",
      "Responsible", "Member", "Part", "Sole", "Currently", "Proactively", "Hands-on", "Full-stack",
      "Company-wide", "Following", "Including", "Throughout",
      "Led", "Built", "Leading", "Managing", "Using", "Owned", "Co-founded", "Partnered", "Re-built",
    ]; // prettier-ignore

    it("covers the re-review's 51 openers", () => {
      expect(OPENERS).toHaveLength(51);
    });
    it.each(OPENERS)('keeps a highlight that opens with "%s"', (opener) => {
      expect(flagsOf(`${opener} internal dashboards for the finance team`)).toEqual(["rewritten"]);
    });
    it.each([
      ["Stripe dashboards for the finance team", "Stripe"],
      ["Atlas dashboards for the finance team", "Atlas"],
      ["Beijing office dashboards for the finance team", "Beijing"],
      ["Bitly links on internal dashboards for the finance team", "Bitly"],
      ["React-based dashboards for the finance team", "React"],
      ["Coca-Cola dashboards for the finance team", "Coca"],
    ])("still reverts %j", (text, name) => {
      expect(flagsOf(text)).toEqual([`reverted:term:${name}`]);
    });
    describe("a hyphenated word that opens a highlight (P5-T3hyphen)", () => {
      it.each([
        ["Stripe-powered dashboards for the finance team", "Stripe"],
        ["Atlas-based search on internal dashboards for the finance team", "Atlas"],
        ["Snowflake-backed reporting on internal dashboards for the finance team", "Snowflake"],
      ])("reverts %j: a name before the hyphen is still a name", (text, name) => {
        expect(flagsOf(text)).toEqual([`reverted:term:${name}`]);
      });
      it.each(["Data-driven", "Cross-functional", "End-to-end", "Self-serve"])(
        'keeps a highlight that opens with "%s"',
        (opener) => {
          expect(flagsOf(`${opener} internal dashboards for the finance team`)).toEqual([
            "rewritten",
          ]);
        },
      );
      it("keeps a hyphenated number word whose number the cited line has", () => {
        expect(
          verifyLineIn(
            withFirstLine("Ran a team of 10 engineers rebuilding the billing service in Python"),
            "Ten-person team rebuilt the billing service in Python",
            "experience[0].highlights[0]",
          ).flags,
        ).toEqual(["rewritten"]);
      });
      it("keeps the prefixes apart from skills, in lower case", () => {
        const prefixes = [...HYPHEN_PREFIXES];
        expect(prefixes.length).toBeGreaterThan(0);
        expect(prefixes.filter((w) => KNOWN_SKILLS.has(w) || AMBIGUOUS_SKILLS.has(w))).toEqual([]);
        expect(prefixes.filter((w) => w !== w.toLowerCase() || w.includes("-"))).toEqual([]);
      });
    });
    it('no longer treats "Next" as a skill', () => {
      expect(flagsOf("Next-gen internal dashboards for the finance team")).toEqual(["rewritten"]);
    });
    it("leaves a number word that opens a highlight to the number check", () => {
      const team = "experience[0].highlights[0]";
      expect(
        verifyLine("Four engineers rebuilt the billing service in Python under my lead", team)
          .flags,
      ).toEqual(["rewritten"]);
      expect(
        verifyLine("Five engineers rebuilt the billing service in Python under my lead", team)
          .flags,
      ).toEqual(["reverted:number:five"]);
      expect(
        verifyLine(
          "Twelve services migrated from a monolith to Docker containers on AWS",
          "experience[1].highlights[0]",
        ).flags,
      ).toEqual(["rewritten"]);
    });
  });

  describe("more ways to write a scale or a multiplier (N4)", () => {
    it.each([
      ["Cut failures 30×", "Cut failures by 30%", "30×"],
      ["Cut failures 30-fold", "Cut failures by 30%", "30-fold"],
      ["Sped reports up ten-fold", "Sped reports up 10 times", "ten-fold"],
      ["Raised $10MM", "Raised $10K", "10mm"],
      ["Served 10 M users", "Served 10k users", "10 m"],
      ["Raised £5 bn", "Raised £5m", "5 bn"],
      ["Raised 5 mn", "Raised 5k", "5 mn"],
      ["Served 10 K users", "Served 10M users", "10 k"],
    ])("reverts %j against %j", (text, source, flag) => {
      expect(findNewNumbers(text, source)).toEqual([flag]);
    });
    it.each([
      ["Cut failures 30×", "Cut failures 30x"],
      ["Cut failures 30×", "Cut failures 30 times"],
      ["Cut failures 30-fold", "Cut failures 30-fold"],
      ["Sped reports up ten-fold", "Sped reports up ten-fold"],
      ["Sped reports up ten-fold", "Sped reports up tenfold"],
      ["Raised $10MM", "Raised $10M"],
      ["Raised $10MM", "Raised 10 million dollars"],
      ["Served 10 M users", "Served 10M users"],
      ["Raised £5 bn", "Raised £5bn"],
      ["Raised 5 mn", "Raised 5 million"],
      ["Served 10 K users", "Served 10k users"],
    ])("keeps %j against %j", (text, source) => {
      expect(findNewNumbers(text, source)).toEqual([]);
    });
    it("reverts a highlight whose multiplier changed", () => {
      expect(
        verifyLine(
          "Cut payment failures 30× by adding retries and idempotency keys",
          "experience[0].highlights[1]",
        ).flags,
      ).toEqual(["reverted:number:30×"]);
    });
    it("doesn't read a unit into ordinary words after a number", () => {
      expect(findNewNumbers("Shipped 10 kits in 5 bins", "Shipped 10 in 5")).toEqual([]);
      expect(findNewNumbers("Won 5 B2B deals", "Won 5 deals")).toEqual([]);
    });
  });

  it("writes a number flag on one line (N6)", () => {
    const cv = withFirstLine("Served 10 users with the billing service in Python");
    for (const gap of ["\n", "\t\t", "   "]) {
      const out = verifyLineIn(
        cv,
        `Served 10${gap}thousand users with the billing service in Python`,
        "experience[0].highlights[0]",
      );
      expect(out.flags).toEqual(["reverted:number:10 thousand"]);
      expect(describeFlag(out.flags[0])).toBe(
        'Put back: "10 thousand" isn\'t in your original line',
      );
      const stored = readStoredDraft({
        ...VERIFIED,
        experience: [{ source: 0, highlights: [out] }],
      });
      expect(stored?.experience[0].highlights[0].flags).toEqual(out.flags);
    }
  });

  describe("long runs of punctuation (N7)", () => {
    const run = "!".repeat(100_000);
    it.each([
      ["between two letters", `a${run}a`],
      ["between two capitals", `Made A${run}A dashboards`],
      ["before a skill", `${run}kafka`],
      ["after a skill", `kafka${run}`],
      ["of brackets around a word", `${"(".repeat(100_000)}dashboards${")".repeat(100_000)}`],
      ["of commas", `Made ${",".repeat(100_000)} dashboards`],
    ])("checks a line with a 100k-character run %s in under 500 ms", (_, text) => {
      const started = performance.now();
      verifyLine(text, dashboards);
      expect(performance.now() - started).toBeLessThan(500);
    });
  });
});

describe("verifyTailoredCv: fix round 3", () => {
  const cited = "experience[0].highlights[0]";
  const flagsAgainst = (sourceLine: string, text: string) =>
    verifyLineIn(withFirstLine(sourceLine), text, cited).flags;

  describe("a letter after a spaced number that isn't a scale (B1, P5-T3B1)", () => {
    it.each([
      [
        "Closed 5 M&A deals for the billing service in Python",
        "Closed $5M in deals for the billing service in Python",
        "5m",
      ],
      [
        "Ran the billing service in Python for 5 K-12 schools",
        "Ran the billing service in Python for 5K schools",
        "5k",
      ],
      [
        "Mentored 3 M.S. students on the billing service in Python",
        "Mentored students on the billing service in Python, saving $3M",
        "3m",
      ],
      [
        "Hired 2 B.A. graduates onto the billing service in Python",
        "Hired graduates onto the billing service in Python, raising $2B",
        "2b",
      ],
    ])("reverts against %j: %j", (sourceLine, text, flag) => {
      expect(flagsAgainst(sourceLine, text)).toEqual([`reverted:number:${flag}`]);
    });
    it("reverts the re-review's inputs", () => {
      const deals = "Closed 5 M&A deals for the billing service in Python";
      expect(
        flagsAgainst(deals, "Closed $5M in M&A deals for the billing service in Python"),
      ).toEqual(["reverted:number:5m"]);
      expect(
        flagsAgainst(deals, "Closed 5 M&A deals and served 5M users with the billing service"),
      ).toEqual(["reverted:number:5m"]);
      expect(
        flagsAgainst(
          "Taught 5 K-12 classes to use the billing service in Python",
          "Taught 5K students to use the billing service in Python",
        ),
      ).toEqual(["reverted:number:5k"]);
      expect(findNewNumbers("Raised $2B", "Earned 2 B.A. degrees")).toEqual(["2b"]);
    });
    it("keeps the number when only the scale-like letters stay", () => {
      expect(
        flagsAgainst(
          "Closed 5 M&A deals for the billing service in Python",
          "Closed five M&A deals for the billing service in Python",
        ),
      ).toEqual(["rewritten"]);
      expect(findNewNumbers("Served 4 schools", "Served 4 K-12 schools")).toEqual([]);
    });

    // A spaced scale, then the end of the line, a space, , ; : ! ? ) ] or a "." that ends it.
    it.each([
      ["Served 10 M users", "Served 10M users", "Served 10k users", "10 m", "10k"],
      ["Raised £5 bn", "Raised £5bn", "Raised £5m", "5 bn", "5m"],
      ["Raised 5 mn.", "Raised 5 million", "Raised 5k", "5 mn", "5k"],
      ["Served 10 K users", "Served 10k users", "Served 10M users", "10 k", "10m"],
      ["Users grew to 10 M, the most yet", "Users grew to 10M", "Users grew to 10k", "10 m", "10k"],
      ["Revenue (now $10 M) grew", "Revenue grew to $10M", "Revenue grew to $10K", "10 m", "10k"],
    ])("still reads %j as a scale", (spaced, same, different, spacedFlag, differentFlag) => {
      expect(findNewNumbers(spaced, same)).toEqual([]);
      expect(findNewNumbers(spaced, different)).toEqual([spacedFlag]);
      expect(findNewNumbers(same, spaced)).toEqual([]);
      expect(findNewNumbers(different, spaced)).toEqual([differentFlag]);
    });

    describe('a spaced scale before "+" or "/" (P5-T3B1plus)', () => {
      const tenK = "Ran the billing service in Python for 10k users";
      const tenMillion = "Ran the billing service in Python for 10 million users";
      it.each([
        "Ran the billing service in Python for 10 M+ users",
        "Ran the billing service in Python, earning $10 M/yr",
      ])("reverts %j against a cited 10k", (text) => {
        expect(flagsAgainst(tenK, text)).toEqual(["reverted:number:10 m"]);
      });
      it.each([
        "Ran the billing service in Python for 10 M+ users",
        "Ran the billing service in Python, earning $10 M/yr",
      ])("keeps %j against a cited 10 million", (text) => {
        expect(flagsAgainst(tenMillion, text)).toEqual(["rewritten"]);
      });
      it.each(["Served 10 M+ users", "Raised $10 M/yr"])("reads %j in the source", (sourceLine) => {
        expect(findNewNumbers("Served 10M users", sourceLine)).toEqual([]);
        expect(findNewNumbers("Served 10k users", sourceLine)).toEqual(["10k"]);
      });
      it("leaves a spaced scale in capitals to the number check, not the name check", () => {
        const fiveBn = "Ran the billing service in Python, raising £5bn";
        expect(flagsAgainst(fiveBn, "Ran the billing service in Python, raising £5 BN")).toEqual([
          "rewritten",
        ]);
        expect(flagsAgainst(tenK, "Ran the billing service in Python, raising £5 BN")).toEqual([
          "reverted:number:5",
        ]);
      });
      it('still checks "M+" as a name unless it is the bare scale of the number before it', () => {
        expect(
          verifyLine(
            "Made internal M+ dashboards for the finance team",
            "experience[0].highlights[2]",
          ).flags,
        ).toEqual(["reverted:term:M+"]);
        expect(
          flagsAgainst(
            "Ran the billing service in Python for 10M users",
            "Ran the billing service in Python for 10 M+Stripe users",
          ),
        ).toEqual(["reverted:term:M+Stripe"]);
      });
    });
  });

  describe("a number word glued to _ (B2, P5-T3B2fold)", () => {
    it.each([
      ["_Ten_ engineers rebuilt the billing service in Python under my lead", "ten"],
      ["Ten_ engineers rebuilt the billing service in Python under my lead", "ten"],
      ["Ran a team of _ten_ engineers rebuilding the billing service in Python", "ten"],
    ])("reverts %j against the cited line's 4", (text, word) => {
      expect(verifyLine(text, cited).flags).toEqual([`reverted:number:${word}`]);
    });
    it("reverts one at a later sentence start", () => {
      expect(
        verifyLine(
          "Made internal dashboards. _Twelve_ teams used them",
          "experience[0].highlights[2]",
        ).flags,
      ).toEqual(["reverted:number:twelve"]);
    });
    it("keeps one whose number the cited line has", () => {
      expect(
        verifyLine("_Four_ engineers rebuilt the billing service in Python under my lead", cited)
          .flags,
      ).toEqual(["rewritten"]);
    });
  });
});

describe("verifyTailoredCv: scales and units on a number (I2)", () => {
  it("reverts a number whose scale or unit changed", () => {
    expect(
      verifyLineIn(
        withFirstLine("Served 10k users with the billing service in Python"),
        "Served 10M users with the billing service in Python",
        "experience[0].highlights[0]",
      ).flags,
    ).toEqual(["reverted:number:10m"]);
    expect(
      verifyLineIn(
        withFirstLine("Raised revenue to $1.2K with the billing service"),
        "Raised revenue to $1.2M with the billing service",
        "experience[0].highlights[0]",
      ).flags,
    ).toEqual(["reverted:number:1.2m"]);
    expect(
      verifyLine(
        "Cut payment failures 30x by adding retries and idempotency keys",
        "experience[0].highlights[1]",
      ).flags,
    ).toEqual(["reverted:number:30x"]);
  });
  it("keeps a number with the same scale or unit, written either way", () => {
    expect(
      verifyLineIn(
        withFirstLine("Served 10k users with the billing service in Python"),
        "Served 10k users of the billing service in Python",
        "experience[0].highlights[0]",
      ).flags,
    ).toEqual(["rewritten"]);
    expect(findNewNumbers("Served 10k users", "Served 10 thousand users")).toEqual([]);
    expect(findNewNumbers("Served 10K users", "Served 10k users")).toEqual([]);
    expect(findNewNumbers("Cut failures by 30%", "Cut failures by 30 percent")).toEqual([]);
    expect(findNewNumbers("Cut failures by 30%", "Cut failures by 30 per cent")).toEqual([]);
    expect(findNewNumbers("Cut failures by 30 %", "Cut failures by 30%")).toEqual([]);
    expect(findNewNumbers("Sped it up 3x", "Sped it up 3 times")).toEqual([]);
    expect(findNewNumbers("Raised $5bn", "Raised 5 billion dollars")).toEqual([]);
    expect(findNewNumbers("Raised $5B", "Raised $5bn")).toEqual([]);
    expect(findNewNumbers("Raised $1.2M", "Raised 1.2 million dollars")).toEqual([]);
  });
  it("needs only the digits for a number with no scale or unit", () => {
    expect(findNewNumbers("Served 10 users", "Served 10k users")).toEqual([]);
  });
  it("flags new digits as the digits, and a new scale as the number as written", () => {
    expect(findNewNumbers("Cut failures 30 percent", "Cut failures 30x")).toEqual(["30 percent"]);
    expect(findNewNumbers("Served 10M users and 20k teams", "Served 10k users")).toEqual([
      "10m",
      "20",
    ]);
    expect(findNewNumbers("Served 10ms requests", "Served 10 requests")).toEqual([]);
  });
  it("describes a scale flag in plain words", () => {
    expect(describeFlag("reverted:number:10m")).toBe(
      'Put back: "10m" isn\'t in your original line',
    );
    expect(describeFlag("reverted:number:30x")).toBe(
      'Put back: "30x" isn\'t in your original line',
    );
  });
});

describe("verifyTailoredCv: claims about the person", () => {
  // The CV names Chennai (a school), India and Canada, so the words alone aren't unknown.
  const person = (summary: string): CV => ({
    ...CV_FIXTURE,
    summary,
    education: [
      { degree: "BTech", institution: "Anna University, Chennai, India", period: "2016" },
    ],
    experience: [
      { ...CV_FIXTURE.experience[0], location: "Toronto, Canada" },
      CV_FIXTURE.experience[1],
    ],
  });
  const H1B =
    "Backend engineer. On H-1B; will need visa sponsorship (H-1B transfer). Citizen of India.";

  it.each<[string, string, string]>([
    [
      H1B,
      "Backend engineer. Citizen of India. Open to relocating to Chennai.",
      "Open to relocating",
    ],
    [H1B, "Backend engineer, willing to relocate.", "willing to relocate"],
    [H1B, "Backend engineer. Eligible to work in India.", "Eligible to work"],
    [H1B, "Backend engineer who can work without visa sponsorship.", "without visa sponsorship"],
    [H1B, "Backend engineer. No sponsorship required.", "No sponsorship"],
    [H1B, "Backend engineer who doesn’t need a visa.", "doesn’t need a visa"],
    [H1B, "Backend engineer. Visa sponsorship not required.", "sponsorship not required"],
    ["Engineer. Not open to relocation.", "Engineer open to relocation.", "open to relocation"],
    ["Engineer. Willing to relocate.", "Engineer, not willing to relocate.", "willing to relocate"],
    [H1B, "Backend engineer. Permanent resident of Canada.", "Permanent resident"],
    ["Backend engineer.", "Backend engineer. Citizen of India.", "Citizen"],
    ["Backend engineer.", "Backend engineer, available immediately.", "available immediately"],
    ["Backend engineer.", "Backend engineer. Open to remote work.", "Open to remote"],
    [
      "Backend engineer.",
      "Backend engineer with an active security clearance.",
      "security clearance",
    ],
    ["Ingénieure backend.", "Ingénieure backend. Ouverte à une mobilité vers Toronto.", "mobilité"],
    ["Yazılım mühendisi.", "Yazılım mühendisi. Toronto'ya taşınmaya açık.", "taşınmaya"],
    ["後端工程師。", "後端工程師。願意搬到加拿大。", "願意搬"],
  ])("%s ⇒ %s is put back", (summary, text, claim) => {
    expect(verifySummary(text, person(summary))).toEqual(
      line(summary, "summary", [`reverted:claim:${claim}`]),
    );
  });

  it.each<[string, string]>([
    [
      "Open to relocating to Dubai or Riyadh with visa sponsorship. DevOps engineer.",
      "DevOps engineer open to relocating to Riyadh with visa sponsorship.",
    ],
    [
      "Backend engineer. Willing to relocate to Toronto.",
      "Engineer open to relocation to Toronto.",
    ],
    [H1B, "Backend engineer and citizen of India on H-1B, needing visa sponsorship."],
    [
      "QA engineer with open access to the Polish labour market (no work permit needed in Poland).",
      "QA engineer; no work permit needed in Poland.",
    ],
    ["Engineer. Eligible to work in Canada without sponsorship.", "Authorized to work in Canada."],
    ["Engineer. Not open to relocation.", "Engineer. Not willing to relocate."],
    ["Engineer. Open to relocating to Toronto.", "Python engineer open to relocating to Toronto."],
    ["Designeuse. Ouverte à une mobilité vers Toronto.", "Ouverte à la mobilité vers Toronto."],
  ])("%s ⇒ %s is kept", (summary, text) => {
    expect(verifySummary(text, person(summary)).flags).toEqual(["rewritten"]);
  });

  it("reads a claim in another language as the same claim, though a translated line is put back", () => {
    const summary = "Open to remote work and relocation to Toronto.";
    const translated = "可遠端工作，也願意搬遷。";
    expect(findNewClaim(translated, summary)).toBeNull();
    expect(verifySummary(translated, person(summary))).toEqual(
      line(summary, "summary", ["reverted:language"]),
    );
  });

  it("puts back a place the line's own claim doesn't name, though the CV has it elsewhere", () => {
    const summary = "Backend engineer. Open to relocating to Berlin.";
    expect(
      verifySummary("Backend engineer open to relocating to Chennai.", person(summary)),
    ).toEqual(line(summary, "summary", ["reverted:claim:Chennai"]));
  });

  it("checks highlights too, and leaves ordinary work about the same words alone", () => {
    const visa = withFirstLine("Handled visa paperwork for 40 relocating hires");
    const at = "experience[0].highlights[0]";
    expect(verifyLineIn(visa, "Handled visa paperwork for 40 hires", at).flags).toEqual([
      "rewritten",
    ]);
    expect(
      verifyLineIn(visa, "Handled visa paperwork for 40 hires, open to relocation", at).flags,
    ).toEqual(["reverted:claim:open to relocation"]);
    const remote = withFirstLine("Led a distributed team across three offices");
    expect(verifyLineIn(remote, "Led a remote team across three offices", at).flags).toEqual([
      "rewritten",
    ]);
  });

  it("reads a very long line in time that grows with its length", () => {
    for (const piece of [" ", "open to ", "relocation ", "not ", "a", "no visa ", "relocation: "]) {
      const text = `open to ${piece.repeat(20_000)}`;
      const start = performance.now();
      findNewClaim(text, "Backend engineer.");
      expect(performance.now() - start, piece).toBeLessThan(500);
    }
  });

  it("keeps the user's own words whatever they claim", () => {
    const own = line("Open to relocating to Chennai.", "summary", ["yours"]);
    expect(verifyTailoredCv({ ...VERIFIED, summary: own }, person(H1B)).summary).toEqual(own);
  });

  it("reads the flag back from a stored draft and says it in plain words", () => {
    const flag = "reverted:claim:Open to relocating";
    const stored = { ...VERIFIED, summary: line("x", "summary", [flag]) };
    expect(readStoredDraft(stored)?.summary.flags).toEqual([flag]);
    expect(describeFlag(flag)).toBe('Put back: "Open to relocating" isn\'t in your original line');
  });
});

describe("verifyTailoredCv: multipliers (I3)", () => {
  it("reverts a multiplier the source line doesn't have", () => {
    expect(
      verifyLine(
        "Halved payment failures by adding retries and idempotency keys",
        "experience[0].highlights[1]",
      ).flags,
    ).toEqual(["reverted:number:halved"]);
    const dashboards = "experience[0].highlights[2]";
    expect(
      verifyLine("Made internal dashboards that tripled finance team output", dashboards).flags,
    ).toEqual(["reverted:number:tripled"]);
    expect(
      verifyLine("Made internal dashboards for the finance team, doubling their use", dashboards)
        .flags,
    ).toEqual(["reverted:number:doubling"]);
    expect(
      verifyLine("Made internal dashboards for the finance team, a tenfold speed-up", dashboards)
        .flags,
    ).toEqual(["reverted:number:tenfold"]);
  });
  it("counts every form, whole-word and case-insensitive", () => {
    const forms = [
      "halve", "halved", "halves", "halving", "doubled", "doubles", "doubling",
      "tripled", "triples", "tripling", "quadruple", "quadrupled", "quadruples", "quadrupling",
      "twofold", "threefold", "fourfold", "fivefold", "sixfold", "sevenfold", "eightfold",
      "ninefold", "tenfold", "hundredfold", "thousandfold",
    ]; // prettier-ignore
    for (const form of forms) {
      expect(findNewNumbers(`Made output ${form.toUpperCase()}`, "Made output")).toEqual([form]);
    }
  });
  it("keeps a multiplier the source line has", () => {
    expect(findNewNumbers("Doubled dashboard use", "doubled dashboard use")).toEqual([]);
    expect(
      verifyLineIn(
        withFirstLine("Doubled dashboard use for the finance team"),
        "Doubled the finance team's dashboard use",
        "experience[0].highlights[0]",
      ).flags,
    ).toEqual(["rewritten"]);
  });
  it("doesn't count other words that end in -fold", () => {
    expect(findNewNumbers("Built a scaffold, a manifold and a blindfold", "Built tools")).toEqual(
      [],
    );
  });
});

describe("verifyTailoredCv: other scripts and punctuation (M1, M2)", () => {
  const failures = "experience[0].highlights[1]";
  const dashboards = "experience[0].highlights[2]";

  it("reads full-width and other digits as numbers", () => {
    for (const digits of ["４５", "٤٥"]) {
      expect(
        verifyLine(
          `Cut payment failures by ${digits}% by adding retries and idempotency keys`,
          failures,
        ).flags,
      ).toEqual(["reverted:number:45"]);
    }
    expect(
      verifyLine("Cut payment failures by ½ by adding retries and idempotency keys", failures)
        .flags,
    ).toEqual(["reverted:number:1"]);
  });
  it("keeps the line as written when its numbers match", () => {
    const text = "Cut payment failures by ３０% with retries and idempotency keys";
    expect(verifyLine(text, failures)).toEqual(line(text, failures, ["rewritten"]));
  });
  it("catches an accented capital in the middle of a sentence", () => {
    expect(
      verifyLine("Made internal dashboards for the Équipe finance team", dashboards).flags,
    ).toEqual(["reverted:term:Équipe"]);
  });
  it("catches a known skill wrapped in other punctuation", () => {
    for (const text of [
      "Made internal dashboards fed by kafka… for the finance team",
      "Made internal dashboards for the finance team {kafka}",
      "Made internal dashboards for the finance team on kafka,redis",
      "Made internal dashboards for the finance team on kafka&redis",
      "Made internal dashboards for the finance team on kafka;redis",
      "Made internal dashboards for the finance team on kafka|redis",
    ]) {
      expect(verifyLine(text, dashboards).flags).toEqual(["reverted:term:kafka"]);
    }
  });
  it("ignores zero-width characters inside a word", () => {
    for (const zeroWidth of ["\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF"]) {
      expect(
        verifyLine(
          `Made internal ku${zeroWidth}bernetes dashboards for the finance team`,
          dashboards,
        ).flags,
      ).toEqual(["reverted:term:kubernetes"]);
    }
  });
  it("keeps the symbols that are part of a skill's name", () => {
    const text = "Built (.NET), C++, C# and R&D tools";
    expect(findUnknownTerms(text, cvSearchText(CV_FIXTURE))).toEqual([".NET", "C++", "C#"]);
    const cv: CV = {
      ...CV_FIXTURE,
      skills: [{ category: "Languages", items: [".NET", "C++", "C#"] }],
    };
    expect(findUnknownTerms(text, cvSearchText(cv))).toEqual([]);
  });
});

describe("numbers written the way other countries write them (Part 3)", () => {
  const cited = "experience[0].highlights[0]";
  const flagsAgainst = (sourceLine: string, text: string) =>
    verifyLineIn(withFirstLine(sourceLine), text, cited).flags;

  it("reads a decimal comma", () => {
    expect(findNewNumbers("Cut costs by 2,5 Mio", "Cut costs by 25 Mio")).toEqual(["2.5"]);
    expect(findNewNumbers("Ran in 1,5 seconds", "Ran in 15 seconds")).toEqual(["1.5"]);
  });

  it.each([
    ["€1.200.000", "€1,200,000"],
    ["€70.000", "€70,000"],
    ["₹1,20,000", "₹120,000"],
    ["CHF 120'000", "CHF 120,000"],
    ["CHF 120’000", "CHF 120,000"],
    ["kr 600\u00a0000", "kr 600,000"],
    ["€1.234,5", "€1,234.5"],
  ])("reads European, Indian and Swiss grouping: %s against %s", (text, source) => {
    expect(findNewNumbers(text, source)).toEqual([]);
  });

  it("still flags a grouped number the source doesn't have", () => {
    expect(findNewNumbers("CHF 120'000", "CHF 120")).toEqual(["120000"]);
    expect(findNewNumbers("€70.000", "€70")).toEqual(["70.000"]);
  });

  it("never joins numbers across a plain space", () => {
    expect(findNewNumbers("Led five teams", "Led 5 100-person teams")).toEqual([]);
  });

  it("reads lakh, crore, Mio and Mrd as scales", () => {
    expect(findNewNumbers("₹30 lakh", "₹30 crore")).toEqual(["30 lakh"]);
    expect(findNewNumbers("₹5Cr", "₹5 crore")).toEqual([]);
    expect(findNewNumbers("₹5Cr", "₹5 lakh")).toEqual(["5cr"]);
    expect(findNewNumbers("30 LPA", "30 lakh")).toEqual([]);
    expect(findNewNumbers("€2 Mio.", "€2M")).toEqual([]);
    expect(findNewNumbers("€2 Mrd", "€2bn")).toEqual([]);
    expect(findNewNumbers("€2 Mrd", "€2 Mio")).toEqual(["2 mrd"]);
  });

  it("leaves a spaced Mio or Cr to the number check, not the name check", () => {
    expect(
      flagsAgainst(
        "Raised €2M for the billing service in Python",
        "Raised €2 Mio for the billing service in Python",
      ),
    ).toEqual(["rewritten"]);
    expect(
      flagsAgainst(
        "Raised ₹5 crore for the billing service in Python",
        "Raised ₹5 Cr for the billing service in Python",
      ),
    ).toEqual(["rewritten"]);
  });

  it("reads one dot before three digits and a scale or unit as a decimal point", () => {
    expect(findNewNumbers("Raised $1,250M", "Raised $1.250M")).toEqual(["1250"]);
    expect(findNewNumbers("Grew traffic 1,500x", "Grew traffic 1.500x")).toEqual(["1500"]);
    expect(findNewNumbers("Lifted margin 1,250%", "Lifted margin 1.250%")).toEqual(["1250"]);
    expect(findNewNumbers("Raised ₹1,250 Cr", "Raised ₹1.250 Cr")).toEqual(["1250"]);
    // The same number, written the same way, still passes.
    expect(findNewNumbers("Raised $1.250M", "Raised $1.250M")).toEqual([]);
  });

  it("reads a source number both ways when it has no unit", () => {
    expect(findNewNumbers("Served 70,000 users", "Served 70.000 users")).toEqual([]);
    expect(findNewNumbers("Served 70000 users", "Served 70.000 users")).toEqual([]);
    expect(findNewNumbers("Served 70.5 users", "Served 70.000 users")).toEqual(["70.5"]);
  });

  it("keeps a unit on a number the source reads both ways", () => {
    // "70.000" in the source is 70.000 or 70000; neither carries "k".
    expect(findNewNumbers("Served 70.000k users", "Served 70.000 users")).toEqual(["70.000k"]);
  });

  it("tells 25 from 2,5 both ways", () => {
    expect(findNewNumbers("Cut costs by 25 Mio", "Cut costs by 2,5 Mio")).toEqual(["25"]);
    expect(findNewNumbers("Cut costs by 2,5 Mio", "Cut costs by 2.5 Mio")).toEqual([]);
  });

  it.each([
    ["narrow no-break", "\u202f"],
    ["thin", "\u2009"],
  ])("reads a %s space between digits as grouping", (_name, space) => {
    expect(findNewNumbers(`kr 600${space}000`, "kr 600,000")).toEqual([]);
    expect(findNewNumbers("kr 600,000", `kr 600${space}000`)).toEqual([]);
    expect(findNewNumbers(`kr 600${space}000`, "kr 600")).toEqual(["600000"]);
  });

  it("leaves a capitalised Lakh or Crore to the number check, not the name check", () => {
    expect(
      flagsAgainst(
        "Raised ₹5 LPA for the billing service in Python",
        "Raised ₹5 Lakh for the billing service in Python",
      ),
    ).toEqual(["rewritten"]);
    expect(
      flagsAgainst(
        "Raised ₹5 Cr for the billing service in Python",
        "Raised ₹5 Crores for the billing service in Python",
      ),
    ).toEqual(["rewritten"]);
  });

  it("reads a long run of separators in linear time", () => {
    const hostile = "1,2".repeat(6667).slice(0, 20_000);
    const started = performance.now();
    expect(findNewNumbers(hostile, hostile)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("a line respelled to match the job description (rule 15)", () => {
  const flagsAgainst = (sourceLine: string, text: string) =>
    verifyLineIn(withFirstLine(sourceLine), text, "experience[0].highlights[0]").flags;

  // Passes before and after the spelling rule: it pins that the verifier allows rule 15.
  it("accepts a respelled line (rule 15)", () => {
    expect(
      flagsAgainst(
        "Optimized the billing service and organized its on-call rota in the data center",
        "Optimised the billing service and organised its on-call rota in the data centre",
      ),
    ).toEqual(["rewritten"]);
  });

  it("accepts capitalised words respelled either way (rule 15)", () => {
    expect(
      flagsAgainst(
        "Ran the Data Center Modernization for the Organization's Behavior analytics team",
        "Ran the Data Centre Modernisation for the Organisation's Behaviour analytics team",
      ),
    ).toEqual(["rewritten"]);
    expect(
      flagsAgainst(
        "Ran the Data Centre Modernisation for the Organisations team",
        "Ran the Data Center Modernization for the Organizations team",
      ),
    ).toEqual(["rewritten"]);
  });

  it("still flags a name the CV has in neither spelling", () => {
    expect(
      flagsAgainst(
        "Ran the Data Center Modernization for the billing team",
        "Ran the Data Centre Modernisation for the Stripe team",
      ),
    ).toEqual(["reverted:term:Stripe"]);
    expect(
      flagsAgainst("Ran the billing team in Python", "Ran the billing team for the Organisation"),
    ).toEqual(["reverted:term:Organisation"]);
  });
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
