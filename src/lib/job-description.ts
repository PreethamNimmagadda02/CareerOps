/**
 * Reading a job's description: from the board the posting was found on when it gives one, else
 * from the job's own page in a browser.
 *
 * The page is the fallback because it is where reading fails: an employer's careers site may show
 * a browser with nobody behind it a robot check, a cookie banner, or an empty page that fills in
 * later. A board's API has the text itself.
 */
import type { Browser } from "playwright";

import { mapLimit } from "./concurrency.js";
import { checkJdReadable, fetchJD, MAX_JD_CHARS } from "./jd.js";
import {
  fetchGreenhouseBoardDescriptions,
  fetchGreenhouseDescription,
  greenhouseJobApiUrl,
} from "./sources/greenhouse.js";
import {
  fetchSmartRecruitersDescription,
  smartRecruitersJobApiUrl,
} from "./sources/smartrecruiters.js";
import { fetchWorkdayDescription, workdayJobApiUrl } from "./sources/workday.js";
import type { Job } from "../types.js";

/** What of a posting says where its description can be read. */
export interface DescribedPosting {
  url: string;
  /** The board address the scan found it on; missing for a job added by hand. */
  source?: string | null;
}

/** Whether the posting's board can be asked for its description (`boardDescription`). */
export function boardGivesDescription({ source, url }: DescribedPosting): boolean {
  if (!source) return false;
  return [greenhouseJobApiUrl, smartRecruitersJobApiUrl, workdayJobApiUrl].some(
    (apiUrl) => apiUrl(source, url) !== null,
  );
}

/**
 * The description from the posting's board, without opening its page, cut to what a prompt takes.
 * Null when the posting didn't come from a board that gives one (Greenhouse, SmartRecruiters
 * and Workday are asked), the board has no text for it, or the request failed: the page is then the
 * way to read it.
 */
export async function boardDescription(posting: DescribedPosting): Promise<string | null> {
  const { source, url } = posting;
  if (!source) return null;
  try {
    const text =
      (await fetchGreenhouseDescription(source, url)) ??
      (await fetchSmartRecruitersDescription(source, url)) ??
      (await fetchWorkdayDescription(source, url));
    return text === null ? null : text.slice(0, MAX_JD_CHARS);
  } catch {
    return null;
  }
}

/**
 * Read a job's description. The board's text is used when it reads as a description
 * (`checkJdReadable`); otherwise the job's page is opened, and what comes back is `fetchJD`'s:
 * the page's text, or a `(...)` sentinel saying why there is none. `browser` is called only then:
 * one takes seconds to start.
 */
export async function readJobDescription(
  browser: () => Promise<Browser>,
  posting: DescribedPosting,
): Promise<string> {
  const fromBoard = await boardDescription(posting);
  if (fromBoard !== null && checkJdReadable(fromBoard).ok) return fromBoard;
  return fetchJD(await browser(), posting.url);
}

/** Boards asked for all their descriptions at the same time. */
const BOARDS_AT_ONCE = 6;

/** The texts that read as a description, cut to what a prompt takes. */
function usable(texts: ReadonlyMap<string, string>): Map<string, string> {
  return new Map(
    [...texts]
      .map(([url, text]) => [url, text.slice(0, MAX_JD_CHARS)] as const)
      .filter(([, text]) => checkJdReadable(text).ok),
  );
}

/**
 * Save the descriptions that boards give for all their jobs at once, so no job needs a request or
 * a page of its own: Ashby and Lever send them in the job list, which the scan has just read
 * (`scanned`), and Greenhouse gives a whole board's in one more request.
 *
 * `missing` are the postings without a description, and only theirs are saved. `save` is called
 * once for the scanned jobs and once per Greenhouse board, so the texts of all boards are never in
 * memory together; it returns how many it stored. A board that can't be read is counted and the
 * rest go on: its postings are still missing, to be read one at a time.
 */
export async function readListedDescriptions(
  missing: readonly DescribedPosting[],
  scanned: readonly Job[],
  save: (texts: ReadonlyMap<string, string>) => Promise<number>,
): Promise<{ saved: number; failedBoards: number }> {
  const wanted = new Set(missing.map(({ url }) => url));
  const listed = new Map<string, string>();
  for (const { url, description } of scanned) {
    if (description && wanted.has(url)) listed.set(url, description);
  }
  let saved = await save(usable(listed));
  let failedBoards = 0;

  const boards = new Map<string, Set<string>>();
  for (const { url, source } of missing) {
    if (!source || listed.has(url)) continue;
    boards.set(source, (boards.get(source) ?? new Set()).add(url));
  }
  await mapLimit([...boards], BOARDS_AT_ONCE, async ([source, urls]) => {
    let texts: Map<string, string>;
    try {
      texts = await fetchGreenhouseBoardDescriptions(source, urls);
    } catch {
      failedBoards += 1;
      return;
    }
    const stored = await save(usable(texts));
    saved += stored;
  });
  return { saved, failedBoards };
}
