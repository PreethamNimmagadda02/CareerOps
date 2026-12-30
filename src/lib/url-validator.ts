import { chromium } from "playwright";
import { mapLimit } from "./concurrency.js";
import { checkJdReadable, isJdOk, MAX_JD_CHARS, visitJobPage } from "./jd.js";
import { askBoard, canAskBoard } from "./job-opening.js";
import { log } from "./logger.js";
import { fillPostingJD } from "./postings.js";
import type { RelevantJob } from "../types.js";

const PAGE_TIMEOUT_MS = 15_000;

/**
 * How boards are asked whether a job is open: this many at a time, each taking at least this long.
 * So no second has more than 10 requests, even if all go to one board: SmartRecruiters' limit.
 */
const BOARD_ASKS_AT_ONCE = 5;
const BOARD_ASK_MS = 600;

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** What job boards write on the page of a job that is closed but still in their feed. */
const CLOSED_PHRASES = [
  "this job is no longer available",
  "this position has been filled",
  "job not found",
  "page not found",
  "this job posting is closed",
  "the job you are looking for is no longer open",
  "this job has expired",
];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The jobs that are still open, in the order given. The shared scan can't tell: a closed job may
 * stay in its board's list, or have closed since the list was read.
 *
 * Each job's board is asked first (`askBoard`). The page of a job whose board can't say is then
 * opened in a browser, `concurrency` at a time. The requests are done before the browser starts, so
 * the two don't share the worker's one processor.
 *
 * A description that comes with the answer is stored with the posting, so scoring can put the best
 * fits first and doesn't have to read it again.
 */
export async function validateJobUrls(
  jobs: RelevantJob[],
  concurrency: number = 3,
): Promise<RelevantJob[]> {
  if (jobs.length === 0) return [];

  log.step(
    `\n🕵️  Checking that ${jobs.length} opening(s) are still open (concurrency=${concurrency})...`,
  );

  const open = new Set<RelevantJob>();
  let descriptions = 0;
  let done = 0;

  /** Note what was found out about a job: why it is closed, or null and its text if there is one. */
  const checked = async (job: RelevantJob, closed: string | null, jd: string | null) => {
    if (closed === null) {
      open.add(job);
      if (jd !== null && checkJdReadable(jd).ok) {
        // A description that can't be stored is read again when the job is scored.
        await fillPostingJD(job.url, jd).then(
          () => (descriptions += 1),
          () => {},
        );
      }
    } else {
      log.info(`   ❌ Closed: ${job.company} - ${job.title} (${closed})`);
    }
    done += 1;
    log.info(`   📊 Progress: ${done}/${jobs.length} openings checked`);
  };

  const unanswered = new Set(jobs.filter((job) => !canAskBoard(job)));
  const askable = jobs.filter((job) => !unanswered.has(job));
  await mapLimit(askable, BOARD_ASKS_AT_ONCE, async (job) => {
    const [answer] = await Promise.all([askBoard(job), sleep(BOARD_ASK_MS)]);
    if (answer === null) {
      unanswered.add(job);
      return;
    }
    const closed = answer.open ? null : "its job board no longer has it";
    await checked(job, closed, answer.description?.slice(0, MAX_JD_CHARS) ?? null);
  });

  if (unanswered.size > 0) {
    const browser = await chromium.launch({ headless: true });
    try {
      await mapLimit([...unanswered], concurrency, async (job) => {
        const page = await visitJobPage(browser, job.url, {
          timeoutMs: PAGE_TIMEOUT_MS,
          wholePage: true,
          userAgent: USER_AGENT,
        });
        await checked(job, closedReason(page), page.jd);
      });
    } finally {
      await browser.close();
    }
  }

  log.step(
    `✅ ${open.size} still open, ${jobs.length - open.size} closed and dropped; ` +
      `${descriptions} description(s) read.`,
  );
  return jobs.filter((job) => open.has(job));
}

/** Why the page shows the job can't be opened any more, or null when it can. */
function closedReason(page: Awaited<ReturnType<typeof visitJobPage>>): string | null {
  if (page.status === null && !isJdOk(page.jd)) return page.jd.replace(/^\(|\)$/g, "");
  // A bot check (403), too many visits (429) or a broken server say nothing about the job.
  const { status } = page;
  if (status !== null && status >= 400 && status < 500 && status !== 403 && status !== 429) {
    return `HTTP ${status}`;
  }
  const text = page.wholeText.toLowerCase();
  return CLOSED_PHRASES.some((phrase) => text.includes(phrase)) ? "the page says so" : null;
}
