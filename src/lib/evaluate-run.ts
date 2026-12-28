/**
 * Score ONE user's pending applications, the best fits first
 * (`src/lib/job-fit.ts`): for each row without a complete evaluation, read
 * its job description (pasted, cached or fetched), run the
 * A–F evaluation through an OpenAI-compatible provider, upload the report to
 * MinIO and write the score, verdict and eligibility back to Postgres. This is
 * the body of the `evaluate` CLI, as a function so the background refresh can
 * run it too.
 *
 * It never exits the process: a profile that isn't ready, a `--job` row that
 * isn't pending, or nothing left to score comes back as a status, and the
 * caller decides what that means. A run where every attempt failed still
 * throws, as the CLI always has.
 */
import type { AppStatus } from "@prisma/client";
import { chromium } from "playwright";

import { loadCandidateContext } from "./candidate-loader.js";
import { createSemaphore } from "./concurrency.js";
import { checkJdReadable, MAX_JD_CHARS } from "./jd.js";
import { readJobDescription } from "./job-description.js";
import { callLLM, resolveProvider } from "./llm.js";
import { log } from "./logger.js";
import { buildPrompt } from "./prompt.js";
import {
  describeEligibilityFacts,
  eligibilityContext,
  judgeEligibility,
  parseEligibility,
  reportWithCheckedEligibility,
} from "./eligibility.js";
import { parseEvaluation } from "./evaluation.js";
import { placeInfo } from "./geo/places.js";
import { sharedTexts } from "./job-copies.js";
import { bestFitFirst, candidateFrom, yearsAsked } from "./job-fit.js";
import { getPostingJDs, getPostingSources, setPostingJD } from "./postings.js";
import { removeMisfits, RULED_OUT_WHY } from "./preference-fit.js";
import { personFrom, standingOn } from "./rescore.js";
import { readScoreInputs, reportWithScore, scoredInsights, scoreJob } from "./scoring.js";
import { comparablePay } from "./stated-pay.js";
import {
  nextReportNumber,
  getApplications,
  markJdUnreadable,
  rejudgeAfterEvaluate,
  updateTracker,
  writeReport,
} from "./tracker.js";
import { getProfile } from "./profile-store.js";
import { getCV } from "./cv-store.js";
import { validateCandidateReadiness } from "./profile-validation.js";
import { today } from "./text.js";
import { profileCountry, profileCurrency } from "./user-locale.js";
import type { ProviderConfig } from "../types.js";

export interface EvaluateOptions {
  limit: number;
  onlyRow?: string | null; // --job
  dryRun?: boolean; // --dry-run
  recheck?: boolean; // --recheck
  concurrency?: number; // --concurrency; default 8
  provider?: string; // --provider; default process.env.CAREER_OPS_PROVIDER || "nvidia"
  // --model. Omitted => CAREER_OPS_MODEL, else the provider's default. null => the provider's default.
  model?: string | null;
  newestFirst?: boolean; // of rows that fit the same, take the newest first; default false
  skipUnreadable?: boolean; // skip rows with jdError and no pasted jdText; default false
  skipClosedOut?: boolean; // skip Discarded, Rejected and SKIP rows (CLOSED_OUT); default false
}

/** Statuses the user has closed a job out with: such a row can never become a new match. */
const CLOSED_OUT: ReadonlySet<AppStatus> = new Set<AppStatus>(["Discarded", "Rejected", "SKIP"]);

export type EvaluateResult =
  | { status: "not_ready"; missing: string[] }
  | { status: "row_not_found"; row: string }
  | { status: "nothing_to_do" }
  | { status: "done"; evaluated: number; skipped: number; unreadable: number; errors: number };

/** The provider, model and key a run uses, and what to say when there is no key. */
export interface EvaluateProvider {
  /** The provider's name as chosen: "nvidia", "zen" or a custom one. */
  name: string;
  provider: ProviderConfig;
  model: string;
  /** The provider's own key, else OPENCODE_API_KEY, else the placeholder "dummy". */
  apiKey: string;
  /** "<name> / <model>": shown in the log and stored with each report. */
  providerLabel: string;
  /** The lines to print when no key was found (the call then uses "dummy"); null when there is one. */
  missingKeyWarning: string[] | null;
}

/**
 * Resolve the provider, model and API key the way `evaluate` always has.
 * `provider` defaults to CAREER_OPS_PROVIDER, else "nvidia". `model` defaults
 * to CAREER_OPS_MODEL when it is left out; null (or an empty name) means none
 * was chosen, so the provider's default model is used. It logs nothing.
 */
export function resolveEvaluateProvider(
  opts: { provider?: string; model?: string | null } = {},
): EvaluateProvider {
  const name = opts.provider ?? (process.env.CAREER_OPS_PROVIDER || "nvidia");
  const modelArg = opts.model === undefined ? (process.env.CAREER_OPS_MODEL ?? null) : opts.model;

  const provider = resolveProvider(name);
  const model = modelArg || provider.defaultModel;
  const apiKey = process.env[provider.authEnvVar] || process.env.OPENCODE_API_KEY || "dummy";
  const providerLabel = `${name} / ${model}`;

  const missingKeyWarning =
    !apiKey || apiKey === "dummy"
      ? [
          `⚠️  No API key found. Set ${provider.authEnvVar} in .env or env.`,
          `   Get your key at: https://opencode.ai/auth  then run /connect in opencode\n`,
        ]
      : null;

  return { name, provider, model, apiKey, providerLabel, missingKeyWarning };
}

export async function evaluatePending(
  userId: string,
  opts: EvaluateOptions,
): Promise<EvaluateResult> {
  const { limit, onlyRow = null, dryRun = false, recheck = false, concurrency = 8 } = opts;
  const { provider, model, apiKey, providerLabel } = resolveEvaluateProvider({
    provider: opts.provider,
    model: opts.model,
  });

  // Block evaluation when the candidate's profile/CV is missing required
  // details — an evaluation against a job description is meaningless without
  // the core candidate data filled in.
  const [profileRec, cvRec] = await Promise.all([getProfile(userId), getCV(userId)]);
  const readiness = validateCandidateReadiness(profileRec, cvRec);
  if (!readiness.ok) {
    log.error("❌ Cannot evaluate — your profile is missing required details:");
    for (const m of readiness.missing) log.error(`   • ${m}`);
    log.error("\n   Complete your profile in the dashboard, then re-run evaluate.");
    return { status: "not_ready", missing: readiness.missing };
  }
  const eligibilityCtx = eligibilityContext(profileRec, cvRec);
  const candidateCountry = profileCountry(profileRec);
  const candidateCurrency = profileCurrency(profileRec);
  const person = personFrom(profileRec, cvRec, new Date());

  const { cv, profileYml } = await loadCandidateContext(userId);

  // Only scanned jobs that fit the job preferences are scored. The preferences may have changed
  // since the last scan, so the ones that no longer fit are deleted first. A dry run deletes
  // nothing.
  if (!dryRun) {
    const fit = await removeMisfits(userId, profileRec);
    if (fit.status === "ok" && fit.removed > 0) {
      log.info(`🧹 Removed ${fit.removed} job(s) that no longer fit your job preferences.`);
    }
  }
  const allJobs = await getApplications(userId);

  // Subsequent evaluations are idempotent: skip an application only when it
  // already has BOTH a report (Postgres `reportName`) AND a score — i.e. a
  // complete evaluation. Anything missing either is (re)queued.
  const isComplete = (j: (typeof allJobs)[number]): boolean => {
    const hasReport = j.reportName.trim() !== "";
    // A real score is a number like "4.2/5". Anything else ("N/A", "N/A/5",
    // "", etc.) means the evaluation never produced a parseable result.
    const hasScore = /^\d+(\.\d+)?\/5$/.test(j.score.trim());
    return hasReport && hasScore;
  };
  let targets = recheck ? allJobs : allJobs.filter((j) => !isComplete(j));
  const alreadyComplete = allJobs.length - targets.length;
  if (recheck) {
    log.info(`🔁 Re-checking all ${allJobs.length} application(s), including scored ones.`);
  } else if (alreadyComplete > 0) {
    log.info(
      `⏭️  Skipping ${alreadyComplete} application(s) that already have a report and score.`,
    );
  }

  // What each row's description says: pasted by the candidate, or cached on its
  // posting by the shared scan or a scan's link check. A cached sign-in wall
  // (cached before that was checked) counts as missing.
  const cached = await getPostingJDs(
    targets.flatMap((job) => (job.url && !job.jdText ? [job.url] : [])),
  );
  const descriptions = new Map<string, string>();
  for (const job of targets) {
    // Pasted text is usually there because the link needs a login.
    const text = job.jdText ? job.jdText.slice(0, MAX_JD_CHARS) : cached.get(job.url ?? "");
    if (text && (job.jdText || checkJdReadable(text).ok)) descriptions.set(job.num, text);
  }

  // A careers page read as the description of several jobs describes none of them.
  const companyPages = (): Set<string> =>
    sharedTexts(
      targets.flatMap((job) => {
        const text = descriptions.get(job.num);
        if (text === undefined || job.jdText) return [];
        return [{ company: job.company, title: job.role, location: job.location, text }];
      }),
    );
  // One cached that way is read again: the job's board may give the real text.
  const cachedPages = companyPages();
  for (const { num, jdText } of targets) {
    if (!jdText && cachedPages.has(descriptions.get(num) ?? "")) descriptions.delete(num);
  }

  // A page that couldn't be read last time is most likely still a sign-in
  // wall: background runs leave it until the candidate pastes the description,
  // or the shared scan reads it another way (from the posting's board).
  if (opts.skipUnreadable) {
    const readable = targets.filter((j) => !j.jdError || descriptions.has(j.num));
    const dropped = targets.length - readable.length;
    targets = readable;
    if (dropped > 0) {
      log.info(
        `⏭️  Skipping ${dropped} job(s) whose page couldn't be read — paste the description to score them.`,
      );
    }
  }
  // Background runs score to find new matches, and a job the user has closed out
  // can't become one. Filtered before the limit, so these rows don't use it up.
  if (opts.skipClosedOut) {
    const open = targets.filter((j) => !CLOSED_OUT.has(j.status));
    const dropped = targets.length - open.length;
    targets = open;
    if (dropped > 0) {
      log.info(
        `⏭️  Skipping ${dropped} job(s) marked Discarded, Rejected or SKIP — they can't become new matches.`,
      );
    }
  }
  // A copy: with --recheck, `targets` is getApplications' own array.
  if (opts.newestFirst) targets = [...targets].reverse();

  if (onlyRow !== null) {
    targets = targets.filter((j) => j.num === onlyRow);
    if (!targets.length) {
      log.error(`❌ Row #${onlyRow} not found or already has a score/report.`);
      return { status: "row_not_found", row: onlyRow };
    }
  }

  // The best fits first, so a limited run spends its calls on them, and a long
  // one shows them early. Sorted before the limit, and again below once the
  // missing descriptions of the chosen rows are read.
  const candidate = cvRec ? candidateFrom(cvRec, new Date()) : null;
  const sortByFit = (jobs: typeof targets): typeof targets => {
    if (!candidate || jobs.length < 2) return jobs;
    return bestFitFirst(jobs, candidate, (job) => {
      const text = descriptions.get(job.num);
      return text !== undefined && checkJdReadable(text).ok ? `${job.role}\n${text}` : null;
    });
  };
  targets = sortByFit(targets).slice(0, limit);

  if (!targets.length) {
    log.info("✅ No pending N/A jobs to evaluate. All done!");
    return { status: "nothing_to_do" };
  }

  const sem = createSemaphore(concurrency);

  const missing = targets.filter((job) => job.url && !descriptions.has(job.num));
  if (missing.length > 0) {
    if (targets.length > 1) {
      log.info(`📄 Reading ${missing.length} missing job description(s) first:`);
    }
    // Where each posting was found: a board that gives the text is asked before the page is opened.
    const sources = await getPostingSources(missing.map((job) => job.url as string));
    const browser = await chromium.launch({ headless: true });
    let read = 0;
    try {
      await Promise.all(
        missing.map((job) =>
          sem(async () => {
            const tag = `[#${job.num}]`;
            const url = job.url as string;
            log.info(`${tag} 📄 Fetching JD...`);
            const text = await readJobDescription(browser, { url, source: sources.get(url) });
            const readable = checkJdReadable(text).ok;
            log.info(`${tag} 📄 ${readable ? "✓" : "⚠️  unreadable"} (${text.length} chars)`);
            // Kept either way: what couldn't be read is reported when its turn comes.
            descriptions.set(job.num, text);
            if (readable) await setPostingJD(url, text).catch(() => {});
            read += 1;
            if (targets.length > 1) {
              log.info(`📊 Progress: ${read}/${missing.length} descriptions read`);
            }
          }),
        ),
      );
    } finally {
      await browser.close();
    }
    targets = sortByFit(targets);
  }
  // A limited run may read only one of the jobs that share a page, so the cached ones count too.
  const notDescriptions = new Set([...cachedPages, ...companyPages()]);

  log.info(
    targets.length > 1
      ? `📋 ${targets.length} job(s) queued, the best fits for your skills and experience first:\n`
      : `📋 ${targets.length} job(s) queued:\n`,
  );
  for (const j of targets) log.info(`   #${j.num}  ${j.company} — ${j.role}`);
  log.info("");

  const date = today();
  const results = { evaluated: 0, skipped: 0, unreadable: 0, errors: 0 };
  let completed = 0;
  let stored = 0;

  await Promise.all(
    targets.map((job) =>
      sem(async () => {
        try {
          const tag = `[#${job.num}]`;
          log.rule();
          log.info(`${tag} ${job.company} — ${job.role}`);

          const url = job.url;

          if (!url) {
            log.warn(`${tag} ⚠️  No URL in scan results — skipping. Re-run scan or use --job N.`);
            results.skipped += 1;
            return;
          }
          log.info(`${tag} 🔗 ${url}`);

          const jdText = descriptions.get(job.num) ?? "";
          if (job.jdText) {
            log.info(`${tag} 📄 using the pasted job description (${jdText.length} chars)`);
          } else if (cached.get(url) === jdText) {
            log.info(`${tag} 📄 using cached JD (${jdText.length} chars)`);
          }

          // Never score text nobody could read as a job description (a fetch
          // error, a sign-in wall, a bot check): the score would look real.
          // Leave the row unscored and say why, so the candidate can paste it.
          const readability = job.jdText
            ? ({ ok: true } as const)
            : notDescriptions.has(jdText)
              ? ({ ok: false, reason: "the page is about the company, not this job" } as const)
              : checkJdReadable(jdText);
          if (!readability.ok) {
            log.warn(
              `${tag} ⚠️  Couldn't read the job description (${readability.reason}) — not scoring it. Paste the description in the dashboard to score it.`,
            );
            if (!dryRun)
              await markJdUnreadable(job.num, userId, readability.reason).catch(() => {});
            results.unreadable += 1;
            return;
          }

          if (dryRun) {
            log.info(`${tag} 🧪 Dry-run: skipping AI call.`);
            results.skipped += 1;
            return;
          }

          log.info(`${tag} 🤖 Evaluating via ${providerLabel}...`);
          let evaluation = "";
          try {
            const prompt = buildPrompt({
              cv,
              profileYml,
              jdText,
              company: job.company,
              role: job.role,
              jobLocation: job.location,
              candidateCountry,
              candidateCurrency,
              candidateYears: person.years,
            });
            evaluation = await callLLM({ prompt, apiKey, baseURL: provider.baseURL, model });
            log.info(`${tag} 🤖 ✓`);
          } catch (err) {
            log.info(`${tag} ❌ ${(err as Error).message}`);
            results.errors += 1;
            return;
          }

          // `jdText` is exactly the posting the model saw (pasted text capped
          // above, cached and fetched text capped by fetchJD), so a quote that
          // isn't in it was not in the posting. The prompt's "Location as
          // listed" line isn't posting text: it is judged from `job.location`.
          const facts = parseEligibility(evaluation, jdText);
          const judgement = facts
            ? judgeEligibility(facts, eligibilityCtx, job.location ?? null)
            : null;

          // The model rated the job; the score is worked out from its ratings and what can be
          // counted (scoring.ts).
          const location = job.location ?? null;
          const { countries } = placeInfo(location ?? "");
          const inputs = readScoreInputs(evaluation, {
            yearsAsked: facts?.minYears.value ?? yearsAsked(jdText),
            posted: comparablePay(jdText, person.pay, countries.length === 1 ? countries[0] : null),
          });
          const result = scoreJob(
            inputs,
            standingOn({ location, otherPlaces: job.otherPlaces, facts }, person),
          );
          const insights = scoredInsights(
            parseEvaluation(evaluation),
            inputs,
            result,
            candidateCountry,
          );
          const score = result.score;
          log.info(`${tag} 📊 Score: ${score ? score + "/5" : "could not parse — check report"}`);
          if (result.recommendation) {
            log.info(`${tag} 🎯 Verdict: ${result.recommendation.replace(/_/g, " ")}`);
          }
          // The posting's facts, never the verdict: that would show the user's sponsorship need.
          log.info(`${tag} 🛂 Eligibility: ${describeEligibilityFacts(facts)}`);

          // Report-number allocation is now atomic per-user (a single
          // `UPDATE … RETURNING` inside nextReportNumber), so concurrent tasks
          // can each grab a distinct number without the old in-process
          // `trackerLock` serialization. writeReport / updateTracker below
          // target distinct rows/objects, so they're safe to run in parallel.
          //
          // Guarded like the LLM call above: a DB or MinIO hiccup on ONE job
          // must not reject the shared `Promise.all` and take down every
          // other job still mid-flight — it should just count as an error and
          // let the batch keep going.
          try {
            const reportNum = await nextReportNumber(userId);
            const filename = await writeReport({
              userId,
              num: reportNum,
              company: job.company,
              role: job.role,
              url: url as string,
              // The stored report keeps only the quotes that were checked, and the score that counts.
              evaluation: reportWithScore(
                reportWithCheckedEligibility(evaluation, facts),
                inputs,
                result,
              ),
              providerLabel,
            });
            log.info(`${tag} ☁️  Uploaded → ${filename}`);

            const updated = await updateTracker(
              job.num,
              userId,
              score || "N/A",
              reportNum,
              job.company,
              date,
              insights,
              { facts, status: judgement?.status ?? null },
            );
            if (updated) {
              log.info(
                `${tag} ✅ Tracker → #${job.num} score=${score}/5  report=[${String(reportNum).padStart(3, "0")}]`,
              );
              stored += 1;
            }

            results.evaluated += 1;
          } catch (err) {
            log.info(`${tag} ❌ Failed to save report/tracker: ${(err as Error).message}`);
            results.errors += 1;
          }
        } finally {
          completed += 1;
          log.info(`📊 Progress: ${completed}/${targets.length} roles evaluated`);
        }
      }),
    ),
  );

  log.rule("═");
  log.info(
    `📊 ${results.evaluated} evaluated  ${results.skipped} skipped  ${results.unreadable} unreadable  ${results.errors} errors`,
  );
  if (results.evaluated > 0) {
    log.info(`☁️  Reports  → MinIO / ${process.env.MINIO_BUCKET ?? "careerops"}/`);
    log.info(`📋 Tracker  → Postgres (Application table)`);
  }

  // Each job was judged against the profile read at the start. If the profile
  // was saved meanwhile, bring every stored status and score in line with it now.
  if (stored > 0) await rejudgeAfterEvaluate(userId, cvRec);

  // Scoring read each description, and some say what the board's label didn't: the remote work
  // is limited to countries the candidate can't work in, no visa is sponsored, or the pay is below
  // what they want. Those jobs leave the list now, not at the next scan. The scores are saved by
  // this point, so a failure here doesn't fail the run.
  if (stored > 0) {
    try {
      const fit = await removeMisfits(userId);
      if (fit.status === "ok" && fit.ruledOut > 0) {
        log.info(
          `🧹 Removed ${fit.ruledOut} job(s) whose description rules you out: ${RULED_OUT_WHY}.`,
        );
      }
    } catch (err) {
      log.warn(
        `⚠️  Could not remove the jobs that don't fit: ${err instanceof Error ? err.message : "unknown error"}`,
      );
    }
  }

  // Every attempt failed (e.g. the model was retired and each call got a
  // 410): fail the run, so the job shows as failed instead of "checked".
  if (results.evaluated === 0 && results.errors > 0) {
    throw new Error(`No jobs could be checked — all ${results.errors} attempt(s) failed.`);
  }

  return { status: "done", ...results };
}
