import { describe, expect, it } from "vitest";

import {
  parseEligibility,
  quoteFound,
  readEligibilityFacts,
  replaceEligibilitySection,
  type EligibilityFacts,
} from "../src/lib/eligibility.js";

const JD = [
  "We’re hiring a Backend Engineer in Austin, TX.",
  "- 5+\u00a0years of backend experience with Go or Java.",
  "- Candidates must be authorized to work in the United States without",
  "  sponsorship; we are unable to sponsor visas for this role.",
  "- Fluency in German is required.",
  "Full-time — no relocation support.",
  "We’re an equal opportunity employer.",
].join("\n");

const withSection = (lines: string[]) =>
  `## F) INTERVIEW PREP\n| # |\n\n## ELIGIBILITY\n${lines.join("\n")}\n\n## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n`;

const ANSWER = withSection([
  'SPONSORSHIP: NO — "we are unable to sponsor visas for this role"',
  'WORK_AUTHORIZATION: United States — "must be authorized to work in the United States without sponsorship"',
  'MIN_YEARS: 5 — "5+ years of backend experience"',
  "CLEARANCE: NO — none",
  "REMOTE_SCOPE: NOT_REMOTE — none",
  'LANGUAGES: German — "Fluency in German is required"',
]);

const SPONSOR_LINE = 'SPONSORSHIP: NO — "we are unable to sponsor visas for this role"';
const YEARS_LINE = 'MIN_YEARS: 5 — "5+ years of backend experience"';

/** The template the prompt shows the model, copied back verbatim. */
const TEMPLATE_LINES = [
  'SPONSORSHIP: YES | NO | UNKNOWN — "<exact quote from the posting, or none>"',
  'WORK_AUTHORIZATION: <countries required, or NONE> — "<quote or none>"',
  'MIN_YEARS: <number or NONE> — "<quote or none>"',
  'CLEARANCE: YES | NO — "<quote or none>"',
  'REMOTE_SCOPE: ANYWHERE | NOT_REMOTE | <comma-separated countries> — "<quote or none>"',
  'LANGUAGES: <required non-English languages, or NONE> — "<quote or none>"',
];

/** Parse a section made of just these lines against `jd` and return the facts. */
function facts(lines: string[], jd = JD): EligibilityFacts {
  const out = parseEligibility(withSection(lines), jd);
  if (!out) throw new Error("expected facts, got null");
  return out;
}

describe("parseEligibility", () => {
  it("reads all six facts with their quotes", () => {
    expect(parseEligibility(ANSWER, JD)).toEqual({
      sponsorship: { value: "no", quote: "we are unable to sponsor visas for this role" },
      workAuthorization: {
        value: ["United States"],
        quote: "must be authorized to work in the United States without sponsorship",
      },
      minYears: { value: 5, quote: "5+ years of backend experience" },
      clearance: { value: false, quote: null },
      remoteScope: { value: "not_remote", quote: null },
      languages: { value: ["German"], quote: "Fluency in German is required" },
    });
  });

  it("returns null without an ELIGIBILITY section", () => {
    const report = "## F) INTERVIEW PREP\n| # |\n\n## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n";
    expect(parseEligibility(report, JD)).toBeNull();
  });

  it("returns null when every line in the section is a template echo", () => {
    expect(parseEligibility(withSection(TEMPLATE_LINES), JD)).toBeNull();
  });

  it("returns null for an ELIGIBILITY section with no fact lines", () => {
    expect(parseEligibility(withSection(["Nothing to report."]), JD)).toBeNull();
  });

  it("ignores a copied template line", () => {
    const out = facts([
      TEMPLATE_LINES[0] as string,
      'WORK_AUTHORIZATION: United States — "must be authorized to work in the United States without sponsorship"',
      YEARS_LINE,
      "CLEARANCE: NO — none",
      "REMOTE_SCOPE: NOT_REMOTE — none",
      'LANGUAGES: German — "Fluency in German is required"',
    ]);
    expect(out.sponsorship).toEqual({ value: "unknown", quote: null });
    expect(out.minYears).toEqual({ value: 5, quote: "5+ years of backend experience" });
  });

  it("skips any value containing | or <", () => {
    expect(facts([YEARS_LINE, "CLEARANCE: YES | NO — none"]).clearance.value).toBe(false);
    expect(facts([YEARS_LINE, "LANGUAGES: <language> — none"]).languages.value).toEqual([]);
  });

  it("lets a later real line win over an earlier template echo for the same key", () => {
    const out = facts([TEMPLATE_LINES[0] as string, SPONSOR_LINE, YEARS_LINE]);
    expect(out.sponsorship).toEqual({
      value: "no",
      quote: "we are unable to sponsor visas for this role",
    });
  });

  it("accepts bold keys, bullets, en dashes, unspaced em dashes and curly quotes", () => {
    const out = facts([
      "- **SPONSORSHIP:** NO – “we are unable to sponsor visas for this role”",
      'MIN_YEARS: 5—"5+ years of backend experience"',
    ]);
    expect(out.sponsorship).toEqual({
      value: "no",
      quote: "we are unable to sponsor visas for this role",
    });
    expect(out.minYears).toEqual({ value: 5, quote: "5+ years of backend experience" });
  });

  it("accepts spaced, lower-case and British-spelt keys", () => {
    const out = facts(["Work authorisation: Canada", "min years: 4", "**Remote Scope:** UK"]);
    expect(out.workAuthorization.value).toEqual(["Canada"]);
    expect(out.minYears.value).toBe(4);
    expect(out.remoteScope.value).toEqual(["UK"]);
  });

  it("does not split a value at a dash inside it", () => {
    const jd = `${JD}\nWe want 3–5 years of experience.`;
    const out = facts(['MIN_YEARS: 3–5 — "3–5 years"'], jd);
    expect(out.minYears).toEqual({ value: 3, quote: "3–5 years" });
  });

  it("reads a quote written without quote marks after a spaced dash", () => {
    const out = facts([
      "LANGUAGES: German — Fluency in German is required",
      "SPONSORSHIP: NO – we are unable to sponsor visas for this role.",
    ]);
    expect(out.languages).toEqual({ value: ["German"], quote: "Fluency in German is required" });
    expect(out.sponsorship).toEqual({
      value: "no",
      quote: "we are unable to sponsor visas for this role.",
    });
  });

  it("checks an unmarked quote like any other, and keeps a dash inside the value", () => {
    const jd = `${JD}\nWe want 3–5 years of experience.`;
    const out = facts(["MIN_YEARS: 3–5 — 3–5 years of experience"], jd);
    expect(out.minYears).toEqual({ value: 3, quote: "3–5 years of experience" });

    const unverified = facts(["MIN_YEARS: 3–5 — 9–12 years of experience"], jd);
    expect(unverified.minYears).toEqual({ value: 3, quote: null });
    const invented = facts(["LANGUAGES: French — Fluency in French is required"]);
    expect(invented.languages).toEqual({ value: ["French"], quote: null });
  });

  it("drops an unverified SPONSORSHIP: NO to UNKNOWN", () => {
    const out = facts(['SPONSORSHIP: NO — "this role is not eligible for visa sponsorship"']);
    expect(out.sponsorship).toEqual({ value: "unknown", quote: null });
  });

  it("drops SPONSORSHIP: NO when its quote isn't about sponsorship", () => {
    const out = facts(['SPONSORSHIP: NO — "We’re an equal opportunity employer"']);
    expect(out.sponsorship).toEqual({ value: "unknown", quote: null });
  });

  it("drops SPONSORSHIP: NO when the topic word only appears inside another word", () => {
    const jd = `${JD}\nCompany-sponsored lunches every Friday. It is advisable to apply early.`;
    for (const quote of ["company-sponsored lunches", "it is advisable to apply early"]) {
      const out = facts([`SPONSORSHIP: NO — "${quote}"`], jd);
      expect(out.sponsorship).toEqual({ value: "unknown", quote: null });
    }
  });

  it("keeps SPONSORSHIP: NO when the quote names sponsorship, visas or work authorization", () => {
    const jd = `${JD}\nNo H-1B support. Work authorization is required. US citizens only.`;
    for (const quote of ["No H-1B support", "Work authorization is required", "US citizens only"]) {
      const out = facts([`SPONSORSHIP: NO — "${quote}"`], jd);
      expect(out.sponsorship).toEqual({ value: "no", quote });
    }
  });

  it("drops SPONSORSHIP: NO when its quote has no restrictive wording", () => {
    const jd = `${JD}\nWe offer visa sponsorship for strong candidates.`;
    const out = facts(['SPONSORSHIP: NO — "We offer visa sponsorship"'], jd);
    expect(out.sponsorship).toEqual({ value: "unknown", quote: null });
  });

  it("keeps SPONSORSHIP: NO when its quote says the restriction in any of its forms", () => {
    const quotes = [
      "must be authorized to work in the United States without sponsorship",
      "Visa sponsorship is not available",
      "We cannot sponsor visas",
      "We can’t sponsor work visas",
      "We won’t sponsor visas for this role",
      "Sponsorship will not be provided",
      "Applicants require existing work authorization",
      "Valid work authorization is a requirement",
    ];
    const jd = `${JD}\n${quotes.join("\n")}`;
    for (const quote of quotes) {
      const out = facts([`SPONSORSHIP: NO — "${quote}"`], jd);
      expect(out.sponsorship, quote).toEqual({ value: "no", quote });
    }
  });

  it("skips a template echo written with slashes", () => {
    expect(parseEligibility(withSection(['SPONSORSHIP: YES/NO/UNKNOWN — "none"']), JD)).toBeNull();
    const out = facts([YEARS_LINE, "CLEARANCE: YES/NO — none", "CLEARANCE: yes / no — none"]);
    expect(out.clearance).toEqual({ value: false, quote: null });
    const later = facts(["SPONSORSHIP: YES / NO / UNKNOWN", SPONSOR_LINE]);
    expect(later.sponsorship.value).toBe("no");
  });

  it("keeps SPONSORSHIP: YES with its value when the quote can't be verified", () => {
    const out = facts(['SPONSORSHIP: YES — "we sponsor H-1B visas for all hires"']);
    expect(out.sponsorship).toEqual({ value: "yes", quote: null });
  });

  it("keeps other facts without an unverified quote", () => {
    const out = facts(['MIN_YEARS: 8 — "8+ years of experience"']);
    expect(out.minYears).toEqual({ value: 8, quote: null });
  });

  describe("reads each value form", () => {
    it("MIN_YEARS", () => {
      expect(facts(["MIN_YEARS: NONE"]).minYears.value).toBeNull();
      expect(facts(["MIN_YEARS: 3-5"]).minYears.value).toBe(3);
      expect(facts(["MIN_YEARS: 3–5"]).minYears.value).toBe(3);
      expect(facts(["MIN_YEARS: 5+ years."]).minYears.value).toBe(5);
      expect(facts(["MIN_YEARS: 60"]).minYears.value).toBeNull();
      expect(facts(["MIN_YEARS: 0"]).minYears.value).toBeNull();
    });

    it("LANGUAGES", () => {
      expect(facts(["LANGUAGES: English, Spanish"]).languages.value).toEqual(["Spanish"]);
      expect(facts(["LANGUAGES: German and French"]).languages.value).toEqual(["German", "French"]);
      expect(facts(["LANGUAGES: German, and French"]).languages.value).toEqual([
        "German",
        "French",
      ]);
      expect(facts(["LANGUAGES: English"]).languages.value).toEqual([]);
      expect(facts(["LANGUAGES: NONE"]).languages.value).toEqual([]);
    });

    it("REMOTE_SCOPE", () => {
      expect(facts(["REMOTE_SCOPE: US, Canada"]).remoteScope.value).toEqual(["US", "Canada"]);
      expect(facts(["REMOTE_SCOPE: US or Canada"]).remoteScope.value).toEqual(["US", "Canada"]);
      expect(facts(["REMOTE_SCOPE: ANYWHERE"]).remoteScope.value).toBe("anywhere");
      expect(facts(["REMOTE_SCOPE: anywhere."]).remoteScope.value).toBe("anywhere");
      expect(facts(["REMOTE_SCOPE: NONE"]).remoteScope.value).toBe("not_remote");
    });

    it.each([
      "NOT_REMOTE",
      "Not remote",
      "HYBRID",
      "hybrid",
      "ONSITE",
      "ON-SITE",
      "on-site",
      "ON SITE",
      "IN-OFFICE",
      "IN OFFICE",
      "Hybrid (3 days a week)",
    ])("REMOTE_SCOPE: %s means not remote", (value) => {
      expect(facts([`REMOTE_SCOPE: ${value}`]).remoteScope.value).toBe("not_remote");
    });

    it("WORK_AUTHORIZATION", () => {
      expect(facts(["WORK_AUTHORIZATION: NONE"]).workAuthorization.value).toEqual([]);
      expect(facts(["WORK_AUTHORIZATION: United States; Canada"]).workAuthorization.value).toEqual([
        "United States",
        "Canada",
      ]);
    });

    it("CLEARANCE", () => {
      expect(facts(["CLEARANCE: YES"]).clearance.value).toBe(true);
      expect(facts(["CLEARANCE: **yes**"]).clearance.value).toBe(true);
      expect(facts(["CLEARANCE: NO"]).clearance.value).toBe(false);
    });

    it("SPONSORSHIP", () => {
      expect(facts(["SPONSORSHIP: YES"]).sponsorship.value).toBe("yes");
      expect(facts(["SPONSORSHIP: Unknown."]).sponsorship.value).toBe("unknown");
      expect(facts(["SPONSORSHIP: maybe"]).sponsorship.value).toBe("unknown");
    });

    it("a missing line gives that fact's quiet default", () => {
      expect(facts([YEARS_LINE])).toEqual({
        sponsorship: { value: "unknown", quote: null },
        workAuthorization: { value: [], quote: null },
        minYears: { value: 5, quote: "5+ years of backend experience" },
        clearance: { value: false, quote: null },
        remoteScope: { value: "not_remote", quote: null },
        languages: { value: [], quote: null },
      });
    });
  });
});

describe("quoteFound", () => {
  it("ignores case, spacing, smart quotes and dashes", () => {
    expect(quoteFound("we're hiring a backend engineer", JD)).toBe(true); // straight vs curly apostrophe
    expect(quoteFound("FULL-TIME - NO RELOCATION SUPPORT", JD)).toBe(true); // em dash vs hyphen
    expect(quoteFound("we are unable to sponsor visas for this role.", JD)).toBe(true); // trailing period
  });

  it("rejects text the posting doesn't contain", () => {
    expect(quoteFound("we sponsor H-1B visas", JD)).toBe(false);
    expect(quoteFound("must be authorized ... without sponsorship", JD)).toBe(false); // pieces joined with an ellipsis
    expect(quoteFound("visas", JD)).toBe(false); // under 2 words or 8 characters
  });
});

describe("replaceEligibilitySection", () => {
  // The model invented the MIN_YEARS quote; everything else is real.
  const invented = withSection([
    SPONSOR_LINE,
    'MIN_YEARS: 8 — "8+ years of experience"',
    "CLEARANCE: NO — none",
  ]);

  it("rewrites the report with verified quotes only", () => {
    const parsed = facts([SPONSOR_LINE, 'MIN_YEARS: 8 — "8+ years of experience"']);
    const out = replaceEligibilitySection(invented, parsed);

    expect(out).not.toContain("8+ years of experience");
    expect(out).toContain("- MIN_YEARS: 8 — none");
    expect(out).toContain('- SPONSORSHIP: NO — "we are unable to sponsor visas for this role"');
    expect(out.startsWith("## F) INTERVIEW PREP\n| # |\n\n## ELIGIBILITY\n")).toBe(true);
    expect(out.endsWith("\n\n## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n")).toBe(true);
    expect(parseEligibility(out, JD)).toEqual(parsed);
  });

  it("round-trips every fact through the rewritten section", () => {
    const parsed = parseEligibility(ANSWER, JD) as EligibilityFacts;
    const withRegions: EligibilityFacts = {
      ...parsed,
      remoteScope: { value: ["US", "Canada"], quote: null },
    };
    for (const f of [parsed, withRegions]) {
      expect(parseEligibility(replaceEligibilitySection(ANSWER, f), JD)).toEqual(f);
    }
  });

  it("returns a report without the section unchanged", () => {
    const report = "## F) INTERVIEW PREP\n| # |\n\n## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n";
    const parsed = parseEligibility(ANSWER, JD) as EligibilityFacts;
    expect(replaceEligibilitySection(report, parsed)).toBe(report);
  });

  it("rewrites a section that ends the report", () => {
    const report = `## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n\n## ELIGIBILITY\n${YEARS_LINE}`;
    const parsed = parseEligibility(report, JD) as EligibilityFacts;
    const out = replaceEligibilitySection(report, parsed);
    expect(
      out.startsWith("## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n\n## ELIGIBILITY\n"),
    ).toBe(true);
    expect(parseEligibility(out, JD)).toEqual(parsed);
  });
});

describe("readEligibilityFacts", () => {
  const valid = parseEligibility(ANSWER, JD) as EligibilityFacts;

  it("reads stored facts back", () => {
    expect(readEligibilityFacts(JSON.parse(JSON.stringify(valid)))).toEqual(valid);
  });

  it("reads every shape of remoteScope and minYears", () => {
    for (const remoteScope of ["anywhere", "not_remote", ["US", "Canada"], []] as const) {
      const stored = { ...valid, remoteScope: { value: remoteScope, quote: null } };
      expect(readEligibilityFacts(stored)).toEqual(stored);
    }
    const noYears = { ...valid, minYears: { value: null, quote: null } };
    expect(readEligibilityFacts(noYears)).toEqual(noYears);
  });

  it("drops fields that aren't part of the facts", () => {
    const stored = { ...valid, extra: 1, sponsorship: { ...valid.sponsorship, note: "x" } };
    expect(readEligibilityFacts(stored)).toEqual(valid);
  });

  it("returns null for anything that isn't the facts", () => {
    expect(readEligibilityFacts(null)).toBeNull();
    expect(readEligibilityFacts(undefined)).toBeNull();
    expect(readEligibilityFacts([])).toBeNull();
    expect(readEligibilityFacts("no")).toBeNull();
    expect(readEligibilityFacts({ sponsorship: "no" })).toBeNull();
  });

  const broken: Array<[string, (f: Record<string, unknown>) => void]> = [
    ["a missing fact", (f) => delete f.languages],
    ["a fact that isn't an object", (f) => (f.clearance = true)],
    ["a fact that is an array", (f) => (f.clearance = [])],
    [
      "sponsorship outside yes/no/unknown",
      (f) => (f.sponsorship = { value: "maybe", quote: null }),
    ],
    ["sponsorship in capitals", (f) => (f.sponsorship = { value: "NO", quote: null })],
    ["a numeric quote", (f) => (f.sponsorship = { value: "no", quote: 5 })],
    ["a missing quote", (f) => (f.sponsorship = { value: "no" })],
    ["workAuthorization as a string", (f) => (f.workAuthorization = { value: "US", quote: null })],
    [
      "workAuthorization with a non-string",
      (f) => (f.workAuthorization = { value: [1], quote: null }),
    ],
    ["minYears as a string", (f) => (f.minYears = { value: "5", quote: null })],
    ["minYears undefined", (f) => (f.minYears = { quote: null })],
    ["minYears not finite", (f) => (f.minYears = { value: Number.NaN, quote: null })],
    ["clearance as a string", (f) => (f.clearance = { value: "yes", quote: null })],
    [
      "remoteScope outside the allowed strings",
      (f) => (f.remoteScope = { value: "somewhere", quote: null }),
    ],
    ["remoteScope with a non-string", (f) => (f.remoteScope = { value: ["US", 2], quote: null })],
    ["remoteScope null", (f) => (f.remoteScope = { value: null, quote: null })],
    ["languages as a string", (f) => (f.languages = { value: "German", quote: null })],
    ["an object quote on languages", (f) => (f.languages = { value: [], quote: {} })],
  ];
  it.each(broken)("returns null for %s", (_label, mutate) => {
    const stored = JSON.parse(JSON.stringify(valid)) as Record<string, unknown>;
    mutate(stored);
    expect(readEligibilityFacts(stored)).toBeNull();
  });
});
