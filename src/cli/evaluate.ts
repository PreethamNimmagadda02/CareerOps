#!/usr/bin/env node
/**
 * career-ops evaluate — automatically evaluate shortlisted N/A jobs.
 *
 * Reads pending rows from Postgres, fetches each JD via Playwright,
 * runs a structured A–F evaluation through an OpenAI-compatible provider,
 * uploads the report to MinIO, and updates the Postgres row with a real score.
 *
 * Usage:
 *   career-ops-evaluate [--limit N] [--job N] [--dry-run] [--recheck]
 *                       [--provider zen|nvidia|<custom>] [--model NAME]
 *                       [--concurrency N]
 *
 *   --recheck  also re-evaluate jobs that already have a score and report
 *              (e.g. after the prompt or model changes). Overwrites their
 *              score, verdict and report link; never changes their status.
 *              --recheck also refreshes eligibility.
 */
import "dotenv/config";
import { chromium, type Browser } from "playwright";

import { Args } from "../lib/args.js";
import { loadCandidateContext } from "../lib/candidate-loader.js";
import { createSemaphore } from "../lib/concurrency.js";
import { loadEnv } from "../lib/env.js";
import { checkJdReadable, fetchJD, MAX_JD_CHARS } from "../lib/jd.js";
import { callLLM, resolveProvider } from "../lib/llm.js";
import { closeDb } from "../lib/db.js";
import { log } from "../lib/logger.js";
import { buildPrompt } from "../lib/prompt.js";
import {
  describeEligibilityFacts,
  eligibilityContext,
  judgeEligibility,
  parseEligibility,
  reportWithCheckedEligibility,
} from "../lib/eligibility.js";
import { parseEvaluation } from "../lib/evaluation.js";
import { getPostingJD, setPostingJD } from "../lib/postings.js";
import {
  nextReportNumber,
  getApplications,
  markJdUnreadable,
  rejudgeAfterEvaluate,
  updateTracker,
  writeReport,
} from "../lib/tracker.js";
import { getProfile } from "../lib/profile-store.js";
import { getCV } from "../lib/cv-store.js";
import { validateCandidateReadiness } from "../lib/profile-validation.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { today } from "../lib/text.js";

async function main(): Promise<void> {
  const args = new Args();
  const dryRun = args.has("--dry-run");
  const limit = args.number("--limit", 5);
  const onlyRow = args.get("--job") ?? null;
  const providerArg = args.string("--provider", process.env.CAREER_OPS_PROVIDER || "nvidia");
  const modelArg = args.get("--model") ?? process.env.CAREER_OPS_MODEL ?? null;
  const concurrency = args.number("--concurrency", 8);
  const recheck = args.has("--recheck");

  loadEnv();

  const provider = resolveProvider(providerArg);
  const model = modelArg || provider.defaultModel;
  const apiKey = process.env[provider.authEnvVar] || process.env.OPENCODE_API_KEY || "dummy";
  const providerLabel = `${providerArg} / ${model}`;

  if ((!apiKey || apiKey === "dummy") && !dryRun) {
    log.warn(`⚠️  No API key found. Set ${provider.authEnvVar} in .env or env.`);
    log.warn(`   Get your key at: https://opencode.ai/auth  then run /connect in opencode\n`);
  }

  log.info(`🤖 evaluate-agent`);
  log.info(`   provider    : ${providerArg}  (${provider.baseURL})`);
  log.info(`   model       : ${model}`);
  log.info(`   limit       : ${limit}  dry-run=${dryRun}  recheck=${recheck}`);
  log.info(`   concurrency : ${concurrency}\n`);

  const userId = await resolveOwnerUserId();

  // Block evaluation when the candidate's profile/CV is missing required
  // details — an evaluation against a job description is meaningless without
  // the core candidate data filled in.
  const [profileRec, cvRec] = await Promise.all([getProfile(userId), getCV(userId)]);
  const readiness = validateCandidateReadiness(profileRec, cvRec);
  if (!readiness.ok) {
    log.error("❌ Cannot evaluate — your profile is missing required details:");
    for (const m of readiness.missing) log.error(`   • ${m}`);
    log.error("\n   Complete your profile in the dashboard, then re-run evaluate.");
    process.exit(1);
  }
  const eligibilityCtx = eligibilityContext(profileRec);

  const { cv, profileYml } = await loadCandidateContext(userId);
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

  if (onlyRow !== null) {
    targets = targets.filter((j) => j.num === onlyRow);
    if (!targets.length) {
      log.error(`❌ Row #${onlyRow} not found or already has a score/report.`);
      process.exit(1);
    }
  }

  targets = targets.slice(0, limit);

  if (!targets.length) {
    log.info("✅ No pending N/A jobs to evaluate. All done!");
    process.exit(0);
  }

  log.info(`📋 ${targets.length} job(s) queued:\n`);
  for (const j of targets) log.info(`   #${j.num}  ${j.company} — ${j.role}`);
  log.info("");

  // Check the global scan's JD cache (Posting.jd) before deciding whether a
  // browser is even needed — most postings should already be cached by the
  // time a user evaluates them, since the shared scan prefetches JDs. A cached
  // sign-in wall (cached before that was checked) counts as a miss.
  const cachedJD = new Map<string, string | null>();
  await Promise.all(
    targets.map(async (job) => {
      if (!job.url || job.jdText) return;
      const cached = await getPostingJD(job.url);
      cachedJD.set(job.url, cached && checkJdReadable(cached).ok ? cached : null);
    }),
  );
  const needsBrowser = targets.some((job) => !job.jdText && job.url && !cachedJD.get(job.url));
  const browser = needsBrowser ? await chromium.launch({ headless: true }) : null;
  const date = today();
  const results = { evaluated: 0, skipped: 0, unreadable: 0, errors: 0 };
  let completed = 0;
  let eligibilityStored = 0;

  const sem = createSemaphore(concurrency);

  try {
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

            const cached = cachedJD.get(url);
            let jdText: string;
            if (job.jdText) {
              // The candidate pasted it, usually because the link needs a login.
              jdText = job.jdText.slice(0, MAX_JD_CHARS);
              log.info(`${tag} 📄 using the pasted job description (${jdText.length} chars)`);
            } else if (cached) {
              jdText = cached;
              log.info(`${tag} 📄 using cached JD (${jdText.length} chars)`);
            } else {
              log.info(`${tag} 📄 Fetching JD...`);
              // `needsBrowser` guarantees a live browser exists whenever some
              // target has a cache miss (this branch only runs on a miss).
              jdText = await fetchJD(browser as Browser, url);
              const readable = checkJdReadable(jdText).ok;
              log.info(`${tag} 📄 ${readable ? "✓" : "⚠️  unreadable"} (${jdText.length} chars)`);
              if (readable) {
                await setPostingJD(url, jdText).catch(() => {});
              }
            }

            // Never score text nobody could read as a job description (a fetch
            // error, a sign-in wall, a bot check): the score would look real.
            // Leave the row unscored and say why, so the candidate can paste it.
            const readability = job.jdText ? ({ ok: true } as const) : checkJdReadable(jdText);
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
              });
              evaluation = await callLLM({ prompt, apiKey, baseURL: provider.baseURL, model });
              log.info(`${tag} 🤖 ✓`);
            } catch (err) {
              log.info(`${tag} ❌ ${(err as Error).message}`);
              results.errors += 1;
              return;
            }

            const insights = parseEvaluation(evaluation);
            const score = insights.score;
            log.info(`${tag} 📊 Score: ${score ? score + "/5" : "could not parse — check report"}`);
            if (insights.recommendation) {
              log.info(`${tag} 🎯 Verdict: ${insights.recommendation.replace(/_/g, " ")}`);
            }

            // `jdText` is exactly what the model saw (pasted text capped above,
            // cached and fetched text capped by fetchJD), so a quote that
            // isn't in it was not in the posting the model was given.
            const facts = parseEligibility(evaluation, jdText);
            const judgement = facts ? judgeEligibility(facts, eligibilityCtx) : null;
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
                // The stored report keeps only the quotes that were checked.
                evaluation: reportWithCheckedEligibility(evaluation, facts),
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
                if (facts) eligibilityStored += 1;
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
  } finally {
    if (browser) await browser.close();
  }

  log.rule("═");
  log.info(
    `📊 ${results.evaluated} evaluated  ${results.skipped} skipped  ${results.unreadable} unreadable  ${results.errors} errors`,
  );
  if (results.evaluated > 0) {
    log.info(`☁️  Reports  → MinIO / ${process.env.MINIO_BUCKET ?? "careerops"}/`);
    log.info(`📋 Tracker  → Postgres (Application table)`);
  }

  // Each job was judged against the profile read at the start. If the profile
  // was saved meanwhile, bring every stored status in line with it now.
  if (eligibilityStored > 0) await rejudgeAfterEvaluate(userId);

  // Every attempt failed (e.g. the model was retired and each call got a
  // 410): fail the run, so the job shows as failed instead of "checked".
  if (results.evaluated === 0 && results.errors > 0) {
    throw new Error(`No jobs could be checked — all ${results.errors} attempt(s) failed.`);
  }
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
