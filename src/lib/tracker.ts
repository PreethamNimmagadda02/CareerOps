import type { ApplicationRow } from "../types.js";
import { Prisma } from "@prisma/client";
import {
  eligibilityContext,
  judgeEligibility,
  readEligibilityFacts,
  type EligibilityContext,
  type EligibilityFacts,
  type EligibilityStatus,
} from "./eligibility.js";
import type { CV } from "./cv-store.js";
import type { EvaluationInsights } from "./evaluation.js";
import { slugify, today } from "./text.js";
import { db } from "./db.js";
import { refitJobs } from "./fit-store.js";
import { uploadReport } from "./minio.js";
import { getProfile, type Profile } from "./profile-store.js";
import { personFrom, rescoreJobs } from "./rescore.js";

/** Fetch all applications belonging to one user. */
export async function getApplications(userId: string): Promise<ApplicationRow[]> {
  const apps = await db.application.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    omit: { scoredText: true },
  });

  return apps.map((app) => ({
    num: app.id,
    date: app.date,
    company: app.company,
    role: app.role,
    score: app.score,
    status: app.status,
    reportName: app.reportName,
    url: app.url,
    jdText: app.jdText,
    jdError: app.jdError,
    location: app.location ?? null,
    otherPlaces: app.otherPlaces,
  }));
}

/**
 * Record why a row's job description couldn't be read on this scoring
 * attempt, so the dashboard can say so and ask for the text. Cleared when the
 * row is scored (`saveScore`) or the candidate pastes a description.
 * A description pasted while this attempt was still fetching the page wins:
 * the row is left alone.
 */
export async function markJdUnreadable(id: string, userId: string, reason: string): Promise<void> {
  await db.application.updateMany({
    where: { id, userId, jdText: null },
    data: { jdError: reason.slice(0, 200) },
  });
}

/**
 * Allocate the next sequential report number for a single user.
 *
 * This is a per-tenant, atomic counter: a single `UPDATE … RETURNING` bumps
 * `User.reportSeq` and hands back the new value in one round-trip. Two
 * concurrent evaluations — even across separate worker processes — can never
 * receive the same number, and the query touches exactly one row (no scan).
 *
 * (The previous implementation scanned every `Application` row of *every* user
 * and computed the max in JS, which was both O(all-apps) and racy across
 * tenants — two users could be handed the same number.)
 */
export async function nextReportNumber(userId: string): Promise<number> {
  const rows = await db.$queryRaw<Array<{ reportSeq: number }>>`
    UPDATE "User"
    SET "reportSeq" = "reportSeq" + 1
    WHERE id = ${userId}
    RETURNING "reportSeq"
  `;
  const next = rows[0]?.reportSeq;
  if (next == null) {
    throw new Error(`nextReportNumber: no User row for id=${userId}`);
  }
  return next;
}

/** Build the canonical report filename for a given number/company/date. */
export function reportFilename(num: number, company: string, date: string = today()): string {
  return `${String(num).padStart(3, "0")}-${slugify(company)}-${date}.md`;
}

/**
 * Upload an evaluation report directly to MinIO and return its filename.
 * No local file is written.
 */
export async function writeReport(opts: {
  userId: string;
  num: number;
  company: string;
  role: string;
  url: string;
  evaluation: string;
  providerLabel: string;
}): Promise<string> {
  const { userId, num, company, role, url, evaluation, providerLabel } = opts;
  const date = today();
  const filename = reportFilename(num, company, date);
  const content = `# Evaluation: ${company} — ${role}\n\n**Date:** ${date}\n**URL:** ${url}\n**Provider:** ${providerLabel}\n**Report #:** ${num}\n\n---\n\n${evaluation}\n`;
  await uploadReport(userId, filename, content);
  return filename;
}

/**
 * Map parsed evaluation insights to the Application columns they populate.
 */
function insightColumns(insights: EvaluationInsights): Prisma.ApplicationUpdateManyMutationInput {
  return {
    scoreNumeric: insights.scoreNumeric,
    recommendation: insights.recommendation,
    archetype: insights.archetype,
    tldr: insights.tldr,
    remote: insights.remote,
    comp: insights.comp,
    // Plain JSON-serializable payload; Prisma's InputJsonValue doesn't admit
    // `null` object properties structurally, hence the through-unknown cast.
    insights: {
      dimensions: insights.dimensions,
      gaps: insights.gaps,
      recommendationNote: insights.recommendationNote,
      ...(insights.inputs ? { limit: insights.limit ?? null, inputs: insights.inputs } : {}),
    } as unknown as Prisma.InputJsonValue,
    evaluatedAt: new Date(),
  };
}

/** The verified eligibility facts for a scored job, and the status they were judged to. */
export interface StoredEligibility {
  facts: EligibilityFacts | null;
  status: EligibilityStatus | null;
}

/**
 * Map a job's eligibility to the Application columns it populates. No facts
 * (the report had no eligibility section) clears both columns, so a re-score
 * never leaves the previous score's facts behind.
 */
export function eligibilityColumns({
  facts,
  status,
}: StoredEligibility): Prisma.ApplicationUpdateManyMutationInput {
  return {
    eligibility: facts ? (facts as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    eligibilityStatus: status,
  };
}

/** What scoring a job gave: the score, what it was worked out from, and the text it was made from. */
export interface ScoredJob {
  /** "4.2", as `scoreJob` gives it. */
  score: string;
  insights: EvaluationInsights;
  eligibility: StoredEligibility;
  /** The description the model saw. The report is written from the same text later. */
  text: string;
}

/**
 * Save a job's score. Its report is written afterwards (`report-run.ts`), so the
 * report of an earlier score is taken off the row. False when the row is gone: the
 * user deleted the job while it was being scored.
 */
export async function saveScore(id: string, userId: string, scored: ScoredJob): Promise<boolean> {
  const { count } = await db.application.updateMany({
    where: { id, userId },
    data: {
      score: `${scored.score}/5`,
      ...insightColumns(scored.insights),
      ...eligibilityColumns(scored.eligibility),
      scoredText: scored.text,
      jdError: null,
      reportName: "",
      updatedAt: new Date(),
    },
  });
  return count > 0;
}

/**
 * Link a stored report to its job, and drop the text that was kept to write it. False when the job
 * was scored again since `evaluatedAt`, has a report by now, or is gone: this one isn't about it.
 */
export async function saveReport(
  id: string,
  userId: string,
  reportName: string,
  evaluatedAt: Date | null,
): Promise<boolean> {
  const { count } = await db.application.updateMany({
    where: { id, userId, reportName: "", evaluatedAt },
    data: { reportName, scoredText: null },
  });
  return count > 0;
}

/**
 * Judge every stored job's eligibility facts again for the user's current
 * profile, each where its job is, and rewrite `eligibilityStatus` where it
 * changed. No LLM call: the facts and their verified quotes are already stored.
 * Rows whose stored facts don't read back as valid facts are left alone.
 * Returns how many rows changed.
 */
export async function rejudgeEligibility(userId: string, ctx: EligibilityContext): Promise<number> {
  const rows = await db.application.findMany({
    where: { userId, eligibilityStatus: { not: null } },
    select: { id: true, eligibility: true, eligibilityStatus: true, location: true },
  });

  const idsByStatus = new Map<EligibilityStatus, string[]>();
  for (const row of rows) {
    const facts = readEligibilityFacts(row.eligibility);
    if (!facts) continue;
    const { status } = judgeEligibility(facts, ctx, row.location ?? null);
    if (status === row.eligibilityStatus) continue;
    idsByStatus.set(status, [...(idsByStatus.get(status) ?? []), row.id]);
  }

  let changed = 0;
  for (const [status, ids] of idsByStatus) {
    const { count } = await db.application.updateMany({
      where: { userId, id: { in: ids } },
      data: { eligibilityStatus: status },
    });
    changed += count;
  }
  return changed;
}

/**
 * Bring every stored eligibility status and score in line with a profile: neither
 * needs the model again. `cv` gives the years of work, and the languages when the
 * profile lists none; without one the scores are left as they are, since the years
 * they counted would be lost. Then each job's fit is worked out again (`refitJobs`): it
 * follows the same profile and CV.
 */
export async function rejudgeJobs(userId: string, profile: Profile, cv: CV | null): Promise<void> {
  await rejudgeEligibility(userId, eligibilityContext(profile, cv));
  if (!cv) return;
  await rescoreJobs(userId, personFrom(profile, cv, new Date()));
  // Which jobs fit best follows the profile and the CV too. The statuses and scores above are
  // stored by now: a failure here is logged (the user id and the reason only) and fails nothing.
  try {
    await refitJobs(userId);
  } catch (err) {
    console.error(
      `[fit] could not work out which jobs fit best for user ${userId}:`,
      err instanceof Error ? err.message : "unknown error",
    );
  }
}

/**
 * Re-judge every stored job at the end of an evaluate run. The run judged each
 * one against the profile it read when it started; a profile saved during the
 * run left the rows scored after it judged against the old one. The profile is
 * read again; `cv` is the one the run read. A
 * profile that can't be found skips the re-judge: judged as an unknown need,
 * every stored "blocked" would become "check". A failure is logged with the
 * user id and the reason only, never profile data, and never fails the run.
 */
export async function rejudgeAfterEvaluate(
  userId: string,
  cv: CV | null,
  readProfile: (userId: string) => Promise<Profile | null> = getProfile,
): Promise<void> {
  try {
    const profile = await readProfile(userId);
    if (!profile) {
      console.error(`[eligibility] no profile after the run, skipping re-judge for user ${userId}`);
      return;
    }
    await rejudgeJobs(userId, profile, cv);
  } catch (err) {
    console.error(
      `[eligibility] could not re-judge jobs after the run for user ${userId}:`,
      err instanceof Error ? err.message : "unknown error",
    );
  }
}
