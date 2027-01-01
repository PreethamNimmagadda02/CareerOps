/**
 * How well a scored job fits its user, from 1 to 5, and what to do about it.
 *
 * The model reads the description and rates what takes judgement: the skills, the level, the kind
 * of work, the place. Everything that can be counted is worked out here, from the user's own
 * profile: the years they have against the years asked, the pay against the pay they want, whether
 * they could be hired there at all, and the score itself. A model asked to do the sums as well got
 * them wrong, and told people to apply to jobs that wouldn't take them.
 *
 * Pure: `rescore.ts` runs it again on the stored ratings when the profile changes.
 */
import type { EvaluationInsights, Recommendation, ScoreDimension } from "./evaluation.js";
import { parseDimensions, section } from "./evaluation.js";
import { formatSalary, mentionsDayOrWeek, parseSalary } from "./money.js";
import { yearlyPay, type YearlyPay } from "./stated-pay.js";

/**
 * What the score is made of. Whether the user can do the job decides most, then whether it is
 * pitched at their level. The place isn't one of them: a scan only adds jobs in the places they
 * want, so it would lift every score alike. A wrong place limits the score instead (`limitOn`).
 *
 * Chosen by comparing scores with 74 jobs judged by hand for eleven made-up people.
 */
const FACTORS = [
  { key: "technical", label: "Skills match", weight: 0.45 },
  { key: "level", label: "Experience level", weight: 0.25 },
  { key: "domain", label: "Role fit", weight: 0.2 },
  { key: "pay", label: "Pay", weight: 0.1 },
] as const;

/** The weights as whole percentages, for the screens that explain the score. */
export const FACTOR_WEIGHTS: ReadonlyArray<{ label: string; pct: number }> = FACTORS.map(
  ({ label, weight }) => ({ label, pct: Math.round(weight * 100) }),
);

/** One rating from 1 to 5, with the reason for it. */
export interface Rating {
  score: number;
  reason?: string;
}

/** What scoring a job once found out, kept with it so its score can be worked out again. */
export interface ScoreInputs {
  skills: Rating | null;
  level: Rating | null;
  role: Rating | null;
  location: Rating | null;
  /** The fewest years of experience the description asks for. */
  yearsAsked: number | null;
  /** What the job pays: `posted` when the description says it, else the model's estimate. */
  pay: (YearlyPay & { posted: boolean }) | null;
  /** The model's sentence on why the user should apply or not. */
  why: string | null;
}

/** What the inputs are held against. */
export interface Standing {
  /** The user's years of work; null when their résumé has no readable dates. */
  years: number | null;
  /** The pay they want; null when they haven't said. */
  pay: YearlyPay | null;
  /** Their country, for the way amounts are written. */
  country: string | null;
  /** The job is in a place they listed, so the model's view of the place doesn't count. */
  inListedPlace: boolean;
  /** Why they can't be hired for it (the eligibility rules' "blocked"), or null. */
  blockedBecause: string | null;
}

export interface JobScore {
  /** One decimal, e.g. "4.2"; null when a rating the score can't do without is missing. */
  score: string | null;
  scoreNumeric: number | null;
  recommendation: Recommendation | null;
  recommendationNote: string | null;
  /** The factors that counted, each with the share of the score it had. */
  dimensions: ScoreDimension[];
  /** What kept the score below what the factors give, or null. */
  limit: string | null;
}

/** Years as a person says them: to the half year, and to the year from five on. */
export const aboutYears = (count: number): number =>
  count < 5 ? Math.round(count * 2) / 2 : Math.round(count);

/** Whether `years` of work are so far short of the `asked` ones that the score is held at 2.9. */
export const farShort = (asked: number, years: number): boolean =>
  asked - years > 3 && years < asked / 2;

/** How far short of the years asked for the user is, as a rating. */
function ratingForGap(gap: number): number {
  if (gap <= 0.5) return 5;
  if (gap <= 1) return 4;
  if (gap <= 2) return 3;
  return gap <= 3 ? 2 : 1;
}

/** "Asks for 5+ years; you have less than one." */
const shortfall = (asked: number, has: number): string =>
  `Asks for ${asked}+ years; you have ${has < 0.75 ? "less than one" : `about ${aboutYears(has)}`}.`;

/**
 * The level, with the years counted: when the job asks for more than the user has, the model's
 * rating is brought down by how far short they are. Having more is left to the model.
 */
function levelRating(rated: Rating, asked: number | null, has: number | null): Rating {
  if (asked === null || has === null || has >= asked) return rated;
  const counted = (rated.score + ratingForGap(asked - has)) / 2;
  const short = shortfall(asked, has);
  return {
    score: Math.min(rated.score, counted),
    reason: rated.reason ? `${short} ${rated.reason}` : short,
  };
}

/** "$90,000–$120,000 a year", written the way the user's country writes it. */
function payText({ low, high, currency }: YearlyPay, country: string | null): string {
  return formatSalary(
    { min: low, ...(high > low ? { max: high } : {}), currency, period: "year" },
    country,
  );
}

/** "Posted at …" when the description says it, "Estimated at …" when it is the model's guess. */
function paysText(pay: NonNullable<ScoreInputs["pay"]>, country: string | null): string {
  return `${pay.posted ? "Posted" : "Estimated"} at ${payText(pay, country)}`;
}

/** What the job pays against what the user wants. Null when there is nothing to compare. */
function payRating(
  pay: ScoreInputs["pay"],
  { pay: wanted, country }: Pick<Standing, "pay" | "country">,
): Rating | null {
  if (!pay || !wanted || pay.currency !== wanted.currency) return null;
  const share = pay.high / wanted.low;
  const reached =
    pay.high >= wanted.high ? 5 : share >= 1 ? 4 : share >= 0.9 ? 3 : share >= 0.75 ? 2 : 1;
  // The model guesses at the pay of most jobs, and nearly always that it is enough: that says
  // nothing. A guess that it is too little is worth knowing, but doesn't sink the job.
  if (!pay.posted && reached >= 4) return null;
  return {
    score: pay.posted ? reached : Math.max(2, reached),
    reason: `${paysText(pay, country)}; you want ${payText(wanted, country)}.`,
  };
}

/** The most a score can be when something other than the factors decides, lowest first. */
function limitOn(
  inputs: ScoreInputs,
  standing: Standing,
): { most: number; because: string } | null {
  const { blockedBecause, inListedPlace, years } = standing;
  if (blockedBecause) return { most: 2, because: blockedBecause };
  const { level, role } = inputs;
  if (role && role.score <= 1) {
    return { most: 2.9, because: role.reason ?? "This is a different kind of work." };
  }
  if (level && level.score <= 1) {
    return { most: 2.9, because: level.reason ?? "It is two or more levels away from yours." };
  }
  const asked = inputs.yearsAsked;
  if (asked !== null && years !== null && farShort(asked, years)) {
    return { most: 2.9, because: shortfall(asked, years) };
  }
  const place = inListedPlace ? null : inputs.location;
  if (place && place.score <= 3) {
    return {
      most: place.score <= 2 ? 2.9 : 4.1,
      because: place.reason ?? "You may not be able to work where the job is.",
    };
  }
  return null;
}

/** What to do about a job with this score. */
function recommend(score: number): Recommendation {
  if (score >= 4.2) return "APPLY_NOW";
  if (score >= 3.6) return "APPLY_WITH_TWEAKS";
  return score >= 3 ? "MONITOR" : "SKIP";
}

/**
 * The job's score for this user: the weighted average of the factors something is known about,
 * within the limit that applies. Without a rating of the skills or the level there is no score.
 */
export function scoreJob(inputs: ScoreInputs, standing: Standing): JobScore {
  const { skills, level, role } = inputs;
  if (!skills || !level) {
    return {
      score: null,
      scoreNumeric: null,
      recommendation: null,
      recommendationNote: inputs.why,
      dimensions: [],
      limit: null,
    };
  }
  const ratings: Record<(typeof FACTORS)[number]["key"], Rating | null> = {
    technical: skills,
    level: levelRating(level, inputs.yearsAsked, standing.years),
    domain: role,
    pay: payRating(inputs.pay, standing),
  };
  const known = FACTORS.flatMap(({ key, label, weight }) => {
    const rating = ratings[key];
    return rating ? [{ key, label, weight, ...rating }] : [];
  });
  const total = known.reduce((sum, { weight }) => sum + weight, 0);
  const average = known.reduce((sum, { weight, score }) => sum + weight * score, 0) / total;
  const dimensions = known.map((factor) => ({
    ...factor,
    weight: Math.round((factor.weight / total) * 1000) / 1000,
  }));

  const limit = limitOn(inputs, standing);
  const limited = limit !== null && average > limit.most;
  // Rounded first, so the score shown and the band it falls in always agree.
  const score = (Math.round((limited ? limit.most : average) * 10 + 1e-6) / 10).toFixed(1);
  const because = limited || standing.blockedBecause ? (limit?.because ?? null) : null;
  return {
    score,
    scoreNumeric: Number(score),
    recommendation: recommend(Number(score)),
    recommendationNote: because ?? inputs.why,
    dimensions,
    limit: because,
  };
}

// ─── Reading the model's answer ───────────────────────────────────────────────

const WHY_LINE = /^[\s*_>-]*WHY[\s*_]*:[\s*_]*(\S.*)$/im;
const PAY_LINE = /^[\s*_>-]*PAY[\s*_]*:[\s*_]*(\S.*)$/im;

const plain = (text: string): string => text.replace(/\*\*|__|`/g, "").trim();

/** The pay on the answer's `PAY:` line, for a year, or null. */
function estimatedPay(evaluation: string): YearlyPay | null {
  const line = PAY_LINE.exec(evaluation)?.[1];
  if (!line || mentionsDayOrWeek(line)) return null;
  return yearlyPay(parseSalary(plain(line), null));
}

/**
 * What the model's answer and the description give the score. `posted` is the pay the description
 * states, read in code: it counts before the model's own line.
 */
export function readScoreInputs(
  evaluation: string,
  read: { yearsAsked: number | null; posted: YearlyPay | null },
): ScoreInputs {
  const estimate = estimatedPay(evaluation);
  const why = WHY_LINE.exec(section(evaluation, "SCORE\\s+BREAKDOWN") ?? evaluation)?.[1];
  return {
    ...ratingsIn(parseDimensions(evaluation)),
    yearsAsked: read.yearsAsked,
    pay: read.posted
      ? { ...read.posted, posted: true }
      : estimate && { ...estimate, posted: false },
    why: why ? plain(why) : null,
  };
}

/** The model's ratings among a report's dimensions, old reports' included. */
export function ratingsIn(
  dimensions: readonly ScoreDimension[],
): Pick<ScoreInputs, "skills" | "level" | "role" | "location"> {
  const rating = (key: string): Rating | null => {
    const found = dimensions.find((dimension) => dimension.key === key);
    if (!found || found.score < 1) return null;
    return { score: found.score, ...(found.reason ? { reason: found.reason } : {}) };
  };
  return {
    skills: rating("technical"),
    level: rating("level"),
    role: rating("domain"),
    location: rating("location"),
  };
}

// ─── Writing the report ───────────────────────────────────────────────────────

const SCORE_HEADING = /^#{2,3}[^\S\n]*(?:\*\*)?[^\S\n]*SCORE[^\S\n]+BREAKDOWN[^\n]*$/im;
const VERDICT_HEADING = /^#{2,3}[^\S\n]*(?:\*\*)?[^\S\n]*RECOMMENDATION[^\n]*$/im;

/** `report` without the section under `heading`, up to the next `##` heading. */
function withoutSection(report: string, heading: RegExp): string {
  const found = heading.exec(report);
  if (!found) return report;
  const rest = report.slice(found.index + found[0].length);
  const next = rest.search(/^##\s/m);
  return report.slice(0, found.index) + (next === -1 ? "" : rest.slice(next));
}

/**
 * The report with its score section written from the score worked out here, in the form
 * `parseEvaluation` reads. An answer that couldn't be scored comes back unchanged.
 */
export function reportWithScore(report: string, inputs: ScoreInputs, result: JobScore): string {
  if (result.score === null || result.recommendation === null) return report;
  const line = (label: string, rating: Rating, share: string) =>
    `- ${label}: ${Number(rating.score.toFixed(2))}/5 — ${rating.reason ? `${rating.reason} ` : ""}(${share})`;
  const lines = [
    "## SCORE BREAKDOWN",
    ...result.dimensions.map((d) =>
      line(d.label, d, `${Math.round(d.weight * 100)}% of the score`),
    ),
    ...(inputs.location ? [line("Location", inputs.location, "can only limit the score")] : []),
    "",
    `**OVERALL_SCORE: ${result.score}/5**`,
    ...(result.limit ? ["", `Kept down because: ${result.limit}`] : []),
    "",
    "This is the score on the day of the report. The job's page has the current one, which follows your profile.",
    "",
    "## RECOMMENDATION",
    `VERDICT: ${result.recommendation.replaceAll("_", " ")}${result.recommendationNote ? ` — ${result.recommendationNote}` : ""}`,
  ];
  const rest = withoutSection(withoutSection(report, SCORE_HEADING), VERDICT_HEADING);
  return `${rest.trimEnd()}\n\n${lines.join("\n")}\n`;
}

/**
 * The insights stored with a job: what the report says, with the score worked out here. The pay is
 * written from the amounts read; the report's own line, often long, stands in when there are none.
 */
export function scoredInsights(
  read: EvaluationInsights,
  inputs: ScoreInputs,
  result: JobScore,
  country: string | null,
): EvaluationInsights {
  const comp = inputs.pay ? paysText(inputs.pay, country) : read.comp;
  return { ...read, ...result, comp, inputs };
}
