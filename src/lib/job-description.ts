/**
 * Reading a job's description: from the board the posting was found on when it gives one, else
 * from the job's own page in a browser.
 *
 * The page is the fallback because it is where reading fails: an employer's careers site may show
 * a browser with nobody behind it a robot check, a cookie banner, or an empty page that fills in
 * later. A board's API has the text itself.
 */
import type { Browser } from "playwright";

import { checkJdReadable, fetchJD, MAX_JD_CHARS } from "./jd.js";
import { fetchGreenhouseDescription } from "./sources/greenhouse.js";

/** What of a posting says where its description can be read. */
export interface DescribedPosting {
  url: string;
  /** The board address the scan found it on; missing for a job added by hand. */
  source?: string | null;
}

/**
 * The description from the posting's board, without opening its page, cut to what a prompt takes.
 * Null when the posting didn't come from a board that gives one (Greenhouse is the one that is
 * asked), the board has no text for it, or the request failed: the page is then the way to read it.
 */
export async function boardDescription(posting: DescribedPosting): Promise<string | null> {
  if (!posting.source) return null;
  try {
    const text = await fetchGreenhouseDescription(posting.source, posting.url);
    return text === null ? null : text.slice(0, MAX_JD_CHARS);
  } catch {
    return null;
  }
}

/**
 * Read a job's description. The board's text is used when it reads as a description
 * (`checkJdReadable`); otherwise the job's page is opened, and what comes back is `fetchJD`'s:
 * the page's text, or a `(...)` sentinel saying why there is none.
 */
export async function readJobDescription(
  browser: Browser,
  posting: DescribedPosting,
): Promise<string> {
  const fromBoard = await boardDescription(posting);
  if (fromBoard !== null && checkJdReadable(fromBoard).ok) return fromBoard;
  return fetchJD(browser, posting.url);
}
