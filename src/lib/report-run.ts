/**
 * Writing the reports of jobs that are already scored: the best ones after a run, and any one when
 * its report is opened. The AI writes sections A to F to go with the score the job has. The facts
 * and the score in the report are the ones on the job's row, never the AI's.
 */
import { AppStatus } from "@prisma/client";

import { askMany, type Ask } from "./ask-many.js";
import { loadCandidateContext } from "./candidate-loader.js";
import { mapLimit } from "./concurrency.js";
import { getCV } from "./cv-store.js";
import { db } from "./db.js";
import {
  describeEligibilityFacts,
  readEligibilityFacts,
  reportWithCheckedEligibility,
} from "./eligibility.js";
import type { Recommendation, ScoreDimension } from "./evaluation.js";
import { resolveEvaluateProvider } from "./evaluate-run.js";
import { callLLM } from "./llm.js";
import { log } from "./logger.js";
import { getProfile } from "./profile-store.js";
import { buildReportPrompt } from "./prompt.js";
import { reportText } from "./report-text.js";
import { personFrom, storedInputs } from "./rescore.js";
import { reportWithScore, type JobScore } from "./scoring.js";
import { nextReportNumber, saveReport, writeReport } from "./tracker.js";
import { profileCountry, profileCurrency } from "./user-locale.js";

export type ReportOutcome =
  | "written"
  /** The job has a report. */
  | "already"
  /** The job has no score yet, or is gone. */
  | "not_scored"
  /** Nothing to write it from is stored. */
  | "no_text"
  /** The job was scored again, deleted, or given a report while this one was written. */
  | "changed"
  | "failed";

/** The verdicts worth a report before anyone asks for one. */
const WORTH_APPLYING: Recommendation[] = ["APPLY_NOW", "APPLY_WITH_TWEAKS"];

/** Reports written at once after a run. The scores that others wait for need the AI service more. */
const REPORTS_AT_ONCE = 12;

/** A report takes about half a minute. One this late is lost, and asked for again. */
const REPORT_WITHIN_MS = 90_000;
/** How long to go on without one report: long enough for a second try after a lost one. */
const REPORTS_GIVE_UP_MS = 200_000;

/** Who the reports are for, and the AI that writes them. */
interface Author {
  candidate: {
    cv: string;
    profileYml: string;
    candidateCountry: string | null;
    candidateCurrency: string | null;
    candidateYears: number | null;
  };
  ask: Ask;
  providerLabel: string;
}

async function authorFor(userId: string, atOnce: number): Promise<Author> {
  const [profile, cv, context] = await Promise.all([
    getProfile(userId),
    getCV(userId),
    loadCandidateContext(userId),
  ]);
  const { provider, model, apiKey, providerLabel } = resolveEvaluateProvider();
  return {
    candidate: {
      cv: context.cv,
      profileYml: context.profileYml,
      candidateCountry: profileCountry(profile),
      candidateCurrency: profileCurrency(profile),
      candidateYears: personFrom(profile, cv, new Date()).years,
    },
    ask: askMany({
      send: (prompt) =>
        callLLM({
          prompt,
          apiKey,
          baseURL: provider.baseURL,
          model,
          onceWithinMs: REPORT_WITHIN_MS,
        }),
      atOnce,
      giveUpMs: REPORTS_GIVE_UP_MS,
    }),
    providerLabel,
  };
}

/** The sections that are written from the job's row, should the AI add one by itself. */
const FROM_THE_ROW =
  /^#{1,3}[^\S\n]*(?:\*\*)?[^\S\n]*(?:ELIGIBILITY|SCORE[^\S\n]+BREAKDOWN|RECOMMENDATION)\b/im;

/** Sections A to F of an answer. */
const written = (answer: string): string =>
  answer.slice(0, FROM_THE_ROW.exec(answer)?.index).trimEnd();

/** Whether an answer holds a report: it starts with the role and gets as far as the CV match. */
const isReport = (answer: string): boolean =>
  ["A", "B"].every((letter) =>
    new RegExp(`^#{1,3}\\s*(?:\\*\\*)?\\s*${letter}\\)`, "m").test(written(answer)),
  );

const SCORED_JOB = {
  id: true,
  company: true,
  role: true,
  url: true,
  location: true,
  jdText: true,
  scoredText: true,
  score: true,
  recommendation: true,
  insights: true,
  eligibility: true,
  evaluatedAt: true,
  reportName: true,
} as const;

/** The score a job's row holds, in the shape the report's score section is written from. */
function storedScore(row: {
  score: string;
  recommendation: string | null;
  insights: unknown;
}): JobScore | null {
  const score = /^(\d+(?:\.\d+)?)\/5$/.exec(row.score.trim())?.[1];
  if (!score) return null;
  const { dimensions, limit, recommendationNote } = (row.insights ?? {}) as {
    dimensions?: ScoreDimension[];
    limit?: string | null;
    recommendationNote?: string | null;
  };
  return {
    score,
    scoreNumeric: Number(score),
    recommendation: row.recommendation as Recommendation | null,
    recommendationNote: recommendationNote ?? null,
    dimensions: dimensions ?? [],
    limit: limit ?? null,
  };
}

async function writeOne(
  userId: string,
  id: string,
  author: () => Promise<Author>,
): Promise<ReportOutcome> {
  const job = await db.application.findFirst({ where: { id, userId }, select: SCORED_JOB });
  if (!job) return "not_scored";
  if (job.reportName !== "") return "already";
  const facts = readEligibilityFacts(job.eligibility);
  const result = storedScore(job);
  const inputs = storedInputs(job.insights, facts);
  if (!result || !inputs) return "not_scored";
  const jdText = await reportText(job);
  if (jdText === null) return "no_text";

  const { candidate, ask, providerLabel } = await author();
  const prompt = buildReportPrompt(
    { ...candidate, jdText, company: job.company, role: job.role, jobLocation: job.location },
    { inputs, result, facts: describeEligibilityFacts(facts) },
  );
  const answer = written(await ask(prompt, isReport));
  const evaluation = reportWithScore(
    reportWithCheckedEligibility(`${answer}\n\n## ELIGIBILITY\n`, facts),
    inputs,
    result,
  );
  const reportName = await writeReport({
    userId,
    num: await nextReportNumber(userId),
    company: job.company,
    role: job.role,
    url: job.url ?? "",
    evaluation,
    providerLabel,
  });
  return (await saveReport(id, userId, reportName, job.evaluatedAt)) ? "written" : "changed";
}

/** Never rejects: a report that couldn't be written is logged and comes back as "failed". */
async function writeLogged(
  userId: string,
  id: string,
  author: () => Promise<Author>,
): Promise<ReportOutcome> {
  const tag = `[#${id}]`;
  const started = Date.now();
  try {
    const outcome = await writeOne(userId, id, author);
    if (outcome === "written") {
      log.info(`${tag} report written in ${Math.round((Date.now() - started) / 1000)} s`);
    } else {
      log.warn(`${tag} report not saved: ${outcome}`);
    }
    return outcome;
  } catch (err) {
    log.error(`${tag} ❌ report failed: ${err instanceof Error ? err.message : "unknown error"}`);
    return "failed";
  }
}

/** Write the report of one of the user's scored jobs. */
export function writeReportFor(userId: string, id: string): Promise<ReportOutcome> {
  return writeLogged(userId, id, () => authorFor(userId, 1));
}

/**
 * Write the reports of the user's `limit` best jobs that have none yet: the ones worth applying to
 * that they haven't applied to or closed out.
 */
export async function writeBestReports(
  userId: string,
  { limit, atOnce = REPORTS_AT_ONCE }: { limit: number; atOnce?: number },
): Promise<{ written: number; failed: number }> {
  const jobs = await db.application.findMany({
    where: {
      userId,
      status: AppStatus.Evaluated,
      reportName: "",
      recommendation: { in: WORTH_APPLYING },
      scoreNumeric: { not: null },
    },
    orderBy: { scoreNumeric: "desc" },
    take: limit,
    select: { id: true },
  });
  if (jobs.length === 0) return { written: 0, failed: 0 };

  log.info(`📝 Writing ${jobs.length} report(s) for the best jobs`);
  const author = await authorFor(userId, atOnce);
  const outcomes: ReportOutcome[] = [];
  await mapLimit(jobs, atOnce, async ({ id }) => {
    outcomes.push(await writeLogged(userId, id, async () => author));
  });
  const count = (outcome: ReportOutcome) => outcomes.filter((o) => o === outcome).length;
  return { written: count("written"), failed: count("failed") };
}
