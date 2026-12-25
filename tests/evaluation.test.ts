import { describe, expect, it } from "vitest";

import {
  DIMENSION_WEIGHT_PCT,
  parseArchetype,
  parseComp,
  parseDimensions,
  parseEvaluation,
  parseGaps,
  parseRecommendation,
} from "../src/lib/evaluation.js";
import { buildPrompt } from "../src/lib/prompt.js";

const REPORT = `# Evaluation: Acme — Senior AI Engineer

**Date:** 2026-07-01
**URL:** https://jobs.acme.com/123
**Provider:** nvidia / model-x
**Report #:** 42

---

## ARCHETYPE
**Agentic/Automation** — the role centres on building autonomous LLM workflows.

## A) ROLE SUMMARY
| Field | Value |
|---|---|
| Archetype | Agentic/Automation |
| Domain | Developer tooling |
| Seniority | Senior |
| Remote | Fully remote (India OK) |
| TL;DR | Build agent pipelines for enterprise automation. |

## B) CV MATCH
| JD Requirement | CV Evidence | Strength (Strong/Partial/Gap) |
|---|---|---|
| LLM orchestration | Built multi-agent system at X | Strong |
| Kubernetes | Deployed services on EKS | Partial |

**Gaps**
- No production Rust experience — mitigate by highlighting Go systems work.
- Limited enterprise sales exposure.

## C) LEVEL & STRATEGY
- Senior matches the candidate's level.

## D) COMPENSATION
- Estimated salary range: ₹45–60 LPA for India/remote.
- Meets the candidate's target.

## E) CV PERSONALIZATION (Top 5 changes)
| # | Section | Current | Proposed change | Why |
|---|---|---|---|---|

## F) INTERVIEW PREP (Top 5 STAR stories)
| # | JD Requirement | STAR Story | Result | Reflection |
|---|---|---|---|---|

## SCORE BREAKDOWN
- Technical Fit: 4.5/5 — strong overlap with agent tooling.
- Level Match: 4/5 — senior-for-senior.
- Location/Remote: 5/5 — fully remote.
- Growth Potential: 3.5/5 — narrow domain.
- Domain Fit: 4/5 — adjacent experience.

**OVERALL_SCORE: 4.3/5**
(Tech 35% + Level 30% + Location 15% + Growth 10% + Domain 10%)

## RECOMMENDATION
**APPLY NOW** — top-quartile fit; tailor the CV summary first.
`;

describe("parseEvaluation with an ELIGIBILITY section", () => {
  it("parses the same insights when the report has an ELIGIBILITY section", () => {
    const eligibility = [
      "## ELIGIBILITY",
      'SPONSORSHIP: NO — "we are unable to sponsor visas for this role"',
      'WORK_AUTHORIZATION: United States — "must be authorized to work in the United States"',
      'MIN_YEARS: 5 — "5+ years of backend experience"',
      'CLEARANCE: NO — "none"',
      'REMOTE_SCOPE: NOT_REMOTE — "none"',
      'LANGUAGES: NONE — "none"',
      "",
    ].join("\n");
    const withEligibility = REPORT.replace(
      "## SCORE BREAKDOWN",
      `${eligibility}\n## SCORE BREAKDOWN`,
    );
    expect(withEligibility).not.toBe(REPORT);
    expect(parseEvaluation(withEligibility)).toEqual(parseEvaluation(REPORT));
  });
});

describe("dimension weights", () => {
  it("sum to 100%", () => {
    expect(DIMENSION_WEIGHT_PCT.reduce((t, d) => t + d.pct, 0)).toBe(100);
  });

  it("rank Technical Fit and Level Match above every other dimension", () => {
    const pct = Object.fromEntries(DIMENSION_WEIGHT_PCT.map((d) => [d.label, d.pct]));
    const rest = DIMENSION_WEIGHT_PCT.filter(
      (d) => d.label !== "Technical Fit" && d.label !== "Level Match",
    ).map((d) => d.pct);
    expect(Math.min(pct["Technical Fit"]!, pct["Level Match"]!)).toBeGreaterThan(Math.max(...rest));
  });

  // The model computes the overall score from the percentages baked into the
  // prompt string, while the UI renders the weights held in evaluation.ts.
  // Nothing links the two at runtime, so drift here would have the UI reporting
  // a weighting the score was never calculated with.
  it("match the percentages written into the evaluation prompt", () => {
    const prompt = buildPrompt({ cv: "", profileYml: "", jdText: "", company: "X", role: "Y" });
    const short: Record<string, string> = {
      "Technical Fit": "Tech",
      "Level Match": "Level",
      "Location/Remote": "Location",
      "Growth Potential": "Growth",
      "Domain Fit": "Domain",
    };
    const expected = DIMENSION_WEIGHT_PCT.map((d) => `${short[d.label]} ${d.pct}%`).join(" + ");
    expect(prompt).toContain(`(${expected})`);
  });
});

describe("parseDimensions", () => {
  it("parses all five dimensions with reasons", () => {
    const dims = parseDimensions(REPORT);
    expect(dims).toHaveLength(5);
    expect(dims[0]).toMatchObject({ key: "technical", score: 4.5, weight: 0.35 });
    expect(dims[0]?.reason).toContain("agent tooling");
    expect(dims.map((d) => d.score)).toEqual([4.5, 4, 5, 3.5, 4]);
  });

  it("parses table-cell layout", () => {
    const text = [
      "## SCORE BREAKDOWN",
      "| Dimension | Score | Why |",
      "|---|---|---|",
      "| Technical Fit | 3/5 | decent |",
      "| Level Match | 2/5 | downlevel |",
    ].join("\n");
    const dims = parseDimensions(text);
    expect(dims).toHaveLength(2);
    expect(dims[0]).toMatchObject({ key: "technical", score: 3 });
    expect(dims[1]).toMatchObject({ key: "level", score: 2 });
  });

  it("returns empty for missing section", () => {
    expect(parseDimensions("no scores here")).toEqual([]);
  });

  it("parses bold table labels with bare-number ratings (no /5)", () => {
    const text = [
      "## SCORE BREAKDOWN",
      "| Dimension | Rating (1‑5) | Reason |",
      "|-----------|-------------|--------|",
      "| **Technical Fit** | 3.5 | Strong Python; missing Terraform. |",
      "| **Level Match** | 2.0 | JD expects 5+ yr senior. |",
      "| **Location/Remote** | 5.0 | Fully remote. |",
      "| **Growth Potential** | 4.0 | High-impact early-career talent. |",
      "| **Domain Fit** | 4.0 | Aligns with audio-data work. |",
    ].join("\n");
    const dims = parseDimensions(text);
    expect(dims).toHaveLength(5);
    expect(dims.map((d) => d.score)).toEqual([3.5, 2, 5, 4, 4]);
    expect(dims[0]?.reason).toContain("missing Terraform");
  });

  it("keeps parsing when subsections use ### headings", () => {
    const text = [
      "## SCORE BREAKDOWN",
      "### Details",
      "- Technical Fit: 4/5 — good.",
      "## RECOMMENDATION",
    ].join("\n");
    expect(parseDimensions(text)).toHaveLength(1);
  });
});

describe("parseRecommendation", () => {
  it("parses the verdict and note", () => {
    const { recommendation, note } = parseRecommendation(REPORT);
    expect(recommendation).toBe("APPLY_NOW");
    expect(note).toContain("top-quartile fit");
  });

  it("prefers the longer token over its prefix", () => {
    const { recommendation } = parseRecommendation(
      "## RECOMMENDATION\nAPPLY WITH TWEAKS — fix the summary.",
    );
    expect(recommendation).toBe("APPLY_WITH_TWEAKS");
  });

  it("ignores an echoed choice list", () => {
    const { recommendation } = parseRecommendation(
      "## RECOMMENDATION\nAPPLY NOW | APPLY WITH TWEAKS | MONITOR | SKIP\n**MONITOR** — wait for a better opening.",
    );
    expect(recommendation).toBe("MONITOR");
  });

  it("prefers the VERDICT line over a copied list of score bands", () => {
    const { recommendation, note } = parseRecommendation(
      [
        "## RECOMMENDATION",
        "- 4.2 or higher: APPLY NOW",
        "- 3.6 to 4.1: APPLY WITH TWEAKS",
        "- 3.0 to 3.5: MONITOR",
        "**VERDICT:** **MONITOR** — some fit, but the role is two levels up.",
      ].join("\n"),
    );
    expect(recommendation).toBe("MONITOR");
    expect(note).toBe("some fit, but the role is two levels up.");
  });

  it("reads a plain VERDICT line", () => {
    const { recommendation } = parseRecommendation(
      "## RECOMMENDATION\nVERDICT: APPLY WITH TWEAKS — lead with the API work.",
    );
    expect(recommendation).toBe("APPLY_WITH_TWEAKS");
  });

  it("returns null when absent", () => {
    expect(parseRecommendation("nothing useful").recommendation).toBeNull();
  });
});

describe("buildPrompt verdict rules", () => {
  it("ties each verdict to a score band and asks for one VERDICT line", () => {
    const prompt = buildPrompt({ cv: "", profileYml: "", jdText: "", company: "X", role: "Y" });
    expect(prompt).toContain("4.2 or higher: APPLY NOW");
    expect(prompt).toContain("3.6 to 4.1: APPLY WITH TWEAKS");
    expect(prompt).toContain("3.0 to 3.5: MONITOR");
    expect(prompt).toContain("below 3.0: SKIP");
    expect(prompt).toContain("VERDICT: <APPLY NOW | APPLY WITH TWEAKS | MONITOR | SKIP>");
  });
});

describe("parseArchetype", () => {
  it("parses the canonical archetype", () => {
    expect(parseArchetype(REPORT)).toBe("Agentic/Automation");
  });

  it("falls back to the summary table", () => {
    const text = "## A) ROLE SUMMARY\n| Archetype | Software Engineering |\n";
    expect(parseArchetype(text)).toBe("Software Engineering");
  });
});

describe("parseComp", () => {
  it("finds the salary line in section D", () => {
    expect(parseComp(REPORT)).toContain("₹45–60 LPA");
  });

  it("returns null without money mentions", () => {
    expect(parseComp("## D) COMPENSATION\n- Unknown.\n## E) NEXT")).toBeNull();
  });

  it("finds pay written in any currency", () => {
    const report = (lines: string) => `## D) COMPENSATION\n${lines}\n## E) NEXT`;
    expect(parseComp(report("- Estimated pay range: CHF 120’000–140’000 a year."))).toContain(
      "CHF 120’000–140’000",
    );
    expect(
      parseComp(
        report("- Based on 3 sources.\n- SGD 96,000–120,000 a year (about ₹58,00,000–₹72,00,000)"),
      ),
    ).toMatch(/^SGD 96,000/);
    expect(parseComp(report("- kr 600 000–700 000 a year"))).toContain("kr 600 000");
    // parseComp strips leading digits with the bullet, so a line can't start with its amount.
    expect(parseComp(report("- About 45 lakh to 60 lakh a year"))).toContain("45 lakh");
  });

  it("skips lines that only have numbers", () => {
    expect(parseComp("## D) COMPENSATION\n- Top 5 perks.\n## E) NEXT")).toBeNull();
  });

  // Ruling 8: ISO codes count only in capitals, so a lower-case code is no money mention.
  it("reads a currency code only in capitals", () => {
    const report = (lines: string) => `## D) COMPENSATION\n${lines}\n## E) NEXT`;
    expect(parseComp(report("- usd 120,000 a year"))).toBeNull();
    expect(parseComp(report("- USD 120,000 a year"))).toBe("USD 120,000 a year");
  });
});

describe("parseGaps", () => {
  it("collects gap bullets", () => {
    const gaps = parseGaps(REPORT);
    expect(gaps).toHaveLength(2);
    expect(gaps[0]).toContain("Rust");
  });

  it("returns empty when no gaps subsection", () => {
    expect(parseGaps("## B) CV MATCH\nAll strong.")).toEqual([]);
  });

  it("parses the table form under a ### Gaps heading", () => {
    const text = [
      "## B) CV MATCH",
      "| JD Requirement | CV Evidence | Strength |",
      "|---|---|---|",
      "| Security certs | None listed | **Gap** |",
      "",
      "### Gaps – Hard blockers & Mitigation",
      "| Gap | Why it matters | Mitigation |",
      "|---|---|---|",
      "| **Formal security certifications** | Screened by recruiters. | Add a security section. |",
      "| **Cloud security tooling (CSPM, SIEM)** | Core to the role. | Highlight DSPM exposure. |",
      "",
      "## C) LEVEL & STRATEGY",
    ].join("\n");
    const gaps = parseGaps(text);
    expect(gaps).toHaveLength(2);
    expect(gaps[0]).toBe("Formal security certifications");
    expect(gaps[1]).toContain("CSPM");
  });
});

describe("parseEvaluation", () => {
  it("assembles the full insight set", () => {
    const e = parseEvaluation(REPORT);
    expect(e.score).toBe("4.3");
    expect(e.scoreNumeric).toBe(4.3);
    expect(e.recommendation).toBe("APPLY_NOW");
    expect(e.archetype).toBe("Agentic/Automation");
    expect(e.tldr).toContain("agent pipelines");
    expect(e.remote).toContain("Fully remote");
    expect(e.comp).toContain("LPA");
    expect(e.dimensions).toHaveLength(5);
    expect(e.gaps).toHaveLength(2);
  });

  it("degrades gracefully on unstructured text", () => {
    const e = parseEvaluation("The model refused to answer.");
    expect(e.score).toBeNull();
    expect(e.scoreNumeric).toBeNull();
    expect(e.recommendation).toBeNull();
    expect(e.dimensions).toEqual([]);
    expect(e.gaps).toEqual([]);
  });
});
