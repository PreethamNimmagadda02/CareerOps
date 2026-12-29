import { chromium } from "playwright";
import { mapLimit } from "./concurrency.js";
import { checkJdReadable, isJdOk, visitJobPage } from "./jd.js";
import { log } from "./logger.js";
import { fillPostingJD } from "./postings.js";
import type { RelevantJob } from "../types.js";

const PAGE_TIMEOUT_MS = 15_000;
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** What job boards write on the page of a job that is closed but still in their feed. */
const CLOSED_PHRASES = [
  "this job is no longer available",
  "this position has been filled",
  "job not found",
  "page not found",
  "this job posting is closed",
];

/**
 * Visits the URLs of the provided jobs to determine if the job is truly active.
 * Some ATS platforms (like Ashby) leave jobs in their API but render a "Page not found"
 * message on the frontend. This function uses Playwright to detect these cases.
 *
 * The same visit reads the job's description and stores it with the posting, so scoring can put
 * the best fits first and doesn't have to open the page again.
 *
 * @param jobs The list of relevant jobs to validate
 * @param concurrency Maximum number of concurrent browser tabs to use
 * @returns Array containing only the jobs whose URLs are valid and active
 */
export async function validateJobUrls(
  jobs: RelevantJob[],
  concurrency: number = 3,
): Promise<RelevantJob[]> {
  if (jobs.length === 0) return [];

  log.step(
    `\n🕵️  Checking that ${jobs.length} opening(s) are still open (concurrency=${concurrency})...`,
  );
  const browser = await chromium.launch({ headless: true });

  let validCount = 0;
  let descriptions = 0;
  let done = 0;

  try {
    const results = await mapLimit(jobs, concurrency, async (job) => {
      const page = await visitJobPage(browser, job.url, {
        timeoutMs: PAGE_TIMEOUT_MS,
        wholePage: true,
        userAgent: USER_AGENT,
      });
      const reason = closedReason(page);
      if (reason === null) {
        validCount += 1;
        if (checkJdReadable(page.jd).ok) {
          // A description that can't be stored is read again when the job is scored.
          await fillPostingJD(job.url, page.jd).then(
            () => (descriptions += 1),
            () => {},
          );
        }
      } else {
        log.info(`   ❌ Closed: ${job.company} - ${job.title} (${reason})`);
      }

      done += 1;
      log.info(`   📊 Progress: ${done}/${jobs.length} openings checked`);
      return { job, open: reason === null };
    });

    log.step(
      `✅ ${validCount} still open, ${jobs.length - validCount} closed and dropped; ` +
        `${descriptions} description(s) read.`,
    );
    return results.filter((r) => r.open).map((r) => r.job);
  } finally {
    await browser.close();
  }
}

/** Why the page shows the job can't be opened any more, or null when it can. */
function closedReason(page: Awaited<ReturnType<typeof visitJobPage>>): string | null {
  if (page.status === null && !isJdOk(page.jd)) return page.jd.replace(/^\(|\)$/g, "");
  // A 403 is a bot check, which says nothing about the job.
  if (page.status !== null && page.status >= 400 && page.status !== 403) {
    return `HTTP ${page.status}`;
  }
  const text = page.wholeText.toLowerCase();
  return CLOSED_PHRASES.some((phrase) => text.includes(phrase)) ? "the page says so" : null;
}
