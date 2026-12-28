/**
 * What a job's score is held against (`standingOn`), and working the stored scores out again when
 * that changes (`rescoreJobs`): the user moved, got a work permit, asked for more pay or added a
 * job to their résumé. No model call: the ratings are stored with each score.
 */
import { AppStatus, Prisma } from "@prisma/client";

import { db } from "./db.js";
import {
  eligibilityContext,
  readEligibilityFacts,
  type EligibilityContext,
  type EligibilityFacts,
} from "./eligibility.js";
import type { ScoreDimension } from "./evaluation.js";
import { yearsWorked } from "./job-fit.js";
import { readOtherPlaces } from "./job-copies.js";
import { locationMatch } from "./matching.js";
import type { CV } from "./cv-store.js";
import { blockedReasons, matchingPrefsFor } from "./preference-fit.js";
import type { MatchingPrefs, Profile } from "./profile-store.js";
import { ratingsIn, scoreJob, type JobScore, type ScoreInputs, type Standing } from "./scoring.js";
import { targetPay, type YearlyPay } from "./stated-pay.js";
import { profileCountry } from "./user-locale.js";

/** The user as their profile and résumé describe them. */
export interface Person {
  years: number | null;
  pay: YearlyPay | null;
  country: string | null;
  prefs: MatchingPrefs;
  eligibility: EligibilityContext;
}

export function personFrom(profile: Profile | null, cv: CV | null, now: Date): Person {
  return {
    years: cv ? yearsWorked(cv.experience ?? [], now) : null,
    pay: targetPay(profile),
    country: profileCountry(profile),
    prefs: matchingPrefsFor(profile),
    eligibility: eligibilityContext(profile, cv),
  };
}

/** How the person stands on one job: where it is, and whether they could be hired for it. */
export function standingOn(
  job: { location: string | null; otherPlaces?: unknown; facts: EligibilityFacts | null },
  person: Person,
): Standing {
  const places = [job.location ?? "", ...readOtherPlaces(job.otherPlaces).map((o) => o.place)];
  const blocked = job.facts ? blockedReasons(job, job.facts, person.prefs, person.eligibility) : [];
  return {
    years: person.years,
    pay: person.pay,
    country: person.country,
    inListedPlace: places.some((place) => locationMatch(place, person.prefs).preferred),
    blockedBecause: blocked.length > 0 ? blocked.map(({ text }) => text).join("; ") : null,
  };
}

/** The stored `insights` column, as far as scoring needs it. */
interface StoredInsights {
  dimensions?: ScoreDimension[];
  recommendationNote?: string | null;
  inputs?: ScoreInputs;
}

/**
 * What a stored score was worked out from. A job scored before scores were worked out in code has
 * the model's ratings, the reason it gave, and the years its description asks for.
 */
export function storedInputs(
  insights: unknown,
  facts: EligibilityFacts | null,
): ScoreInputs | null {
  if (typeof insights !== "object" || insights === null) return null;
  const { inputs, dimensions, recommendationNote } = insights as StoredInsights;
  if (inputs) return inputs;
  if (!Array.isArray(dimensions)) return null;
  return {
    ...ratingsIn(dimensions),
    yearsAsked: facts?.minYears.value ?? null,
    pay: null,
    why: recommendationNote ?? null,
  };
}

/**
 * Work out again the scores of the user's jobs they haven't applied to yet, and store the ones that
 * changed. Returns how many did. A job scored anew meanwhile is left with its new score.
 */
export async function rescoreJobs(userId: string, person: Person): Promise<number> {
  const rows = await db.application.findMany({
    where: { userId, status: AppStatus.Evaluated, scoreNumeric: { not: null } },
    select: {
      id: true,
      score: true,
      recommendation: true,
      location: true,
      otherPlaces: true,
      eligibility: true,
      insights: true,
      evaluatedAt: true,
    },
  });
  let changed = 0;
  for (const row of rows) {
    const facts = readEligibilityFacts(row.eligibility);
    const inputs = storedInputs(row.insights, facts);
    if (!inputs) continue;
    const result = scoreJob(inputs, standingOn({ ...row, facts }, person));
    if (result.score === null || !differs(row, result)) continue;
    const { count } = await db.application.updateMany({
      where: { id: row.id, userId, evaluatedAt: row.evaluatedAt },
      data: {
        score: `${result.score}/5`,
        scoreNumeric: result.scoreNumeric,
        recommendation: result.recommendation,
        insights: {
          ...(row.insights as Prisma.JsonObject),
          dimensions: result.dimensions,
          recommendationNote: result.recommendationNote,
          limit: result.limit,
          inputs,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    changed += count;
  }
  return changed;
}

function differs(
  row: { score: string; recommendation: string | null; insights: Prisma.JsonValue },
  result: JobScore,
): boolean {
  const { dimensions, limit } = row.insights as { dimensions?: ScoreDimension[]; limit?: string };
  const shape = (list: readonly ScoreDimension[]) =>
    list.map(({ key, score, weight, reason }) => [key, score, weight.toFixed(3), reason]);
  return (
    row.score !== `${result.score}/5` ||
    row.recommendation !== result.recommendation ||
    (limit ?? null) !== result.limit ||
    JSON.stringify(shape(dimensions ?? [])) !== JSON.stringify(shape(result.dimensions))
  );
}
