/**
 * Shared (global) portal scan.
 *
 * This runs ONCE for the whole system — on a schedule, not per user — fetching
 * every enabled portal and upserting the results into the global `Posting`
 * corpus. Per-user "scans" then just match this corpus (see src/cli/scan.ts),
 * collapsing the dominant cost from O(users × portals) to O(portals) and
 * eliminating the ATS-ban risk of every user hammering the same boards.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { chromium, type Browser } from "playwright";

import { mapLimit } from "./concurrency.js";
import { checkJdReadable, JD_CHECK_CHARS } from "./jd.js";
import {
  boardDescription,
  boardGivesDescription,
  readJobDescription,
  readListedDescriptions,
  type DescribedPosting,
} from "./job-description.js";
import { askBoard, canAskBoard } from "./job-opening.js";
import { log } from "./logger.js";
import { loadPortals } from "./portals-db.js";
import {
  closeUnconfirmedPostings,
  companiesWithJobs,
  deactivatePostingsNotSeenSince,
  dropCachedJDs,
  dropSharedJDs,
  fillPostingJDs,
  getPostingsNeedingJD,
  markPostingJDTried,
  refreshPostingTrust,
  setPostingJD,
  upsertPostings,
  type BoardAnswers,
  type UnconfirmedPosting,
} from "./postings.js";
import {
  companiesSafeToRetire,
  hasStructuredApi,
  scanCompany,
  scanCompanyBrowser,
} from "./scanner.js";
import { looksLikeJob } from "./sources/browser-links.js";
import type { Company, Job, ScanResult } from "../types.js";

export interface GlobalScanOptions {
  concurrency?: number;
  browserConcurrency?: number;
  useFallback?: boolean;
  /** Cap the number of portals scanned (testing). No posting is retired or closed by such a scan. */
  limitPortals?: number;
  /** Fetch and cache JD text for postings missing one. Default true. */
  fetchJD?: boolean;
  /** Concurrent JD page fetches. Default 6. */
  jdConcurrency?: number;
  /** Max postings per run whose JD is asked from their board, one small request each,
   * after the boards' lists gave theirs. The backlog drains FIFO across scheduled
   * runs. Default 1000. */
  jdBoardLimit?: number;
  /** Max postings per run whose page is opened for the JD: the slow way, for those no
   * board gives. Drains the same way. Default 100. */
  jdLimit?: number;
}

export interface GlobalScanStats {
  portals: number;
  structuredOk: number;
  failed: number;
  fetched: number;
  upserted: number;
  /** Postings closed because their board, read in full, no longer lists them. */
  deactivated: number;
  /** Postings closed because no scan has listed them for a day, whatever their board did. */
  unconfirmed: number;
  /** Postings no scan has listed for a day, kept because their board says the job is open. */
  confirmed: number;
  jdFetched: number;
  jdFailed: number;
  trustAssessed: number;
  seconds: number;
}

/**
 * How long a job page that couldn't be read is left alone. Such pages take the longest, up to a
 * timeout each, and most fail again: read on every scan, they would be most of what it reads.
 */
const PAGE_RETRY_MS = 7 * 86_400_000;

/**
 * How boards are asked about one job, for its description or whether it is open: this many at a
 * time, each taking at least this long. So at most 7.5 requests a second, even if all go to one:
 * SmartRecruiters allows 10.
 */
const BOARD_READS_AT_ONCE = 3;
const BOARD_READ_MS = 400;

/** The most postings one scan asks boards about: a little over two minutes' worth. */
const BOARD_ASKS_PER_SCAN = 1000;

/** A browser that leaves pictures out: only text and links are read, and pictures take the most work. */
const launchBrowser = (): Promise<Browser> =>
  chromium.launch({ headless: true, args: ["--blink-settings=imagesEnabled=false"] });

/** Workday's robot check turned the request away. It does the same to the board's page. */
const refused = (r: ScanResult): boolean => r.method === "workday" && r.status === 429;

/** Boards that failed are asked again this many at a time: some fail because they get too much at once. */
const SECOND_READS_AT_ONCE = 3;

/**
 * Read the boards through their APIs, and once more, a few at a time, the ones that failed. Not
 * the ones that aren't there (404, 410), or that `refused`.
 */
async function readBoards(companies: Company[], concurrency: number): Promise<ScanResult[]> {
  const results = await mapLimit(companies, concurrency, (c) => scanCompany(c));
  const again = results.filter(
    (r) => r.error && r.status !== 404 && r.status !== 410 && !refused(r),
  );
  const second = new Map(
    (await mapLimit(again, SECOND_READS_AT_ONCE, (r) => scanCompany(r.company))).map((r) => [
      r.company,
      r,
    ]),
  );
  return results.map((r) => second.get(r.company) ?? r);
}

/** The scrape failed, or found only menu links: the page's job list hadn't loaded. */
function listMissing(result: ScanResult): boolean {
  return Boolean(result.error) || (result.method === "browser" && !result.jobs.some(looksLikeJob));
}

/**
 * Read once more, a few at a time, each careers page that listed jobs before and shows none now. If
 * the list still doesn't load, the read counts as failed: its menu links aren't saved as jobs, and
 * the company's jobs aren't taken as closed.
 */
async function readAgain(
  browser: Browser,
  results: ScanResult[],
  browserOnly: ReadonlySet<Company>,
): Promise<ScanResult[]> {
  const missing = results.filter((r) => browserOnly.has(r.company) && listMissing(r));
  const hadJobs = await companiesWithJobs(missing.map((r) => r.company.name));
  const retried = new Map<Company, ScanResult>();
  await mapLimit(
    missing.filter((r) => hadJobs.has(r.company.name)),
    3,
    async ({ company }) => {
      const again = await scanCompanyBrowser(browser, company, { patient: true });
      retried.set(
        company,
        listMissing(again)
          ? { ...again, jobs: [], error: again.error || "the job list didn't load" }
          : again,
      );
    },
  );
  const failed = [...retried.values()].filter((r) => r.error);
  if (failed.length > 0) {
    log.warn(
      `⚠️  The job list didn't load on ${failed.length} careers page(s), so their jobs stay as they were: ` +
        failed.map((r) => r.company.name).join(", "),
    );
  }
  return results.map((r) => retried.get(r.company) ?? r);
}

/**
 * Ask the boards whether these postings are still open. Only for the employers that are switched on
 * (`companies`), and where the board can be asked about one job. The ones past
 * `BOARD_ASKS_PER_SCAN` count as unanswered, so a later scan asks about them.
 */
async function askBoards(
  postings: UnconfirmedPosting[],
  companies: ReadonlySet<string>,
): Promise<BoardAnswers> {
  const askable = postings.filter((p) => companies.has(p.company) && canAskBoard(p));
  const answers: BoardAnswers = {
    open: [],
    unanswered: askable.slice(BOARD_ASKS_PER_SCAN).map((p) => p.url),
  };
  await mapLimit(askable.slice(0, BOARD_ASKS_PER_SCAN), BOARD_READS_AT_ONCE, async (posting) => {
    const [answer] = await Promise.all([askBoard(posting), sleep(BOARD_READ_MS)]);
    if (answer === null) answers.unanswered.push(posting.url);
    else if (answer.open) answers.open.push(posting.url);
  });
  return answers;
}

/**
 * Read the descriptions the boards' lists didn't give, the first in the queue first: from the
 * posting's board where it can be asked, then from the job's page for the rest. Not side by side:
 * the pages take the whole of production's one processor, and requests beside them time out. A
 * problem with one doesn't stop the other. What a board doesn't give isn't looked for on the page
 * here; scoring the job for a user still does that.
 */
async function readDescriptions(
  queue: DescribedPosting[],
  limits: { boards: number; pages: number; pagesAtOnce: number },
): Promise<{ fetched: number; failed: number }> {
  const fromBoards = queue.filter(boardGivesDescription).slice(0, limits.boards);
  const fromPages = queue.filter((p) => !boardGivesDescription(p)).slice(0, limits.pages);
  let failed = 0;

  /**
   * Read each posting and cache what is real job text, never a sign-in wall or bot check. One that
   * can't be read or saved is left as it was, and the rest go on. Returns how many were cached.
   */
  const readEach = async (
    where: string,
    postings: DescribedPosting[],
    atOnce: number,
    read: (posting: DescribedPosting) => Promise<string | null>,
  ): Promise<number> => {
    let cached = 0;
    const errors: Error[] = [];
    await mapLimit(postings, atOnce, async (posting) => {
      try {
        const jd = await read(posting);
        if (jd !== null && checkJdReadable(jd).ok) {
          await setPostingJD(posting.url, jd);
          cached += 1;
          return;
        }
        // To the back of the queue, so the next run tries others first.
        await markPostingJDTried(posting.url);
      } catch (err) {
        errors.push(err as Error);
      }
      failed += 1;
    });
    if (errors.length > 0) {
      log.warn(
        `⚠️  ${errors.length} description(s) from ${where} couldn't be read or saved: ` +
          errors[0]!.message,
      );
    }
    return cached;
  };

  const boardsRead = await readEach("boards", fromBoards, BOARD_READS_AT_ONCE, async (posting) => {
    const [jd] = await Promise.all([boardDescription(posting), sleep(BOARD_READ_MS)]);
    return jd;
  });

  let pagesRead = 0;
  if (fromPages.length > 0) {
    try {
      const browser = await launchBrowser();
      try {
        pagesRead = await readEach("pages", fromPages, limits.pagesAtOnce, (posting) =>
          readJobDescription(async () => browser, posting),
        );
      } finally {
        await browser.close();
      }
    } catch (err) {
      log.warn(`⚠️  Reading descriptions from pages failed: ${(err as Error).message}`);
    }
  }

  if (queue.length > 0) {
    log.info(
      `   📄 ${boardsRead} of ${fromBoards.length} description(s) read from boards, ` +
        `${pagesRead} of ${fromPages.length} from pages.`,
    );
  }
  return { fetched: boardsRead + pagesRead, failed };
}

export async function runGlobalScan(opts: GlobalScanOptions = {}): Promise<GlobalScanStats> {
  const concurrency = opts.concurrency ?? 12;
  const browserConcurrency = opts.browserConcurrency ?? 6;
  const scanStartedAt = new Date();
  const t0 = Date.now();

  let companies = (await loadPortals()).filter((c) => c.enabled !== "false");
  if (opts.limitPortals && opts.limitPortals > 0) {
    companies = companies.slice(0, opts.limitPortals);
  }

  const structured = companies.filter(hasStructuredApi);
  const nonStructured = companies.filter((c) => !structured.includes(c));
  const browserable = nonStructured.filter((c) => !!c.careers_url);

  log.step(
    `🌐 Global scan — ${companies.length} portals (${structured.length} structured, ${browserable.length} browser-only)`,
  );

  // The boards wait for the network and the pages for the processor, so they are read side by side.
  const reading = readBoards(structured, concurrency);
  let results: ScanResult[];
  let browserResults: ScanResult[] = [];
  if (opts.useFallback) {
    let launched: Promise<Browser> | undefined;
    const openPages = async (pages: Company[]): Promise<ScanResult[]> => {
      if (pages.length === 0) return [];
      const browser = await (launched ??= launchBrowser());
      return mapLimit(pages, browserConcurrency, (c) => scanCompanyBrowser(browser, c));
    };
    try {
      const [boards, pages] = await Promise.all([reading, openPages(browserable)]);
      results = boards;
      const failed = boards.filter((r) => r.error && !refused(r)).map((r) => r.company);
      browserResults = [...pages, ...(await openPages(failed))];
      if (launched) {
        browserResults = await readAgain(await launched, browserResults, new Set(browserable));
      }
    } finally {
      await (await launched)?.close();
    }
  } else {
    results = await reading;
  }
  const structuredOk = results.filter((r) => !r.error).length;

  const all = [...results, ...browserResults];
  const jobs: Job[] = all.flatMap((r) => r.jobs);
  const upserted = await upsertPostings(jobs, scanStartedAt);

  // Retire postings that didn't reappear — but only for boards we are sure we
  // read in full this run (see `companiesSafeToRetire`). Skip entirely on a
  // capped/test scan, which is partial.
  let deactivated = 0;
  let unconfirmed = 0;
  let confirmed = 0;
  if (!opts.limitPortals) {
    const scannedOkCompanies = companiesSafeToRetire(results, browserResults);
    deactivated = await deactivatePostingsNotSeenSince(scanStartedAt, scannedOkCompanies);

    // Then the postings of the boards that couldn't be read in full: one that no scan has listed for
    // a day is closed too, so a board that refuses every read doesn't keep its jobs open for ever.
    // Not one its board says is open: a long board is read only so far.
    const names = new Set(companies.map((c) => c.name));
    const unlisted = await closeUnconfirmedPostings(scanStartedAt, (postings) =>
      askBoards(postings, names),
    );
    if (unlisted === null) {
      log.warn(
        "⚠️  This scan listed less than half of the open jobs, so none were closed for going unconfirmed.",
      );
    } else {
      unconfirmed = unlisted.closed;
      confirmed = unlisted.stillOpen;
    }
  }

  // ── JD prefetch: cache job-description text once globally, so per-user
  // evaluate no longer has to re-scrape the same posting (src/lib/jd.ts is
  // the same extractor evaluate.ts uses). Best-effort — a problem here must
  // never fail the scan itself; evaluate still falls back to a live fetch.
  let jdFetched = 0;
  let jdFailed = 0;
  if (opts.fetchJD ?? true) {
    // A robot check or an error page cached before the check knew it is read again, and so is a
    // careers page cached as the description of several jobs.
    try {
      const forgotten =
        (await dropCachedJDs(JD_CHECK_CHARS, (jd) => checkJdReadable(jd).ok)) +
        (await dropSharedJDs());
      if (forgotten > 0) {
        log.info(`   🧹 Dropped ${forgotten} cached page(s) that weren't job descriptions.`);
      }
    } catch (err) {
      log.warn(`⚠️  Checking the cached job descriptions failed: ${(err as Error).message}`);
    }
    // Most boards give the text of all their jobs at once; what is left needs a page each.
    try {
      const { saved, failedBoards } = await readListedDescriptions(
        await getPostingsNeedingJD(),
        jobs,
        fillPostingJDs,
      );
      jdFetched += saved;
      if (saved > 0) log.info(`   📄 ${saved} description(s) came with the boards' job lists.`);
      if (failedBoards > 0) {
        log.warn(
          `⚠️  ${failedBoards} board(s) didn't give their descriptions; the next scan asks again.`,
        );
      }
    } catch (err) {
      log.warn(`⚠️  Reading descriptions from the boards' lists failed: ${(err as Error).message}`);
    }
    try {
      const read = await readDescriptions(
        await getPostingsNeedingJD(new Date(Date.now() - PAGE_RETRY_MS)),
        {
          boards: opts.jdBoardLimit ?? 1000,
          pages: opts.jdLimit ?? 100,
          pagesAtOnce: opts.jdConcurrency ?? 6,
        },
      );
      jdFetched += read.fetched;
      jdFailed += read.failed;
    } catch (err) {
      log.warn(`⚠️  JD prefetch pass failed: ${(err as Error).message}`);
    }
  }

  // ── Listing trust: rate every active posting once the corpus is up to date
  // (saved, closed, JDs cached). It reads the whole corpus, so it also runs on
  // capped scans. Best-effort — a failure is logged and the scan still finishes.
  let trustAssessed = 0;
  let trustNote = "";
  try {
    const trust = await refreshPostingTrust(new Date());
    trustAssessed = trust.assessed;
    const { high, medium, low } = trust.levels;
    trustNote =
      ` (${trust.changed} changed, ${trust.backfilled} newly grouped; ` +
      `${high} high · ${medium} medium · ${low} low)`;
  } catch (err) {
    log.warn(`⚠️  Listing trust pass failed: ${(err as Error).message}`);
  }

  const stats: GlobalScanStats = {
    portals: companies.length,
    structuredOk,
    failed: all.filter((r) => r.error).length,
    fetched: jobs.length,
    upserted,
    deactivated,
    unconfirmed,
    confirmed,
    jdFetched,
    jdFailed,
    trustAssessed,
    seconds: Number(((Date.now() - t0) / 1000).toFixed(1)),
  };

  log.step(
    `✅ Global scan done in ${stats.seconds}s — ${stats.fetched} postings fetched, ` +
      `${stats.upserted} upserted, ${stats.deactivated} retired, ` +
      `${stats.unconfirmed} closed unconfirmed for a day, ` +
      `${stats.confirmed} kept as their board still has them, ${stats.failed} board(s) failed, ` +
      `${stats.jdFetched} JD(s) cached, ${stats.jdFailed} JD fetch(es) failed, ` +
      `${stats.trustAssessed} listing(s) rated${trustNote}`,
  );
  return stats;
}
