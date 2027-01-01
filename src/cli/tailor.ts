#!/usr/bin/env node
/**
 * career-ops tailor — draft a tailored résumé for one job.
 *
 * The worker runs this for a queued `tailor` job, with CAREER_OPS_TARGET set to
 * the application's id. It reads the job's description (pasted, cached or
 * fetched), asks the model to tailor the user's CV to it, checks every line
 * against the CV and saves the draft for the user to review. The run itself
 * lives in `runTailor` (src/lib/tailor-run.ts); this CLI wires in the stores,
 * the browser and the AI provider.
 *
 * Usage: npm run tailor -- --application <id>   (or CAREER_OPS_TARGET=<id>)
 */
import "dotenv/config";

import { chromium, type Browser } from "playwright";

import { getCV } from "../lib/cv-store.js";
import { closeDb } from "../lib/db.js";
import { resolveEvaluateProvider } from "../lib/evaluate-run.js";
import { checkJdReadable, fetchJD, MAX_JD_CHARS } from "../lib/jd.js";
import { boardDescription } from "../lib/job-description.js";
import { callLLM } from "../lib/llm.js";
import { log } from "../lib/logger.js";
import { downloadReport } from "../lib/minio.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { readTarget } from "../lib/pipeline-commands.js";
import { getPostingJD, getPostingSources, setPostingJD } from "../lib/postings.js";
import { runTailor } from "../lib/tailor-run.js";
import {
  getOwnedApplication,
  markTailorFailed,
  saveTailorDraft,
  type OwnedApplication,
} from "../lib/tailored-resume-store.js";

/**
 * The job's description, capped at MAX_JD_CHARS whichever way it comes: pasted
 * on the job's row, cached on the posting, or fetched with a browser that's
 * started only when needed. Null when there's no readable text.
 */
async function loadJobDescription(app: OwnedApplication): Promise<string | null> {
  if (app.jdText) {
    const jd = app.jdText.slice(0, MAX_JD_CHARS);
    log.info(`📄 Using the pasted job description (${jd.length} chars)`);
    return jd;
  }
  if (!app.url) return null;

  const cached = await getPostingJD(app.url);
  if (cached && checkJdReadable(cached).ok) {
    const jd = cached.slice(0, MAX_JD_CHARS);
    log.info(`📄 Using the cached job description (${jd.length} chars)`);
    return jd;
  }

  log.info("📄 Fetching the job description...");
  // A board that gives the text is asked first: no browser, and no robot check in the way.
  const source = (await getPostingSources([app.url]).catch(() => null))?.get(app.url);
  const fromBoard = await boardDescription({ url: app.url, source });
  let browser: Browser | undefined;
  let fetched: string;
  try {
    if (fromBoard !== null && checkJdReadable(fromBoard).ok) {
      fetched = fromBoard;
    } else {
      browser = await chromium.launch({ headless: true });
      fetched = await fetchJD(browser, app.url);
    }
  } catch (err) {
    // A browser that won't start or a page that throws: the user can still paste the text.
    log.warn(`[tailor] JD fetch failed: ${err instanceof Error ? err.name : "unknown"}`);
    return null;
  } finally {
    // A close that fails mustn't replace the outcome above with "Something went wrong".
    await browser
      ?.close()
      .catch((err: unknown) =>
        log.warn(
          `[tailor] Closing the browser failed: ${err instanceof Error ? err.name : "unknown"}`,
        ),
      );
  }

  const readability = checkJdReadable(fetched);
  if (!readability.ok) {
    log.warn(`⚠️  Couldn't read the job description: ${readability.reason}`);
    return null;
  }
  const jd = fetched.slice(0, MAX_JD_CHARS);
  log.info(`📄 Fetched the job description (${jd.length} chars)`);
  await setPostingJD(app.url, jd).catch((err: unknown) =>
    log.warn(`JD cache write failed: ${err instanceof Error ? err.name : "unknown"}`),
  );
  return jd;
}

async function main(): Promise<void> {
  const applicationId = readTarget(process.argv.slice(2), process.env);
  if (!applicationId) {
    log.error("❌ Needs an application id: --application <id> or CAREER_OPS_TARGET");
    process.exitCode = 1;
    return;
  }

  const { provider, model, apiKey, providerLabel, missingKeyWarning } = resolveEvaluateProvider();
  if (missingKeyWarning) {
    for (const line of missingKeyWarning) log.warn(line);
  }

  const userId = await resolveOwnerUserId();
  log.info(`✂️  Tailoring the résumé for application ${applicationId} (${providerLabel})`);

  const outcome = await runTailor(userId, applicationId, {
    loadApplication: getOwnedApplication,
    // Consistent: the user may have saved their CV moments before pressing "Tailor my résumé".
    loadCv: (u) => getCV(u),
    loadJobDescription,
    loadReport: downloadReport,
    // Thinking on: without it the model copies the CV's lines and the draft comes back unchanged
    // (see `thinkingBody` in llm.ts). It thinks for up to 12,000 of these tokens, and the answer
    // took up to 105 seconds, so one attempt gets four minutes.
    askModel: (prompt) =>
      callLLM({
        prompt,
        apiKey,
        baseURL: provider.baseURL,
        model,
        temperature: 0.2,
        thinking: true,
        maxTokens: 16_000,
        timeoutMs: 240_000,
      }),
    saveDraft: saveTailorDraft,
    markFailed: (u, a, error) => markTailorFailed(u, a, error, "drafting"),
    log: log.info,
  });

  if (outcome.ok) {
    log.info("✅ The tailored draft is ready to review.");
  } else {
    log.error(`❌ ${outcome.error}`);
    process.exitCode = 1;
  }
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
