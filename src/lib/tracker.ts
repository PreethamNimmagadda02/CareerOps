import type { ApplicationRow } from "../types.js";
import { AppStatus, Prisma } from "@prisma/client";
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
import { reportObjectUrl, uploadReport } from "./minio.js";
import { getProfile, type Profile } from "./profile-store.js";
import { personFrom, rescoreJobs } from "./rescore.js";

/** Fetch all applications belonging to one user. */
export async function getApplications(userId: string): Promise<ApplicationRow[]> {
  const apps = await db.application.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
  });

  return apps.map((app) => ({
    num: app.id,
    date: app.date,
    company: app.company,
    role: app.role,
    score: app.score,
    status: app.status,
    pdf: app.pdf,
    reportName: app.reportName,
    reportUrl: app.reportUrl,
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
 * row is scored (`updateTracker`) or the candidate pastes a description.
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
 * Insert a new application row into Postgres.
 * Replaces the old habit of appending a markdown row to `data/applications.md`.
 * The row's `id` (autoincrement) is returned as `num`.
 */
export async function addApplication(opts: {
  userId: string;
  company: string;
  role: string;
  score?: string;
  status?: AppStatus;
  pdf?: string;
  reportName?: string;
  reportUrl?: string;
  date?: string;
}): Promise<ApplicationRow> {
  const date = opts.date ?? today();
  const app = await db.application.create({
    data: {
      userId: opts.userId,
      date,
      company: opts.company,
      role: opts.role,
      score: opts.score ?? "N/A",
      status: opts.status ?? AppStatus.Evaluated,
      pdf: opts.pdf ?? "❌",
      reportName: opts.reportName ?? "",
      reportUrl: opts.reportUrl ?? null,
    },
  });

  return {
    num: app.id,
    date: app.date,
    company: app.company,
    role: app.role,
    score: app.score,
    status: app.status,
    pdf: app.pdf,
    reportName: app.reportName,
    reportUrl: app.reportUrl,
    url: app.url,
  };
}

/**
 * Update arbitrary fields on an existing application row in Postgres.
 * Pass only the fields you want to change.
 */
export async function patchApplication(
  id: string,
  userId: string,
  fields: Partial<{
    company: string;
    role: string;
    score: string;
    status: AppStatus;
    pdf: string;
    reportName: string;
    reportUrl: string;
  }>,
): Promise<boolean> {
  try {
    const { count } = await db.application.updateMany({
      where: { id, userId },
      data: { ...fields, updatedAt: new Date() },
    });
    return count > 0;
  } catch {
    return false;
  }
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
 * Exposed for the backfill script, which updates rows without touching the
 * report filename/score cells.
 */
export function insightColumns(
  insights: EvaluationInsights,
): Prisma.ApplicationUpdateManyMutationInput {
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

/**
 * Update an application's score, report filename, MinIO report URL, and —
 * when provided — the parsed evaluation insights (recommendation, dimension
 * scores, archetype, comp…), so the dashboard never has to re-read report
 * markdown to display them. `eligibility`, when given, replaces the stored
 * eligibility facts and status; leave it out to keep what is there.
 *
 * `report` stores the exact MinIO object name (e.g. "005-acme-2026-06-16.md")
 * and `reportUrl` stores its resolvable MinIO URL.
 */
export async function updateTracker(
  id: string,
  userId: string,
  score: string,
  reportNum: number,
  company: string,
  date: string,
  insights?: EvaluationInsights,
  eligibility?: StoredEligibility,
): Promise<boolean> {
  const filename = reportFilename(reportNum, company, date);
  const reportUrl = reportObjectUrl(userId, filename);

  try {
    const { count } = await db.application.updateMany({
      where: { id, userId },
      data: {
        score: score === "N/A" ? "N/A" : `${score}/5`,
        reportName: filename,
        reportUrl,
        ...(insights ? insightColumns(insights) : {}),
        ...(eligibility !== undefined ? eligibilityColumns(eligibility) : {}),
        jdError: null,
        updatedAt: new Date(),
      },
    });
    return count > 0;
  } catch (err) {
    console.error(
      `[tracker] could not update application ${id}:`,
      err instanceof Error ? err.message : "unknown error",
    );
    return false;
  }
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
 * they counted would be lost.
 */
export async function rejudgeJobs(userId: string, profile: Profile, cv: CV | null): Promise<void> {
  await rejudgeEligibility(userId, eligibilityContext(profile, cv));
  if (cv) await rescoreJobs(userId, personFrom(profile, cv, new Date()));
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
