/**
 * Score ONE user's pending applications, the best fits first
 * (`src/lib/job-fit.ts`): for each row without a score, read its job
 * description (pasted, cached or fetched), ask an OpenAI-compatible provider for
 * a short answer with the ratings, and write the score, verdict and eligibility
 * to Postgres. The report is written afterwards, from the same text
 * (`src/lib/report-run.ts`). This is the body of the `evaluate` CLI, as a
 * function so the background refresh can run it too.
 *
 * It never exits the process: a profile that isn't ready, a `--job` row that
 * isn't pending, or nothing left to score comes back as a status, and the
 * caller decides what that means. A run where every attempt failed still
 * throws, as the CLI always has.
 */
import type { AppStatus } from "@prisma/client";
import type { Browser } from "playwright";

import { askMany } from "./ask-many.js";
import { loadCandidateContext } from "./candidate-loader.js";
import { mapLimit } from "./concurrency.js";
import { checkJdReadable, MAX_JD_CHARS } from "./jd.js";
import { readJobDescription } from "./job-description.js";
import { callLLM, resolveProvider } from "./llm.js";
import { log } from "./logger.js";
import { buildScorePrompt } from "./prompt.js";
import {
  describeEligibilityFacts,
  eligibilityContext,
  judgeEligibility,
  parseEligibility,
} from "./eligibility.js";
import { parseEvaluation } from "./evaluation.js";
import { placeInfo } from "./geo/places.js";
import { employerKey, sharedTexts } from "./job-copies.js";
import { bestFitFirst, candidateFrom, yearsAsked } from "./job-fit.js";
import {
  getPostingFacts,
  getPostingJDs,
  getPostingSources,
  setPostingJD,
  type StoredFacts,
} from "./postings.js";
import { removeMisfits, RULED_OUT_WHY } from "./preference-fit.js";
import { personFrom, standingOn } from "./rescore.js";
import { readScoreInputs, scoredInsights, scoreJob } from "./scoring.js";
import { comparablePay } from "./stated-pay.js";
import { getApplications, markJdUnreadable, rejudgeAfterEvaluate, saveScore } from "./tracker.js";
import { getProfile } from "./profile-store.js";
import { getCV } from "./cv-store.js";
import { validateCandidateReadiness, wantedTitles } from "./profile-validation.js";
import { profileCountry, profileCurrency } from "./user-locale.js";
import type { ProviderConfig } from "../types.js";

export interface EvaluateOptions {
  limit: number;
  onlyRow?: string | null; // --job
  dryRun?: boolean; // --dry-run
  recheck?: boolean; // --recheck
  concurrency?: number; // --concurrency, how many answers are asked for at once; default SCORES_AT_ONCE
  provider?: string; // --provider; default process.env.CAREER_OPS_PROVIDER || "nvidia"
  // --model. Omitted => CAREER_OPS_MODEL, else the provider's default. null => the provider's default.
  model?: string | null;
  newestFirst?: boolean; // of rows that fit the same, take the newest first; default false
  skipUnreadable?: boolean; // skip rows with jdError and no pasted jdText; default false
  skipClosedOut?: boolean; // skip Discarded, Rejected and SKIP rows (CLOSED_OUT); default false
}

/**
 * How many short answers are asked for at once. The AI service answers about as many a minute
 * either way beyond this, each only slower.
 */
export const SCORES_AT_ONCE = 40;

/** How many job pages are read at once: a browser page needs far more of the machine than a call. */
const PAGES_AT_ONCE = 12;

/** A short answer takes about 9 seconds. One this late is lost, and asked for again. */
const SCORE_WITHIN_MS = 60_000;

/** A short answer is about 1,200 tokens long, the longest of 200 about 1,900. */
const SCORE_MAX_TOKENS = 3000;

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
  const { limit, onlyRow = null, dryRun = false, recheck = false } = opts;
  const concurrency = opts.concurrency ?? SCORES_AT_ONCE;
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
  type Target = (typeof allJobs)[number];

  // A job is scored once. A real score is a number like "4.2/5": anything else ("N/A",
  // "N/A/5", "", etc.) means no evaluation ever produced one. Its report may still be to come.
  const isComplete = (j: Target): boolean => /^\d+(\.\d+)?\/5$/.test(j.score.trim());
  let targets = recheck ? allJobs : allJobs.filter((j) => !isComplete(j));
  const alreadyComplete = allJobs.length - targets.length;
  if (recheck) {
    log.info(`🔁 Re-checking all ${allJobs.length} application(s), including scored ones.`);
  } else if (alreadyComplete > 0) {
    log.info(`⏭️  Skipping ${alreadyComplete} application(s) that already have a score.`);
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
      log.error(`❌ Row #${onlyRow} not found or already has a score.`);
      return { status: "row_not_found", row: onlyRow };
    }
  }

  // The best fits first, so a limited run spends its calls on them, and a long
  // one shows them early. Sorted before the limit, by what the shared scan read
  // from each job's description (its facts) against the person. A job whose
  // facts nobody has read yet stands mid-list, in the order it came.
  if (cvRec && targets.length > 1) {
    const wanted = profileRec ? wantedTitles(profileRec) : [];
    const candidate = candidateFrom(cvRec, new Date(), wanted);
    const known: Map<string, StoredFacts> = await getPostingFacts(
      targets.flatMap((job) => (job.url ? [job.url] : [])),
    );
    targets = bestFitFirst(targets, candidate, (job) => {
      const read = known.get(job.url ?? "");
      return { title: job.role, facts: read?.facts ?? null, minYears: read?.minYears ?? null };
    });
  }
  targets = targets.slice(0, limit);

  if (!targets.length) {
    log.info("✅ No pending N/A jobs to evaluate. All done!");
    return { status: "nothing_to_do" };
  }

  // Jobs that can be scored now, and those that wait for a description: their own, or another job's
  // of the same employer. Only once those are read can a careers page shown for all of them be told
  // from a description. What the candidate pasted is theirs to judge, so it waits for nobody.
  const missing = targets.filter((job) => job.url && !descriptions.has(job.num));
  const employersWaiting = new Set(missing.map((job) => employerKey(job.company)));
  const isWaiting = (job: Target): boolean =>
    !job.jdText && Boolean(job.url) && employersWaiting.has(employerKey(job.company));
  const ready = targets.filter((job) => !isWaiting(job));
  const waiting = targets.filter(isWaiting);

  log.info(
    targets.length > 1
      ? `📋 ${targets.length} job(s) queued, the best fits for your skills and experience first:\n`
      : `📋 ${targets.length} job(s) queued:\n`,
  );
  for (const j of [...ready, ...waiting]) log.info(`   #${j.num}  ${j.company} — ${j.role}`);
  log.info("");

  // Where each posting was found: a board that gives the text is asked before the page is opened.
  const sources =
    missing.length > 0
      ? await getPostingSources(missing.map((job) => job.url as string))
      : new Map<string, string>();
  // One browser for every page, started by the first that has to be opened.
  let browser: Promise<Browser> | undefined;
  const openBrowser = (): Promise<Browser> =>
    (browser ??= import("playwright").then(({ chromium }) => chromium.launch({ headless: true })));
  /** Why a description couldn't even be asked for, by job. The page itself may be fine. */
  const failedReads = new Map<string, string>();

  /** Reads the missing descriptions. Never rejects: what fails counts against its own job. */
  const readMissing = async (): Promise<void> => {
    if (missing.length === 0) return;
    // The dashboard's bar follows the last count it sees. While jobs are scored it follows those.
    const counted = targets.length > 1 && ready.length === 0;
    if (targets.length > 1) {
      log.info(
        `📄 Reading ${missing.length} missing job description(s)${ready.length === 0 ? " first" : ""}:`,
      );
    }
    let read = 0;
    await mapLimit(missing, Math.min(concurrency, PAGES_AT_ONCE), async (job) => {
      const tag = `[#${job.num}]`;
      const url = job.url as string;
      log.info(`${tag} 📄 Fetching JD...`);
      try {
        const text = await readJobDescription(openBrowser, { url, source: sources.get(url) });
        const readable = checkJdReadable(text).ok;
        log.info(`${tag} 📄 ${readable ? "✓" : "⚠️  unreadable"} (${text.length} chars)`);
        // Kept either way: what couldn't be read is reported when its turn comes.
        descriptions.set(job.num, text);
        if (readable) await setPostingJD(url, text).catch(() => {});
      } catch (err) {
        failedReads.set(job.num, (err as Error).message);
      }
      read += 1;
      if (counted) log.info(`📊 Progress: ${read}/${missing.length} descriptions read`);
    });
    await browser?.then((opened) => opened.close()).catch(() => {});
  };

  // One queue for the whole run, so a busy AI service slows every job down together.
  const ask = askMany({
    send: (prompt) =>
      callLLM({
        prompt,
        apiKey,
        baseURL: provider.baseURL,
        model,
        maxTokens: SCORE_MAX_TOKENS,
        onceWithinMs: SCORE_WITHIN_MS,
      }),
    atOnce: concurrency,
  });
  const results = { evaluated: 0, skipped: 0, unreadable: 0, errors: 0 };
  let completed = 0;

  const score = async (job: Target, notDescriptions: ReadonlySet<string>): Promise<void> => {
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

      const failedRead = failedReads.get(job.num);
      if (failedRead !== undefined) {
        log.info(`${tag} ❌ Couldn't read the job description: ${failedRead}`);
        results.errors += 1;
        return;
      }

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
        if (!dryRun) await markJdUnreadable(job.num, userId, readability.reason).catch(() => {});
        results.unreadable += 1;
        return;
      }

      if (dryRun) {
        log.info(`${tag} 🧪 Dry-run: skipping AI call.`);
        results.skipped += 1;
        return;
      }

      // `jdText` is exactly the posting the model sees (pasted text capped
      // above, cached and fetched text capped by fetchJD), so a quote that
      // isn't in it was not in the posting. The prompt's "Location as
      // listed" line isn't posting text: it is judged from `job.location`.
      const location = job.location ?? null;
      const { countries } = placeInfo(location ?? "");
      const posted = comparablePay(
        jdText,
        person.pay,
        countries.length === 1 ? countries[0] : null,
      );
      // The model rates the job; the score is worked out from its ratings and what can be
      // counted (scoring.ts).
      const scoreOf = (answer: string) => {
        const facts = parseEligibility(answer, jdText);
        const inputs = readScoreInputs(answer, {
          yearsAsked: facts?.minYears.value ?? yearsAsked(jdText),
          posted,
        });
        const result = scoreJob(
          inputs,
          standingOn({ location, otherPlaces: job.otherPlaces, facts }, person),
        );
        return { facts, inputs, result };
      };

      log.info(`${tag} 🤖 Evaluating via ${providerLabel}...`);
      let answer = "";
      try {
        const prompt = buildScorePrompt({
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
        // An answer that was cut off before its ratings gives no score: it is asked for again.
        answer = await ask(prompt, (text) => scoreOf(text).result.score !== null);
        log.info(`${tag} 🤖 ✓`);
      } catch (err) {
        log.info(`${tag} ❌ ${(err as Error).message}`);
        results.errors += 1;
        return;
      }

      const { facts, inputs, result } = scoreOf(answer);
      const overall = result.score as string;
      log.info(`${tag} 📊 Score: ${overall}/5`);
      if (result.recommendation) {
        log.info(`${tag} 🎯 Verdict: ${result.recommendation.replace(/_/g, " ")}`);
      }
      // The posting's facts, never the verdict: that would show the user's sponsorship need.
      log.info(`${tag} 🛂 Eligibility: ${describeEligibilityFacts(facts)}`);

      // Guarded like the AI call above: a database hiccup on ONE job must not
      // reject the shared `mapLimit` and take down every other job still
      // mid-flight — it counts as an error and the batch goes on.
      try {
        const saved = await saveScore(job.num, userId, {
          score: overall,
          insights: scoredInsights(parseEvaluation(answer), inputs, result, candidateCountry),
          eligibility: {
            facts,
            status: facts ? judgeEligibility(facts, eligibilityCtx, location).status : null,
          },
          text: jdText,
        });
        if (saved) {
          log.info(`${tag} ✅ Saved`);
          results.evaluated += 1;
        } else {
          log.info(`${tag} ⏭️  The job was deleted meanwhile.`);
          results.skipped += 1;
        }
      } catch (err) {
        log.info(`${tag} ❌ Failed to save the score: ${(err as Error).message}`);
        results.errors += 1;
      }
    } finally {
      completed += 1;
      log.info(`📊 Progress: ${completed}/${targets.length} roles evaluated`);
    }
  };
  const scoreAll = async (jobs: Target[]): Promise<void> => {
    // A limited run may read only one of the jobs that share a page, so the cached ones count too.
    const notDescriptions = new Set([...cachedPages, ...companyPages()]);
    await mapLimit(jobs, concurrency, (job) => score(job, notDescriptions));
  };

  // The stored descriptions are scored while the rest are read, so the first scores come at once.
  await Promise.all([scoreAll(ready), readMissing().then(() => scoreAll(waiting))]);

  log.rule("═");
  log.info(
    `📊 ${results.evaluated} evaluated  ${results.skipped} skipped  ${results.unreadable} unreadable  ${results.errors} errors`,
  );

  // Each job was judged against the profile read at the start. If the profile
  // was saved meanwhile, bring every stored status and score in line with it now.
  if (results.evaluated > 0) await rejudgeAfterEvaluate(userId, cvRec);

  // Scoring read each description, and some say what the board's label didn't: the remote work
  // is limited to countries the candidate can't work in, no visa is sponsored, or the pay is below
  // what they want. Those jobs leave the list now, not at the next scan. The scores are saved by
  // this point, so a failure here doesn't fail the run.
  if (results.evaluated > 0) {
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
