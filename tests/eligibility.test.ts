import { describe, expect, it } from "vitest";

import {
  describeEligibilityFacts,
  eligibilityContext,
  judgeEligibility as judgeForJob,
  parseEligibility,
  quoteFound,
  readEligibilityFacts,
  replaceEligibilitySection,
  reportWithCheckedEligibility,
  sponsorshipNeed,
  unknownEligibilityContext,
  type EligibilityFacts,
  type EligibilityJudgement,
  type SponsorshipNeed,
} from "../src/lib/eligibility.js";
import type { Profile } from "../src/lib/profile-store.js";
import { homeCountries } from "../src/lib/work-rights.js";
import { growth, LINEAR } from "./helpers/growth.js";

/**
 * The context these tests were written against before work rights per country: one
 * sponsorship need and the user's country as typed. "needs" can work nowhere without a
 * sponsor, "no_need" can work where they live, "unknown" says nothing. The job sits
 * where the user lives unless its remote limit lists places.
 */
type EligibilityContext = { need: SponsorshipNeed; country: string };

function judgeEligibility(facts: EligibilityFacts, old: EligibilityContext): EligibilityJudgement {
  const home = homeCountries(old.country);
  const rights =
    old.need === "unknown"
      ? { countries: [], known: false }
      : { countries: old.need === "no_need" ? home : [], known: true };
  const location = Array.isArray(facts.remoteScope.value) ? null : old.country || null;
  return judgeForJob(facts, { rights, languages: [], home }, location);
}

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

  // TEMPLATE_LINES keeps the old LANGUAGES line: reports written before can still hold it.
  it("a copied new template line isn't read as a fact", () => {
    const NEW_LANGUAGES_TEMPLATE =
      'LANGUAGES: <every required language, including English, or NONE> — "<quote or none>"';
    expect(
      parseEligibility(withSection([...TEMPLATE_LINES.slice(0, 5), NEW_LANGUAGES_TEMPLATE]), JD),
    ).toBeNull();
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

  // FR3-I4: a line whose value doesn't fit its key, such as a copied "How to choose" bullet, is skipped.
  it.each<[string, string, Partial<EligibilityFacts>]>([
    [
      "- SPONSORSHIP: NO if the posting says it won't sponsor a visa, or requires",
      SPONSOR_LINE,
      { sponsorship: { value: "no", quote: "we are unable to sponsor visas for this role" } },
    ],
    [
      "- WORK_AUTHORIZATION: the countries the candidate must already be allowed to",
      "WORK_AUTHORIZATION: United States — none",
      { workAuthorization: { value: ["United States"], quote: null } },
    ],
    [
      '- MIN_YEARS: the fewest years of experience the posting requires ("5+ years"',
      "MIN_YEARS: NONE — none",
      { minYears: { value: null, quote: null } },
    ],
    [
      "- CLEARANCE: YES only if a security clearance is required.",
      "CLEARANCE: NO — none",
      { clearance: { value: false, quote: null } },
    ],
    [
      "- REMOTE_SCOPE: ANYWHERE if the role is remote with no country limit,",
      "REMOTE_SCOPE: NOT_REMOTE — none",
      { remoteScope: { value: "not_remote", quote: null } },
    ],
    [
      "- LANGUAGES: languages other than English that the posting requires, or NONE.",
      "LANGUAGES: NONE — none",
      { languages: { value: [], quote: null } },
    ],
  ])("skips the copied bullet %j and reads the real line after it", (bullet, real, expected) => {
    expect(parseEligibility(withSection([bullet]), JD)).toBeNull();
    expect(facts([bullet, real])).toMatchObject(expected);
  });

  it.each([
    "SPONSORSHIP: maybe",
    "SPONSORSHIP: NO, it says so",
    "CLEARANCE: required",
    "MIN_YEARS: several",
    "MIN_YEARS: 5 if senior",
    "REMOTE_SCOPE: the countries remote work is limited to",
    "REMOTE_SCOPE: US if the posting allows it",
    "LANGUAGES: whatever the posting asks for",
    "WORK_AUTHORIZATION: any country where the candidate is already allowed to work",
  ])("skips %j, whose value doesn't fit its key", (line) => {
    expect(parseEligibility(withSection([line]), JD)).toBeNull();
  });

  it.each<[string, Partial<EligibilityFacts>]>([
    ["SPONSORSHIP: **Yes**", { sponsorship: { value: "yes", quote: null } }],
    ["CLEARANCE: Yes", { clearance: { value: true, quote: null } }],
    ["MIN_YEARS: 3 to 5 years", { minYears: { value: 3, quote: null } }],
    ["MIN_YEARS: 5+", { minYears: { value: 5, quote: null } }],
    ["MIN_YEARS: N/A", { minYears: { value: null, quote: null } }],
    [
      "REMOTE_SCOPE: Remote (US only)",
      { remoteScope: { value: ["Remote (US only)"], quote: null } },
    ],
    ["REMOTE_SCOPE: Anywhere in the world", { remoteScope: { value: "anywhere", quote: null } }],
    [
      "WORK_AUTHORIZATION: United States of America",
      { workAuthorization: { value: ["United States of America"], quote: null } },
    ],
  ])("still reads %j", (line, expected) => {
    expect(facts([line])).toMatchObject(expected);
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
    const jd = `${JD}\nNo H-1B support. Work authorization without sponsorship is required. US citizens only.`;
    for (const quote of [
      "No H-1B support",
      "Work authorization without sponsorship is required",
      "US citizens only",
    ]) {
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
      "Applicants require existing work authorization without sponsorship",
      "Valid work authorization as a US citizen or green card holder is a requirement",
    ];
    const jd = `${JD}\n${quotes.join("\n")}`;
    for (const quote of quotes) {
      const out = facts([`SPONSORSHIP: NO — "${quote}"`], jd);
      expect(out.sponsorship, quote).toEqual({ value: "no", quote });
    }
  });

  it("keeps SPONSORSHIP: NO for plain refusals written with don't, never, isn't or unavailable", () => {
    const quotes = [
      "We don't sponsor visas",
      "We don’t sponsor visas",
      "doesn't offer visa sponsorship",
      "Sponsorship isn't available",
      "Visa sponsorships aren't offered",
      "we never sponsor visas",
      "visa sponsorship unavailable",
      "Candidates who are ineligible for visa sponsorship cannot apply",
    ];
    const jd = `${JD}\n${quotes.join("\n")}`;
    for (const quote of quotes) {
      const out = facts([`SPONSORSHIP: NO — "${quote}"`], jd);
      expect(out.sponsorship, quote).toEqual({ value: "no", quote });
    }
  });

  it("drops SPONSORSHIP: NO resting on an equal-opportunity sentence that only mentions citizenship", () => {
    const eeo = "does not discriminate on the basis of race, national origin or citizenship status";
    const jd = `${JD}\nOur company ${eeo}.`;
    expect(facts([`SPONSORSHIP: NO — "${eeo}"`], jd).sponsorship).toEqual({
      value: "unknown",
      quote: null,
    });
    for (const quote of [
      "We hire regardless of citizenship",
      "Equal opportunity employer; employment is without regard to national origin or citizenship",
    ]) {
      const other = facts([`SPONSORSHIP: NO — "${quote}"`], `${JD}\n${quote}`);
      expect(other.sponsorship, quote).toEqual({ value: "unknown", quote: null });
    }
  });

  it("keeps SPONSORSHIP: NO when an equal-opportunity sentence also names sponsorship", () => {
    const quote = "We are an equal opportunity employer and cannot sponsor visas";
    const out = facts([`SPONSORSHIP: NO — "${quote}"`], `${JD}\n${quote}`);
    expect(out.sponsorship).toEqual({ value: "no", quote });
  });

  // FR3-I3: an equal-opportunity sentence is never sponsorship evidence, even when it says "visa".
  it.each([
    "We do not discriminate on the basis of race, religion, national origin, or visa status",
    "We do not discriminate based on immigration or visa status",
    "Citizenship status will not be a factor",
  ])("drops SPONSORSHIP: NO resting on %j", (quote) => {
    const out = facts([`SPONSORSHIP: NO — "${quote}"`], `${JD}\n${quote}.`);
    expect(out.sponsorship).toEqual({ value: "unknown", quote: null });
  });

  // FR3-M5: work-authorization boilerplate alone doesn't say the employer can't sponsor.
  it.each([
    "Must be authorized to work in the United States",
    "Applicants must be legally authorized to work in the US",
    "Candidates must be eligible to work in Canada",
    "Applicants require existing work authorization",
    "Valid work authorization is a requirement",
    "Work authorization is required",
    "You must have the right to work in the UK",
  ])("drops SPONSORSHIP: NO resting only on work-authorization wording: %j", (quote) => {
    const out = facts([`SPONSORSHIP: NO — "${quote}"`], `${JD}\n${quote}.`);
    expect(out.sponsorship).toEqual({ value: "unknown", quote: null });
  });

  it("asks a user who needs sponsorship to check, not blocks, on work-authorization wording alone", () => {
    const needs: EligibilityContext = { need: "needs", country: "India" };
    const quote = "Must be authorized to work in the United States";
    const parsed = facts([`SPONSORSHIP: NO — "${quote}"`], `${JD}\n${quote}.`);
    expect(judgeEligibility(parsed, needs).status).toBe("check");

    const refusal = "Must be authorized to work in the US without sponsorship";
    const blocked = facts([`SPONSORSHIP: NO — "${refusal}"`], `${JD}\n${refusal}.`);
    expect(blocked.sponsorship).toEqual({ value: "no", quote: refusal });
    expect(judgeEligibility(blocked, needs).status).toBe("blocked");
  });

  it.each([
    "Must be authorized to work in the US; we cannot sponsor",
    "Must be authorized to work in the US without a visa",
    "Must be authorized to work in the US as a citizen",
    "Must be authorized to work in the US as a permanent resident",
    "Must be authorized to work in the US and hold a green card",
  ])("keeps SPONSORSHIP: NO when work-authorization wording says more: %j", (quote) => {
    const out = facts([`SPONSORSHIP: NO — "${quote}"`], `${JD}\n${quote}.`);
    expect(out.sponsorship).toEqual({ value: "no", quote });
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
      expect(facts(["LANGUAGES: English, Spanish"]).languages.value).toEqual([
        "English",
        "Spanish",
      ]);
      expect(facts(["LANGUAGES: German and French"]).languages.value).toEqual(["German", "French"]);
      expect(facts(["LANGUAGES: German, and French"]).languages.value).toEqual([
        "German",
        "French",
      ]);
      expect(facts(["LANGUAGES: English"]).languages.value).toEqual(["English"]);
      // English is a required language like any other, kept as written.
      expect(facts(["LANGUAGES: Fluent English"]).languages.value).toEqual(["Fluent English"]);
      expect(facts(["LANGUAGES: Business English, German"]).languages.value).toEqual([
        "Business English",
        "German",
      ]);
      expect(facts(["LANGUAGES: NONE"]).languages.value).toEqual([]);
    });

    it("LANGUAGES keeps a note in brackets whole", () => {
      expect(facts(["LANGUAGES: English (C1 or higher)"]).languages.value).toEqual([
        "English (C1 or higher)",
      ]);
      expect(facts(["LANGUAGES: German (B2 or above), English"]).languages.value).toEqual([
        "German (B2 or above)",
        "English",
      ]);
      expect(facts(["LANGUAGES: Spanish (Latin America or Spain)"]).languages.value).toEqual([
        "Spanish (Latin America or Spain)",
      ]);
      expect(facts(["LANGUAGES: Japanese [JLPT N2 or above] and English"]).languages.value).toEqual(
        ["Japanese [JLPT N2 or above]", "English"],
      );
      expect(facts(["LANGUAGES: English（C1 or higher）, 中文"]).languages.value).toEqual([
        "English（C1 or higher）",
        "中文",
      ]);
      // A bracket that never closes protects nothing.
      expect(facts(["LANGUAGES: German (B2, French"]).languages.value).toEqual([
        "German (B2",
        "French",
      ]);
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
      // "maybe" isn't yes, no or unknown, so the line is skipped and the quiet default stands.
      expect(facts([YEARS_LINE, "SPONSORSHIP: maybe"]).sponsorship.value).toBe("unknown");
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

// FR3-M2: only the fact lines are rewritten; every other line in the section stays.
describe("replaceEligibilitySection keeps the section's other lines", () => {
  it("keeps a level-3 SCORE BREAKDOWN and the OVERALL_SCORE line inside the section", () => {
    const report = `## ELIGIBILITY\nSPONSORSHIP: UNKNOWN — none\n\n### SCORE BREAKDOWN\n- Technical Fit: 4/5\n**OVERALL_SCORE: 4.0/5**\n\n## RECOMMENDATION\nVERDICT: APPLY NOW — x\n`;
    const parsed = parseEligibility(report, JD) as EligibilityFacts;
    const out = replaceEligibilitySection(report, parsed);
    expect(out).toBe(
      [
        "## ELIGIBILITY",
        "- SPONSORSHIP: UNKNOWN — none",
        "- WORK_AUTHORIZATION: NONE — none",
        "- MIN_YEARS: NONE — none",
        "- CLEARANCE: NO — none",
        "- REMOTE_SCOPE: NOT_REMOTE — none",
        "- LANGUAGES: NONE — none",
        "",
        "### SCORE BREAKDOWN",
        "- Technical Fit: 4/5",
        "**OVERALL_SCORE: 4.0/5**",
        "",
        "## RECOMMENDATION",
        "VERDICT: APPLY NOW — x",
        "",
      ].join("\n"),
    );
    expect(parseEligibility(out, JD)).toEqual(parsed);
  });

  it("drops every fact line it doesn't write back, copied template lines included", () => {
    const report = withSection([
      "Notes from the posting below.",
      TEMPLATE_LINES[0] as string,
      SPONSOR_LINE,
      'MIN_YEARS: 8 — "8+ years of experience"',
      "Everything else is standard.",
    ]);
    const parsed = parseEligibility(report, JD) as EligibilityFacts;
    const out = replaceEligibilitySection(report, parsed);
    expect(out).not.toContain("<exact quote");
    expect(out).not.toContain("8+ years of experience");
    expect(out).toContain("## ELIGIBILITY\nNotes from the posting below.\n- SPONSORSHIP: NO — ");
    expect(out).toContain("- LANGUAGES: NONE — none\nEverything else is standard.\n");
    expect(parseEligibility(out, JD)).toEqual(parsed);
  });
});

// FR3-I5: the stored report never shows a section whose quotes weren't checked.
describe("reportWithCheckedEligibility", () => {
  const table = `## F) INTERVIEW PREP\n| # |\n\n## ELIGIBILITY\n| Fact | Value | Quote |\n|---|---|---|\n| SPONSORSHIP | NO | "we never sponsor" |\n\n## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n`;

  it("replaces a section that couldn't be read with one line", () => {
    expect(parseEligibility(table, JD)).toBeNull();
    expect(reportWithCheckedEligibility(table, null)).toBe(
      "## F) INTERVIEW PREP\n| # |\n\n## ELIGIBILITY\nCouldn't check this section against the job posting, so it isn't shown.\n\n## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n",
    );
  });

  it("leaves a report without the section unchanged", () => {
    const report = "## F) INTERVIEW PREP\n| # |\n\n## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n";
    expect(reportWithCheckedEligibility(report, null)).toBe(report);
  });

  it("rewrites a section that was read from its checked facts", () => {
    const parsed = parseEligibility(ANSWER, JD) as EligibilityFacts;
    expect(reportWithCheckedEligibility(ANSWER, parsed)).toBe(
      replaceEligibilitySection(ANSWER, parsed),
    );
  });
});

// FR3-M12: the evaluate log shows what the posting says, never the user's verdict.
describe("describeEligibilityFacts", () => {
  it("lists the posting's facts", () => {
    expect(
      describeEligibilityFacts(
        quiet({
          sponsorship: { value: "no", quote: NO_SPONSOR_QUOTE },
          remoteScope: { value: ["US"], quote: "remote within the US only" },
        }),
      ),
    ).toBe("sponsorship no (quoted), remote US");
    expect(
      describeEligibilityFacts(
        quiet({
          sponsorship: { value: "unknown", quote: null },
          remoteScope: { value: "anywhere", quote: null },
          clearance: { value: true, quote: null },
          minYears: { value: 5, quote: null },
          languages: { value: ["German", "French"], quote: null },
        }),
      ),
    ).toBe(
      "sponsorship unknown, remote anywhere, clearance required, 5+ years, languages German, French",
    );
  });

  it("says when the report had no eligibility facts", () => {
    expect(describeEligibilityFacts(null)).toBe("not stated");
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

describe("sponsorshipNeed", () => {
  it.each<[string, SponsorshipNeed]>([
    ["US Citizen", "no_need"],
    ["U.S. citizen", "no_need"],
    ["Citizen", "no_need"],
    ["H-1B (needs transfer)", "needs"],
    ["F-1 OPT", "needs"],
    ["Green card holder", "no_need"],
    ["Authorized to work, no sponsorship needed", "no_need"],
    ["", "unknown"],
    ["Indian citizen", "unknown"],
    ["Will require visa sponsorship", "needs"],
    ["Not authorized to work in the US", "needs"],
    ["Permanent resident", "no_need"],
    ["H1B, green card in process", "needs"],
    ["Prefer not to say", "unknown"],
    ["not a citizen", "unknown"],
    ["Not a US citizen", "unknown"],
    ["not an American citizen", "unknown"],
    ["non-citizen", "unknown"],
    ["Noncitizen", "unknown"],
    ["Green card (formerly H-1B)", "unknown"],
    ["F-1 OPT, US citizen", "unknown"],
    ["H-1B, permanent resident application pending", "needs"],
    ["F-1, applied for a green card", "needs"],
    ["Not a US citizen, on F-1", "needs"],
    ["Indian citizen in the US on a work visa", "needs"],
    ["on a visa", "needs"],
    ["Citizen of India, based in the US", "unknown"],
    ["Lives in the US", "unknown"],
    ["American citizen", "no_need"],
    ["US citizenship", "no_need"],
    ["Citizen of the United States", "no_need"],
    ["Citizenship", "no_need"],
    ["Green card holder (sponsored by employer)", "unknown"],
    ["US citizen, previously on a student visa", "unknown"],
    ["Sponsorship not required", "no_need"],
    ["Visa sponsorship: not needed", "no_need"],
    ["Requires sponsorship? No", "no_need"],
    ["No H-1B needed", "no_need"],
    ["Sponsorship isn't required", "no_need"],
    ["Visa: no", "no_need"],
    ["Requires sponsorship? Yes", "needs"],
    ["H-1B, no green card", "needs"],
    ["No green card", "unknown"],
    ["Not a US citizen on F-1", "needs"],
    ["Not authorized to work in the US without sponsorship", "unknown"],
    ["Unauthorized", "unknown"],
    ["Not a US citizen or permanent resident", "unknown"],
    ["Not a citizen or green card holder", "unknown"],
    ["Not a citizen, green card holder", "no_need"],
  ])("reads sponsorship need from free-text visa status: %j is %s", (visaStatus, need) => {
    expect(sponsorshipNeed(visaStatus)).toBe(need);
  });

  it("treats a blank status as unknown", () => {
    expect(sponsorshipNeed("   ")).toBe("unknown");
  });

  // FR3-I1: sponsor or visa wording next to a negation or an empty answer is unclear, so it never reads as "needs".
  it.each([
    "Sponsorship not currently required",
    "Sponsorship isn't currently needed",
    "Sponsorship: N/A",
    "Sponsorship: none",
    "Visa sponsorship: Not applicable",
    "Requires sponsorship - No",
    "Requires sponsorship — no",
    "Sponsorship needed? Not at the moment",
    "Will not now or in the future require sponsorship",
    "Will not now or in the future require visa sponsorship",
    "Sponsorship required — no",
    "Needs sponsorship: false",
    "Need visa sponsorship? N",
  ])("never reads %j as needing sponsorship", (visaStatus) => {
    expect(sponsorshipNeed(visaStatus)).not.toBe("needs");
  });

  it.each([
    "need visa sponsorship",
    "Indian citizen; need visa sponsorship for EU/UK",
    "F-1 OPT",
    "H-1B",
    "Not authorized to work in the US",
    "Requires sponsorship",
    "Will require sponsorship",
  ])("still reads %j as needing sponsorship", (visaStatus) => {
    expect(sponsorshipNeed(visaStatus)).toBe("needs");
  });

  it("keeps a named visa type as needing sponsorship even next to a negation", () => {
    expect(sponsorshipNeed("On a TN visa; sponsorship not currently required")).toBe("needs");
    expect(sponsorshipNeed("H-1B; sponsorship not currently required")).toBe("needs");
    // "TN" as a US state is not a visa type.
    expect(sponsorshipNeed("Nashville, TN. Sponsorship: N/A")).toBe("unknown");
  });
});

/** Each fact at its quiet default, with a posting that sponsors visas. */
const QUIET: EligibilityFacts = {
  sponsorship: { value: "yes", quote: "we sponsor visas" },
  workAuthorization: { value: [], quote: null },
  minYears: { value: null, quote: null },
  clearance: { value: false, quote: null },
  remoteScope: { value: "not_remote", quote: null },
  languages: { value: [], quote: null },
};

const quiet = (overrides: Partial<EligibilityFacts>): EligibilityFacts => ({
  ...QUIET,
  ...overrides,
});

const NEEDS: EligibilityContext = { need: "needs", country: "United States" };
const NO_SPONSOR_QUOTE = "we are unable to sponsor visas for this role";
const NO_SPONSOR = quiet({ sponsorship: { value: "no", quote: NO_SPONSOR_QUOTE } });

describe("judgeEligibility", () => {
  it("is ok when nothing in the posting is a problem", () => {
    expect(judgeEligibility(QUIET, NEEDS)).toEqual({ status: "ok", reasons: [] });
  });

  it("blocks a user who needs sponsorship when the posting can't sponsor", () => {
    const out = judgeEligibility(NO_SPONSOR, NEEDS);
    expect(out.status).toBe("blocked");
    expect(out.reasons[0]).toEqual({
      kind: "sponsorship",
      level: "blocked",
      text: "Can't sponsor visas",
      quote: NO_SPONSOR_QUOTE,
    });
  });

  it("the same posting is fine for someone who doesn't need sponsorship", () => {
    expect(judgeEligibility(NO_SPONSOR, { need: "no_need", country: "United States" })).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it("asks to check a posting that can't sponsor when the need isn't known", () => {
    for (const country of ["United States", ""]) {
      expect(judgeEligibility(NO_SPONSOR, { need: "unknown", country })).toEqual({
        status: "check",
        reasons: [
          {
            kind: "sponsorship",
            level: "check",
            text: "Can't sponsor visas",
            quote: NO_SPONSOR_QUOTE,
          },
        ],
      });
    }
  });

  it("says nothing about a no-sponsorship posting without a quote when the need isn't known", () => {
    const unquoted = quiet({ sponsorship: { value: "no", quote: null } });
    expect(judgeEligibility(unquoted, { need: "unknown", country: "India" })).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it("never blocks on a stored NO that has no quote", () => {
    const unquoted = quiet({ sponsorship: { value: "no", quote: null } });
    const out = judgeEligibility(unquoted, NEEDS);
    expect(out.status).toBe("check");
    expect(out.reasons).toEqual([
      {
        kind: "sponsorship",
        level: "check",
        text: "Doesn't say whether it sponsors visas",
        quote: null,
      },
    ]);
  });

  describe("remote limits", () => {
    const remote = (value: string[], quote: string | null = "remote within the US only") =>
      quiet({ remoteScope: { value, quote } });
    const R = "remote within the US only";

    it("blocks a remote role limited to countries the user isn't in, when they need sponsorship", () => {
      const out = judgeEligibility(remote(["US"], R), { need: "needs", country: "India" });
      expect(out.status).toBe("blocked");
      expect(out.reasons).toEqual([
        { kind: "remote", level: "blocked", text: "Remote, US only", quote: R },
      ]);
    });

    it("matches countries however they're written", () => {
      const ctx = (country: string): EligibilityContext => ({ need: "needs", country });
      expect(judgeEligibility(remote(["USA"], R), ctx("United States of America")).status).toBe(
        "ok",
      );
      expect(judgeEligibility(remote(["United Kingdom"], R), ctx("UK")).status).toBe("ok");
      expect(judgeEligibility(remote(["us", "canada"], R), ctx("U.S.")).status).toBe("ok");
    });

    it("matches a limit written with filler words", () => {
      for (const entry of [
        "US only",
        "USA-based",
        "United States (remote)",
        "U.S",
        "US residents",
      ]) {
        const out = judgeEligibility(remote([entry], R), { need: "needs", country: "USA" });
        expect(out, entry).toEqual({ status: "ok", reasons: [] });
      }
    });

    it.each<[string, string[], string, "ok" | "check" | "blocked"]>([
      ["a filler word and a bracketed name", ["Remote (US)"], "USA", "ok"],
      ["a country with a state after it", ["US only"], "United States, California", "ok"],
      ["a list of countries in the profile", ["Canada"], "US/Canada", "ok"],
      ["a bracketed qualifier", ["US (East Coast)"], "United States", "ok"],
      ["a bracketed qualifier, another country", ["US (East Coast)"], "India", "blocked"],
      // "United States, California" reads as the US, so a limit to another country blocks.
      [
        "a state in the profile, another country",
        ["Canada"],
        "United States, California",
        "blocked",
      ],
    ])("matches by name parts: %s", (_label, entries, country, status) => {
      const out = judgeEligibility(remote(entries, R), { need: "needs", country });
      expect(out.status).toBe(status);
    });

    it("a region that holds an alias word is not that alias", () => {
      for (const entry of ["Latin America"]) {
        const out = judgeEligibility(remote([entry], R), { need: "needs", country: "USA" });
        expect(out.status, entry).toBe("check");
      }
    });

    it.each([
      ["South America", "Brazil"],
      ["North America", "USA"],
    ])("a region holding the user's country fits (%s, user in %s)", (region, country) => {
      const out = judgeEligibility(remote([region], R), { need: "needs", country });
      expect(out).toEqual({ status: "ok", reasons: [] });
    });

    it.each([
      ["Central America", "United States"],
      ["DACH", "India"],
      ["MENA", "India"],
      ["Nordics", "India"],
      ["Benelux", "India"],
    ])("a region such as %s never blocks (user in %s)", (region, country) => {
      const out = judgeEligibility(remote([region], R), { need: "needs", country });
      expect(out.status).toBe("check");
      expect(out.reasons).toEqual([
        { kind: "remote", level: "check", text: `Remote, ${region} only`, quote: R },
      ]);
    });

    it("matches a country whatever its accents", () => {
      const out = judgeEligibility(remote(["Mexico"], R), { need: "needs", country: "México" });
      expect(out).toEqual({ status: "ok", reasons: [] });
      const reverse = judgeEligibility(remote(["México"], R), { need: "needs", country: "Mexico" });
      expect(reverse).toEqual({ status: "ok", reasons: [] });
    });

    it.each([
      "N/A",
      "n/a",
      "NA",
      "None",
      "Other",
      "Unknown",
      "Anywhere",
      "Worldwide",
      "Remote",
      "Global",
    ])("a profile country of %j counts as empty and never blocks", (country) => {
      const out = judgeEligibility(remote(["US"], R), { need: "needs", country });
      expect(out.status).toBe("check");
      expect(out.reasons[0]).toMatchObject({ kind: "remote", level: "check" });
    });

    it("a country next to another word still matches, and reads as that country", () => {
      const ok = judgeEligibility(remote(["Canada"], R), {
        need: "needs",
        country: "Other, Canada",
      });
      expect(ok).toEqual({ status: "ok", reasons: [] });
      // "Other, Canada" reads as Canada, so a verified US-only limit blocks.
      const check = judgeEligibility(remote(["US"], R), {
        need: "needs",
        country: "Other, Canada",
      });
      expect(check.status).toBe("blocked");
    });

    it.each(["Germany", "Japan", "Bosnia and Herzegovina", "Myanmar", "Côte d'Ivoire", "the UK"])(
      "a recognised country such as %j still blocks",
      (country) => {
        const out = judgeEligibility(remote(["Canada"], R), { need: "needs", country });
        expect(out.status).toBe("blocked");
      },
    );

    it("a region never blocks", () => {
      const out = judgeEligibility(remote(["EMEA"], R), { need: "needs", country: "India" });
      expect(out.status).toBe("check");
      expect(out.reasons[0]).toMatchObject({ kind: "remote", text: "Remote, EMEA only" });
      for (const region of ["North America", "Europe", "Latin America"]) {
        const result = judgeEligibility(remote([region], R), { need: "needs", country: "India" });
        expect(result.status, region).toBe("check");
      }
    });

    it("a region next to a country never blocks", () => {
      const out = judgeEligibility(remote(["US", "EMEA"], R), { need: "needs", country: "India" });
      expect(out.status).toBe("check");
    });

    it("a limit made only of remote or worldwide words reads as anywhere: no remote reason", () => {
      for (const entry of [
        "Worldwide",
        "Global",
        "International",
        "Anywhere",
        "Remote",
        "(remote)",
        "",
      ]) {
        const out = judgeEligibility(remote([entry], R), { need: "needs", country: "India" });
        expect(out, JSON.stringify(entry)).toEqual({ status: "ok", reasons: [] });
      }
    });

    it("a remote word beside a country counts like a region and never blocks", () => {
      for (const entry of ["Remote", "(remote)", ""]) {
        const out = judgeEligibility(remote([entry, "US"], R), { need: "needs", country: "India" });
        expect(out.status, JSON.stringify(entry)).toBe("check");
      }
    });

    it("an empty list gives no remote reason", () => {
      expect(judgeEligibility(remote([]), { need: "needs", country: "India" })).toEqual({
        status: "ok",
        reasons: [],
      });
    });

    it("anywhere and not-remote give no remote reason", () => {
      for (const value of ["anywhere", "not_remote"] as const) {
        const out = judgeEligibility(quiet({ remoteScope: { value, quote: null } }), {
          need: "needs",
          country: "India",
        });
        expect(out).toEqual({ status: "ok", reasons: [] });
      }
    });

    it("a remote limit is a check when it can't block", () => {
      const two = remote(["US", "Canada"], R);
      const unknownNeed = judgeEligibility(two, { need: "unknown", country: "India" });
      expect(unknownNeed.status).toBe("check");
      expect(unknownNeed.reasons[0]).toMatchObject({ text: "Remote, US or Canada only" });

      const noCountry = judgeEligibility(two, { need: "needs", country: "" });
      expect(noCountry.status).toBe("check");

      // A known right to work only in India blocks a verified US-or-Canada-only limit.
      const noNeed = judgeEligibility(two, { need: "no_need", country: "India" });
      expect(noNeed.status).toBe("blocked");

      const unverified = judgeEligibility(remote(["US"], null), {
        need: "needs",
        country: "India",
      });
      expect(unverified.status).toBe("check");
      expect(unverified.reasons[0]).toMatchObject({ level: "check", quote: null });
    });

    it("writes the countries as a list", () => {
      const ctx: EligibilityContext = { need: "no_need", country: "India" };
      const text = (countries: string[]) =>
        judgeEligibility(remote(countries, R), ctx).reasons[0]?.text;
      expect(text(["US"])).toBe("Remote, US only");
      expect(text(["US", "Canada"])).toBe("Remote, US or Canada only");
      expect(text(["US", "Canada", "Mexico"])).toBe("Remote, US, Canada or Mexico only");
    });

    it("doesn't say 'only' twice when the posting's own entry already does", () => {
      const out = judgeEligibility(remote(["US only"], R), { need: "needs", country: "India" });
      expect(out.reasons[0]?.text).toBe("Remote, US only");
    });

    describe("regions and countries from the shared tables", () => {
      it("a remote limit to a region the shared list knows is a check, never blocked", () => {
        for (const entry of ["SEA", "European Union", "Australia and New Zealand"]) {
          expect(
            judgeEligibility(remote([entry], R), { need: "needs", country: "India" }).status,
            entry,
          ).toBe("check");
        }
      });

      it("a region holding the user's country fits (Asia Pacific, user in India)", () => {
        expect(
          judgeEligibility(remote(["Asia Pacific"], R), { need: "needs", country: "India" }),
        ).toEqual({ status: "ok", reasons: [] });
      });

      it("an exceptionally reserved territory isn't a recognised country", () => {
        expect(
          judgeEligibility(remote(["Canada"], R), { need: "needs", country: "Canary Islands" })
            .status,
        ).toBe("check");
      });

      it("none of the seven exceptionally reserved territories is a recognised country", () => {
        const display = new Intl.DisplayNames(["en"], { type: "region" });
        for (const code of ["AC", "CP", "CQ", "DG", "EA", "IC", "TA"]) {
          const country = display.of(code) ?? code;
          expect(
            judgeEligibility(remote(["Canada"], R), { need: "needs", country }).status,
            `${code} ${country}`,
          ).toBe("check");
        }
      });

      it("'New England' is a region, so a limit to it isn't a limit to the UK", () => {
        expect(
          judgeEligibility(remote(["New England"], R), { need: "needs", country: "UK" }).status,
        ).toBe("check");
      });

      // A region phrase reads as one token, but a quote that names the entries' places inside it
      // is still about where the work happens.
      it.each([
        {
          entries: "Australia, New Zealand",
          quote: "Open to applicants in Australia and New Zealand",
          status: "blocked",
        },
        {
          entries: "Europe, Middle East, Africa",
          quote: "Open to applicants across Europe, Middle East and Africa",
          status: "check",
        },
        {
          entries: "Latin America, Caribbean",
          quote: "Open to applicants in Latin America and the Caribbean",
          status: "check",
        },
      ])(
        "keeps the limit '$entries' when its quote joins them in one region phrase",
        ({ entries, quote, status }) => {
          const parsed = facts(
            ["SPONSORSHIP: YES — none", `REMOTE_SCOPE: ${entries} — "${quote}"`],
            `${JD}\n${quote}`,
          );
          expect(parsed.remoteScope).toEqual({ value: entries.split(", "), quote });
          expect(judgeEligibility(parsed, { need: "needs", country: "India" }).status).toBe(status);
        },
      );

      // Ruling final minors (M1): an entry's words count only inside a region phrase the quote
      // holds, not inside any longer place name.
      it.each([
        { entry: "America", quote: "Hiring in North America only" },
        { entry: "Ireland", quote: "Candidates in Northern Ireland only" },
      ])("doesn't keep the limit '$entry' on a quote about '$quote'", ({ entry, quote }) => {
        const parsed = facts(
          ["SPONSORSHIP: YES — none", `REMOTE_SCOPE: ${entry} — "${quote}"`],
          `${JD}\n${quote}`,
        );
        expect(parsed.remoteScope).toEqual({ value: "not_remote", quote: null });
        for (const country of ["Canada", "Mexico", "India", "United Kingdom", "United States"]) {
          expect(judgeEligibility(parsed, { need: "needs", country }).status, country).not.toBe(
            "blocked",
          );
        }
      });
    });
  });

  // FR3-M1: a remote limit rests on a quote about where the work happens, and time zones aren't countries.
  describe("the remote limit's evidence", () => {
    const india: EligibilityContext = { need: "needs", country: "India" };
    const jd = `${JD}\nCome build the future with us.\nThis role is remote within the US only.\nOpen to candidates based in Canada.`;

    it("treats a limit whose quote is off topic as not stated", () => {
      const parsed = facts(
        [
          "SPONSORSHIP: YES — none",
          'REMOTE_SCOPE: United States — "5+ years of backend experience"',
        ],
        jd,
      );
      expect(parsed.remoteScope).toEqual({ value: "not_remote", quote: null });
      expect(judgeEligibility(parsed, india)).toEqual({ status: "ok", reasons: [] });
    });

    it("doesn't count the word 'us' as naming the US", () => {
      const parsed = facts(['REMOTE_SCOPE: US — "Come build the future with us"'], jd);
      expect(parsed.remoteScope).toEqual({ value: "not_remote", quote: null });
    });

    it("keeps a limit whose quote is about remote work or names the place", () => {
      const remote = facts(['REMOTE_SCOPE: US — "remote within the US only"'], jd);
      expect(remote.remoteScope).toEqual({ value: ["US"], quote: "remote within the US only" });
      const named = facts(['REMOTE_SCOPE: Canada — "Open to candidates based in Canada"'], jd);
      expect(named.remoteScope).toEqual({
        value: ["Canada"],
        quote: "Open to candidates based in Canada",
      });
      expect(judgeEligibility(named, india).status).toBe("blocked");
    });

    it("never blocks on a limit that names time zones", () => {
      const parsed = facts(
        ["SPONSORSHIP: YES — none", 'REMOTE_SCOPE: US time zones — "remote within the US only"'],
        jd,
      );
      const out = judgeEligibility(parsed, { need: "needs", country: "Canada" });
      expect(out.status).toBe("check");
      expect(out.reasons).toEqual([
        {
          kind: "remote",
          level: "check",
          text: "Remote, US time zones only",
          quote: "remote within the US only",
        },
      ]);
      for (const zone of ["EST", "PST hours", "CET", "IST", "GMT", "UTC+1", "Eastern timezone"]) {
        const zoned = judgeEligibility(
          quiet({ remoteScope: { value: [zone], quote: "remote within the US only" } }),
          india,
        );
        expect(zoned.status, zone).toBe("check");
      }
    });
  });

  // FR3-I2: the user's country, judged against a remote limit whose quote is in the posting.
  describe("the user's country", () => {
    const jd = `${JD}\nThis role is remote within the US only.\nThis role is remote within the UK only.`;
    const judged = (scope: "US" | "UK", country: string) => {
      const quote = `remote within the ${scope} only`;
      const parsed = facts(["SPONSORSHIP: YES — none", `REMOTE_SCOPE: ${scope} — "${quote}"`], jd);
      expect(parsed.remoteScope).toEqual({ value: [scope], quote });
      return judgeEligibility(parsed, { need: "needs", country });
    };

    it.each([
      "Not specified",
      "Unspecified",
      "TBD",
      "Not applicable",
      "Earth",
      "Anywhere in the world",
      "Bay Area",
    ])("never blocks a user whose country is %j", (country) => {
      expect(judged("US", country)).toEqual({
        status: "check",
        reasons: [
          {
            kind: "remote",
            level: "check",
            text: "Remote, US only",
            quote: "remote within the US only",
          },
        ],
      });
    });

    it.each(["California", "San Francisco, CA"])(
      "a state or a city in the profile reads as its country: %j",
      (country) => {
        expect(judged("US", country)).toEqual({ status: "ok", reasons: [] });
      },
    );

    it("matches Scotland, Wales, Northern Ireland and England against the UK", () => {
      for (const country of ["Scotland", "Wales", "Northern Ireland", "England"]) {
        expect(judged("UK", country), country).toEqual({ status: "ok", reasons: [] });
      }
    });

    it.each(["USA", "United States", "U.S."])("matches %j against the US", (country) => {
      expect(judged("US", country)).toEqual({ status: "ok", reasons: [] });
    });

    it("still blocks a user in India from a US-only remote role", () => {
      expect(judged("US", "India")).toEqual({
        status: "blocked",
        reasons: [
          {
            kind: "remote",
            level: "blocked",
            text: "Remote, US only",
            quote: "remote within the US only",
          },
        ],
      });
    });
  });

  it("asks to check when a user who needs sponsorship can't tell from the posting", () => {
    const unknown = quiet({ sponsorship: { value: "unknown", quote: null } });
    const out = judgeEligibility(unknown, NEEDS);
    expect(out.status).toBe("check");
    expect(out.reasons).toEqual([
      {
        kind: "sponsorship",
        level: "check",
        text: "Doesn't say whether it sponsors visas",
        quote: null,
      },
    ]);
    expect(judgeEligibility(unknown, { need: "no_need", country: "United States" })).toEqual({
      status: "ok",
      reasons: [],
    });
    expect(judgeEligibility(unknown, { need: "unknown", country: "United States" })).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it("flags a required clearance", () => {
    const out = judgeEligibility(
      quiet({ clearance: { value: true, quote: "active TS/SCI clearance" } }),
      NEEDS,
    );
    expect(out).toEqual({
      status: "check",
      reasons: [
        {
          kind: "clearance",
          level: "check",
          text: "Needs a security clearance",
          quote: "active TS/SCI clearance",
        },
      ],
    });
  });

  it("flags required years", () => {
    const out = judgeEligibility(
      quiet({ minYears: { value: 8, quote: "8+ years of experience" } }),
      NEEDS,
    );
    expect(out).toEqual({
      status: "check",
      reasons: [
        {
          kind: "min_years",
          level: "check",
          text: "Asks for 8+ years",
          quote: "8+ years of experience",
        },
      ],
    });
  });

  it("says nothing about years the user has worked", () => {
    const asked = quiet({ minYears: { value: 5, quote: "5+ years of experience" } });
    const kinds = (years?: number | null) =>
      judgeForJob(asked, { ...unknownEligibilityContext(), years }, null).reasons.map(
        (r) => r.kind,
      );
    expect(kinds(9.4)).toEqual([]);
    expect(kinds(5)).toEqual([]);
    // Read off a CV's dates, so half a year either way says nothing.
    expect(kinds(4.6)).toEqual([]);
    expect(kinds(4.4)).toEqual(["min_years"]);
    expect(kinds(0)).toEqual(["min_years"]);
    // A CV without dates, or no CV: still worth a look.
    expect(kinds(null)).toEqual(["min_years"]);
    expect(kinds()).toEqual(["min_years"]);
  });

  it("flags required languages", () => {
    const out = judgeEligibility(
      quiet({ languages: { value: ["German", "French"], quote: "German and French required" } }),
      NEEDS,
    );
    expect(out).toEqual({
      status: "check",
      reasons: [
        {
          kind: "languages",
          level: "check",
          text: "Needs German and French",
          quote: "German and French required",
        },
      ],
    });
  });

  it("lists blocked reasons before checks", () => {
    const out = judgeEligibility({ ...NO_SPONSOR, minYears: { value: 5, quote: null } }, NEEDS);
    expect(out.reasons.map((r) => r.level)).toEqual(["blocked", "check"]);
    expect(out.reasons.map((r) => r.kind)).toEqual(["sponsorship", "min_years"]);
  });

  it("lists a blocked remote reason before the sponsorship check", () => {
    const out = judgeEligibility(
      quiet({
        sponsorship: { value: "unknown", quote: null },
        remoteScope: { value: ["US"], quote: "remote within the US only" },
      }),
      { need: "needs", country: "India" },
    );
    expect(out.reasons.map((r) => `${r.kind}:${r.level}`)).toEqual([
      "remote:blocked",
      "sponsorship:check",
    ]);
  });

  it("keeps the rule order among reasons of the same level", () => {
    const out = judgeEligibility(
      quiet({
        sponsorship: { value: "unknown", quote: null },
        clearance: { value: true, quote: null },
        minYears: { value: 3, quote: null },
        languages: { value: ["German"], quote: null },
        remoteScope: { value: ["US"], quote: null },
      }),
      { need: "needs", country: "India" },
    );
    expect(out.status).toBe("check");
    expect(out.reasons.map((r) => r.kind)).toEqual([
      "remote",
      "sponsorship",
      "clearance",
      "min_years",
      "languages",
    ]);
  });

  describe("an unverifiable quote never leads to blocked", () => {
    const india: EligibilityContext = { need: "needs", country: "India" };
    const cases: Array<[string, string, string]> = [
      [
        "a NO quote the posting doesn't contain",
        'SPONSORSHIP: NO — "we never sponsor work visas"',
        "sponsorship",
      ],
      [
        "a NO quote that is in the posting but off topic",
        'SPONSORSHIP: NO — "We’re an equal opportunity employer"',
        "sponsorship",
      ],
      [
        "a remote limit whose quote the posting doesn't contain",
        'REMOTE_SCOPE: US — "remote within the US only"',
        "remote",
      ],
    ];

    it.each(cases)("%s", (_label, line, kind) => {
      const parsed = parseEligibility(withSection([line]), JD) as EligibilityFacts;
      const out = judgeEligibility(parsed, india);
      expect(out.status).toBe("check");
      expect(out.reasons.every((r) => r.level === "check")).toBe(true);
      expect(out.reasons.map((r) => r.kind)).toContain(kind);
    });

    it("also holds for a NO whose quote has no restrictive wording", () => {
      const jd = `${JD}\nWe offer visa sponsorship for strong candidates.`;
      const parsed = parseEligibility(
        withSection(['SPONSORSHIP: NO — "We offer visa sponsorship"']),
        jd,
      ) as EligibilityFacts;
      expect(judgeEligibility(parsed, india).status).toBe("check");
    });

    it("still blocks when the quote is found, on topic and restrictive", () => {
      const parsed = parseEligibility(
        withSection([
          'SPONSORSHIP: NO — "must be authorized to work in the United States without sponsorship"',
        ]),
        JD,
      ) as EligibilityFacts;
      expect(parsed.sponsorship.value).toBe("no");
      expect(judgeEligibility(parsed, india).status).toBe("blocked");
    });
  });
});

describe("eligibilityContext", () => {
  const profile = (
    location: Partial<Profile["location"]>,
    matching?: Partial<NonNullable<Profile["matching"]>>,
    candidate?: Partial<Profile["candidate"]>,
  ) =>
    ({
      location: { country: "", city: "", timezone: "", visa_status: "", ...location },
      ...(matching ? { matching } : {}),
      ...(candidate ? { candidate } : {}),
    }) as Profile;

  it("knows nothing without a profile, or from an empty one", () => {
    expect(eligibilityContext(null)).toEqual(unknownEligibilityContext());
    expect(eligibilityContext({} as Profile)).toEqual(unknownEligibilityContext());
    expect(eligibilityContext({ location: {} } as Profile)).toEqual(unknownEligibilityContext());
    expect(eligibilityContext(profile({}))).toEqual(unknownEligibilityContext());
  });

  it("reads where the user can work and where they live", () => {
    expect(
      eligibilityContext(
        profile({ visa_status: "Indian citizen; need sponsorship abroad", country: "India" }),
      ),
    ).toEqual({ rights: { countries: ["IN"], known: true }, languages: [], home: ["IN"] });
  });

  it("falls back to the matching visa status when the location one is empty", () => {
    expect(
      eligibilityContext(
        profile(
          { visa_status: "", country: "India" },
          { visa_status: "Indian citizen; need sponsorship abroad" },
        ),
      ),
    ).toEqual({ rights: { countries: ["IN"], known: true }, languages: [], home: ["IN"] });
  });

  it("lets saved work countries win over the visa status", () => {
    expect(
      eligibilityContext(
        profile({ visa_status: "Indian citizen", country: "India", work_countries: ["DE", "IN"] }),
      ),
    ).toEqual({ rights: { countries: ["DE", "IN"], known: true }, languages: [], home: ["IN"] });
  });

  it("reads the candidate's languages as codes, dropping the ones it can't read", () => {
    const languages = [{ name: "Deutsch" }, { name: "English", level: "C2" }, { name: "Klingon" }];
    expect(eligibilityContext(profile({}, undefined, { languages })).languages).toEqual([
      "de",
      "en",
    ]);
    const repeated = [...languages, { name: "German", level: "B1" }];
    expect(eligibilityContext(profile({}, undefined, { languages: repeated })).languages).toEqual([
      "de",
      "en",
    ]);
  });

  describe("when the profile lists no languages", () => {
    const cv = (...languages: string[]) => ({
      languages: languages.map((language) => ({ language, proficiency: "" })),
    });
    const spoken = (candidate: Partial<Profile["candidate"]>, from: unknown) =>
      eligibilityContext(profile({}, undefined, candidate), from as never).languages;

    it("takes the CV's, and English", () => {
      for (const candidate of [{}, { languages: [] }, { languages: null as never }]) {
        expect(spoken(candidate, cv("Português (Nativo)", "Español"))).toEqual(["pt", "es", "en"]);
      }
      expect(spoken({}, cv("Inglês", "Portuguese"))).toEqual(["en", "pt"]);
    });

    it("splits a CV entry that lists several, as the profile page does", () => {
      expect(spoken({}, cv("English, Spanish / Français", "German (B2 or above)"))).toEqual([
        "en",
        "es",
        "fr",
        "de",
      ]);
    });

    it("still says nothing when the CV lists none it can read", () => {
      for (const from of [
        null,
        undefined,
        {},
        { languages: null },
        { languages: "Spanish" },
        cv(),
        cv("Klingon", "None", ""),
        { languages: [null, 5, {}, { language: 7 }] },
      ]) {
        expect(spoken({}, from), JSON.stringify(from)).toEqual([]);
      }
    });

    // Nothing limits the length of a CV's entry, and the job list reads it on every load.
    it.each([
      ["spaces", " "],
      ["tabs and new lines", "\t\n"],
      ["commas", ","],
      ["spaced commas", " , "],
      ["slashes", "/"],
      ["and", " and "],
      ["&", " & "],
      ["plus signs", "+ "],
      ["open brackets", "("],
      ["open square brackets", "["],
      ["closed brackets", "(),".repeat(4)],
      ["words", "x y "],
    ])("reads an entry with a long run of %s in linear time", (_what, unit) => {
      const read = (size: number) => spoken({}, cv(`Spanish${unit.repeat(size)}German`));
      expect(read(3)).toContain("en");
      expect(growth(read, 4_000)).toBeLessThan(LINEAR);
    });

    it("never adds the CV's to the ones the profile lists", () => {
      expect(spoken({ languages: [{ name: "German" }] }, cv("Spanish"))).toEqual(["de"]);
    });

    it("so a posting in the CV's language, or in English, asks for nothing more", () => {
      const needs = (language: string, from: unknown) =>
        judgeForJob(
          quiet({ languages: { value: [language], quote: `${language} required` } }),
          eligibilityContext(profile({ country: "United States" }), from as never),
          null,
        ).reasons.filter((reason) => reason.kind === "languages");

      expect(needs("Portuguese", cv("Português"))).toEqual([]);
      expect(needs("English", cv("Spanish"))).toEqual([]);
      expect(needs("German", cv("Spanish"))).toEqual([
        { kind: "languages", level: "check", text: "Needs German", quote: "German required" },
      ]);
    });
  });
});
