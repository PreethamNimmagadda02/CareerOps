import { COUNTRY_CODES, countryName } from "./geo/countries.js";
import { isCurrencyCode } from "./geo/locale-data.js";
import type { JobScore, Rating, ScoreInputs } from "./scoring.js";
import { oneLine } from "./text.js";

/**
 * The prompt's "country and currency" block: the lines whose value is known, or "" when neither
 * is. Starts with a blank line, so it can follow the profile directly.
 */
function candidateLocaleBlock(
  country: string | null | undefined,
  currency: string | null | undefined,
): string {
  const lines: string[] = [];
  if (typeof country === "string" && COUNTRY_CODES.includes(country)) {
    lines.push(`Country: ${countryName(country)} (${country})`);
  }
  if (isCurrencyCode(currency)) lines.push(`Currency: ${currency}`);
  return lines.length > 0 ? `\n\n## CANDIDATE COUNTRY AND CURRENCY\n${lines.join("\n")}` : "";
}

/** The years of work, counted from the CV's dates, or "" when it has none to count. */
function experienceBlock(years: number | null | undefined): string {
  if (years === null || years === undefined) return "";
  const shown = years < 1 ? `${Math.round(years * 12)} months` : `${years.toFixed(1)} years`;
  return `\n\n## CANDIDATE EXPERIENCE\nWork so far, counted from the dates in the CV: ${shown}. Use this number; don't count again.`;
}

/** The most of a job's stored location the prompt gets: a long list of offices still fits. */
const MAX_LOCATION_CHARS = 300;

/** One job and the candidate it is held against. */
export interface JobPrompt {
  cv: string;
  profileYml: string;
  jdText: string;
  company: string;
  role: string;
  /** Where the job board lists the job. The page's text often leaves it out. */
  jobLocation?: string | null;
  /** ISO code of the candidate's country. */
  candidateCountry?: string | null;
  /** ISO 4217 code of the candidate's currency. */
  candidateCurrency?: string | null;
  /** The candidate's years of work, counted in code. */
  candidateYears?: number | null;
}

/** The candidate and the job: what every prompt starts with. `extra` goes after the description. */
function opening(job: JobPrompt, extra = ""): string {
  const { cv, profileYml, jdText, company, role } = job;
  const localeBlock = candidateLocaleBlock(job.candidateCountry, job.candidateCurrency);
  const location = oneLine(job.jobLocation ?? "", MAX_LOCATION_CHARS);
  const locationLine = location ? `Location as listed: ${location}\n` : "";
  return `You are an expert career advisor evaluating a job opportunity for a candidate.

## CANDIDATE CV
${cv}

## CANDIDATE PROFILE
${profileYml}${localeBlock}${experienceBlock(job.candidateYears)}

## JOB: ${company} — ${role}
${locationLine}${jdText}${extra}

---

Produce a structured evaluation with EXACTLY these sections. Be specific — no fluff.

`;
}

/** The line the pay is read from, for the score. */
function payLine(candidateCurrency: string | null | undefined): string {
  const currency = isCurrencyCode(candidateCurrency) ? candidateCurrency : null;
  return `one line in exactly this form, ${currency ? `in ${currency} (converted roughly if the job pays in another currency)` : "in the currency the job pays in"}, or "PAY: NONE" if you have no data:
PAY: ${currency ?? "<ISO code>"} <lowest>-<highest> a year`;
}

/** Sections A to F of a report. `payEnd` ends the section about pay. */
const reportSections = (payEnd = ""): string => `## A) ROLE SUMMARY
| Field | Value |
|---|---|
| Kind of work | the job's own field in two to four words, such as "Brand design", "Backend engineering" or "Financial control" |
| Domain | ... |
| Seniority | ... |
| Remote | ... |
| TL;DR | one sentence |

## B) CV MATCH
Map each key JD requirement to a specific line/project from the CV:
| JD Requirement | CV Evidence | Strength (Strong/Partial/Gap) |
|---|---|---|

**Gaps** subsection: list any hard blockers (no CV coverage) + mitigation.

## C) LEVEL & STRATEGY
- Detected seniority vs candidate's natural level for this kind of work
- How to frame the application (specific phrases, proof points to lead with)
- If likely downleveled: acceptable and why?

## D) COMPENSATION
- Estimated pay range for this role in the job's country, in that country's currency, with its ISO 4217 code (for example "<ISO code> <low>–<high> a year"). For a remote role, use the candidate's country unless the posting states pay for another country.
- If the candidate's currency (see CANDIDATE COUNTRY AND CURRENCY) is different, add the range in the candidate's currency in brackets, marked "about".
- Name the pay sources you used: ones people in the job's country rely on (national salary surveys, local job boards' salary data, Glassdoor or Levels.fyi where they cover that country). If you have no data, say so instead of guessing.
- Does it meet the candidate's target based on their profile?
${payEnd}
## E) CV PERSONALIZATION (Top 5 changes)
| # | Section | Current | Proposed change | Why |
|---|---|---|---|---|

## F) INTERVIEW PREP (Top 5 STAR stories)
| # | JD Requirement | STAR Story | Result | Reflection |
|---|---|---|---|---|`;

/** The facts about who can be hired. They are checked against the description (`parseEligibility`). */
const ELIGIBILITY = `## ELIGIBILITY
Fill this in from the job description only, not the CV or profile. Write
exactly these six lines, in this order. After each value write " — " and a
quote copied word for word from the job description that shows it, in double
quotes: one continuous phrase or sentence, never reworded, never pieces joined
with "...". If the job description says nothing about it, write none instead
of a quote.
SPONSORSHIP: YES | NO | UNKNOWN — "<exact quote from the posting, or none>"
WORK_AUTHORIZATION: <countries required, or NONE> — "<quote or none>"
MIN_YEARS: <number or NONE> — "<quote or none>"
CLEARANCE: YES | NO — "<quote or none>"
REMOTE_SCOPE: ANYWHERE | NOT_REMOTE | <comma-separated countries> — "<quote or none>"
LANGUAGES: <every required language, including English, or NONE> — "<quote or none>"
How to choose each value:
- SPONSORSHIP: NO if the posting says it won't sponsor a visa, or requires
  citizenship, permanent residency or the right to work without sponsorship.
  YES only if it says it sponsors visas. UNKNOWN if it doesn't say.
- WORK_AUTHORIZATION: the countries the candidate must already be allowed to
  work in, or NONE.
- MIN_YEARS: the fewest years of experience the posting requires ("5+ years"
  is 5, "3-5 years" is 3). Years that are only preferred don't count.
- CLEARANCE: YES only if a security clearance is required.
- REMOTE_SCOPE: ANYWHERE if the role is remote with no country limit,
  NOT_REMOTE if it is onsite or hybrid or doesn't mention remote work,
  otherwise the countries remote work is limited to.
- LANGUAGES: every language the posting requires, including English, or NONE.`;

/** The ratings a score is worked out from. `skillsFrom` is where the answer lists the skills. */
const ratings = (skillsFrom: string): string => `## SCORE BREAKDOWN
Rate how well this job and this candidate fit, from 1 to 5; halves such as 3.5 are allowed. Use
the whole range: most jobs are not a 4. Rate each line on its own evidence, so one problem lowers
one line only. Write exactly these lines, each reason one short sentence that speaks to the
candidate as "you":
- Skills Match: X/5 — reason
- Level Match: X/5 — reason
- Role Fit: X/5 — reason
- Location: X/5 — reason
WHY: <one sentence: what speaks most for this job, and what speaks most against it>
How to choose each rating:
- Skills Match, from ${skillsFrom}: 5 when the CV shows every required skill in real
  work; 4 when it shows the main ones and a lesser one is missing; 3 when about half are there;
  2 when only a few are, or only as a side note; 1 when it is other work. Close relatives (one SQL
  database for another, React for Vue) count as half. Preferred skills only settle a tie.
- Level Match, the scope and seniority the job asks for against what the candidate has done:
  5 the same; 4 slightly above or below; 3 one level up or down; 2 clearly more than one;
  1 two or more levels away.
- Role Fit, the kind of work and the field against the candidate's target roles and past work:
  5 a target role in a field they know; 4 a target role in a new field; 3 a neighbouring role;
  2 a role with little in common; 1 a different discipline.
- Location, where the job is done against where the candidate lives and the places they want:
  5 they can do it from there; 3 the posting leaves it unclear, or it means moving to a place
  they didn't name; 1 it can't be done from any of them.
Don't write an overall score, a verdict or whether to apply: that is worked out from these ratings.`;

/**
 * The prompt for a job's score: only what the score, the verdict and the row are read from, in the
 * headings and line forms of the full report, so the same code reads both. The answer rates the
 * job; the score and the verdict are worked out from it in `scoring.ts`.
 */
export function buildScorePrompt(job: JobPrompt): string {
  return `${opening(job)}## A) ROLE SUMMARY
| Field | Value |
|---|---|
| Kind of work | the job's own field in two to four words, such as "Brand design", "Backend engineering" or "Financial control" |
| Remote | remote, hybrid or on-site, in under ten words |
| TL;DR | one sentence |

## B) CV MATCH
The posting's required skills, at most eight, on one line each and nothing else on the line:
<skill>: Strong | Partial | Gap
**Gaps**: at most three hard blockers, each in under ten words.

## D) COMPENSATION
Only ${payLine(job.candidateCurrency)}

${ELIGIBILITY}

${ratings("section B")}`;
}

/** What scoring a job found out: its ratings, the score worked out from them, and the facts. */
export interface GivenScore {
  inputs: ScoreInputs;
  result: JobScore;
  /** The posting's facts in one line (`describeEligibilityFacts`). */
  facts: string;
}

/** What was found when the job was scored, for the report to go by. */
function foundWhenScored({ inputs, result, facts }: GivenScore): string {
  const line = (label: string, { score, reason }: Rating) =>
    `- ${label}: ${Number(score.toFixed(2))}/5${reason ? ` — ${reason}` : ""}`;
  const { pay } = inputs;
  const lines = [
    ...result.dimensions.map((dimension) => line(dimension.label, dimension)),
    ...(inputs.location ? [line("Location", inputs.location)] : []),
    `Verdict: ${result.recommendation?.replaceAll("_", " ") ?? "none"}${result.recommendationNote ? ` — ${result.recommendationNote}` : ""}`,
    ...(inputs.why && inputs.why !== result.recommendationNote ? [`Why: ${inputs.why}`] : []),
    ...(pay
      ? [
          `Pay ${pay.posted ? "in the posting" : "estimate"}: ${pay.currency} ${pay.low}-${pay.high} a year`,
        ]
      : []),
    `Who can be hired: ${facts}`,
  ];
  return `\n\n## WHAT WAS FOUND WHEN THE JOB WAS SCORED\n${lines.join("\n")}\nThese are settled. Don't rate the job again, and don't contradict them.`;
}

/**
 * The prompt for a scored job's report: sections A to F, written to go with the score it already
 * has. The eligibility and score sections are added from what is stored (`report-run.ts`).
 */
export function buildReportPrompt(job: JobPrompt, given: GivenScore): string {
  return `${opening(job, foundWhenScored(given))}${reportSections()}`;
}

/** The full report with its ratings, in one answer. */
export function buildPrompt(job: JobPrompt): string {
  return `${opening(job)}${reportSections(`- Last, ${payLine(job.candidateCurrency)}\n`)}

${ELIGIBILITY}

${ratings("the table in section B")}`;
}

/**
 * Parse the overall score from a stored report. Handles common LLM formatting
 * variants including:
 *   - `OVERALL_SCORE: 4.2/5`
 *   - `**OVERALL_SCORE:** **4.2 / 5**`
 *   - `| **OVERALL_SCORE** | **3.6 / 5** |`  (table cell)
 *   - `| **Overall Score** | **3.4/5** |`     (table cell, title-case)
 *   - `| **Overall** | **3.5 / 5** |`          (table cell, short label)
 *   - `Overall Score (weighted)\n[ (3.5×0.35) + ... = 3.5 / 5 ]`  (calculation)
 */
export function parseScore(text: string): string | null {
  // Pattern 1 – inline / bold variants: OVERALL_SCORE: X/5 or OVERALL SCORE: X/5
  const inline = text.match(/OVERALL[_\s]SCORE[\s:*]+\**\s*([\d.]+)\s*\/\s*5/i);
  if (inline) return parseFloat(inline[1] as string).toFixed(1);

  // Pattern 2 – markdown table cell: | **Overall...** | **X.X / 5** ... |
  // Matches labels: "OVERALL_SCORE", "Overall Score", "Overall"
  const table = text.match(
    /\|\s*\**\s*Overall(?:[_\s]Score)?\s*\**\s*\|\s*\**\s*([\d.]+)\s*\/\s*5/i,
  );
  if (table) return parseFloat(table[1] as string).toFixed(1);

  // Pattern 3 – weighted-calculation form. An "Overall Score" label followed
  // (possibly across several lines) by a math expression whose result is
  // `= X / 5`. Two shapes occur in the wild:
  //   Overall Score (weighted)
  //   [ (3.5×0.35) + (2×0.20) + ... = 3.5 / 5 ]                 (one `=`)
  // and the expanded multi-line form where the result is on its own line:
  //   **Weighted Overall Score**
  //   = (3×0.35) + (2×0.20) + ... + (3×0.15)
  //   = **3.25 / 5**                                            (second `=`)
  // The lazy `[\s\S]*?` walks past intermediate `=` signs (calc expansions,
  // which are followed by `(` not a digit) until it reaches `= <number> / 5`.
  // `\**` tolerates bold markers around the final number.
  const weighted = text.match(/Overall(?:[_\s]Score)?\b[\s\S]*?=\s*\**\s*([\d.]+)\s*\/\s*5/i);
  if (weighted) return parseFloat(weighted[1] as string).toFixed(1);

  return null;
}
