import type { Job } from "../../types.js";
import { htmlToText } from "../html-text.js";
import { fetchJson } from "./http.js";
import {
  boardLocation,
  describedJob,
  isSafeBoardKey,
  plainText,
  postingReader,
  rec,
  safeDecode,
  str,
} from "./shared.js";
import type { JobSource } from "./types.js";

/** Postings asked for in one request, and so the step between two pages. */
export const WORKDAY_PAGE_SIZE = 20;
/** Most pages one scan reads. A board with more left is read only in part. */
export const WORKDAY_MAX_PAGES = 50;

const DAY_MS = 86_400_000;

/** The start of a careers URL: the tenant and the data center (wd1, wd3, wd5...) of a Workday host. No port, no user. */
const CAREERS_HOST = /^(?:https?:\/\/)?([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com(?=[/?#]|$)/i;
/** A first path segment that is a locale ("en-US", "fr", "zh-Hans"), not a site. */
const LOCALE = /^[a-z]{2}(?:-[A-Za-z]{2,4})?$/;
/** First path segments after the host that are pages of the career site, not a site. */
const NOT_A_SITE: ReadonlySet<string> = new Set(["job", "details", "wday", "login"]);
/** A board key: <tenant>.<wdN>/<site>. */
const BOARD_KEY = /^([a-z0-9-]+)\.(wd\d+)\/([\w-]+)$/;
/**
 * A path on the board's own host: one "/" first (not "//", which names another host), then no
 * whitespace, "?", "#", "\" or control character. Something after the "/" is required.
 */
const PLAIN_PATH = /^\/(?!\/)[^\s?#\\\p{Cc}]+$/u;
const LOCATION_COUNT = /^\d+\s+locations?$/i;
const POSTED_ON = /^posted\s+(?:(today)|(yesterday)|(\d{1,4})\s+days?\s+ago)$/i;
const LOCATION_IN_PATH = /\/job\/([^/]+)/;

/** The board a key names, or null when it isn't one of the keys slugFrom makes. */
function parseKey(key: string): { host: string; tenant: string; site: string } | null {
  const match = BOARD_KEY.exec(key);
  if (match === null) return null;
  const [, tenant, dataCenter, site] = match;
  if (!isSafeBoardKey(tenant) || !isSafeBoardKey(site)) return null;
  return { host: `${tenant}.${dataCenter}.myworkdayjobs.com`, tenant, site };
}

/** The key of the board a careers or job URL belongs to, or null. */
function keyFrom(url: string): string | null {
  const text = url.trim();
  const host = CAREERS_HOST.exec(text);
  if (host === null) return null;
  const path = text.slice(host[0].length).split(/[?#]/, 1)[0];
  // The path starts with "/" (or is empty); the first segment is a locale or the site.
  const [first = "", second] = path.split("/").slice(1);
  const site = safeDecode(LOCALE.test(first) ? (second ?? "") : first);
  if (NOT_A_SITE.has(site.toLowerCase())) return null;
  const tenant = host[1].toLowerCase();
  if (!isSafeBoardKey(tenant) || !isSafeBoardKey(site)) return null;
  return `${tenant}.${host[2].toLowerCase()}/${site}`;
}

/**
 * When Workday says a posting was posted. "Posted Today" is now, "Posted Yesterday" a day before,
 * "Posted N Day(s) Ago" N days before (the date is read to the day, so the time of day is
 * now's). Anything else is null, "Posted 30+ Days Ago" and every other language included.
 */
export function workdayPostedOn(text: unknown, now: Date): Date | null {
  if (typeof text !== "string") return null;
  const match = POSTED_ON.exec(text.trim());
  if (match === null) return null;
  const days = match[1] !== undefined ? 0 : match[2] !== undefined ? 1 : Number(match[3]);
  const ms = now.getTime() - days * DAY_MS;
  return Number.isFinite(ms) ? new Date(ms) : null;
}

/**
 * A posting's place. Workday lists "2 Locations" for a posting with several; the posting's path
 * then names the first one ("/job/Sao-Paulo/..."), which is better than the count. Any other text
 * is the place as it is.
 */
export function workdayLocation(locationsText: string, externalPath: string): string {
  if (!LOCATION_COUNT.test(locationsText.trim())) return locationsText;
  const segment = LOCATION_IN_PATH.exec(externalPath)?.[1];
  const named = segment === undefined ? "" : str(safeDecode(segment).replace(/-/g, " "));
  return named === "" ? locationsText : named;
}

/** One page of Workday postings, read as it comes: nothing about it is trusted. */
function readPage(body: unknown): { items: unknown[]; total: number | null } {
  const page = rec(body);
  if (!Array.isArray(page.jobPostings)) throw new Error("unexpected Workday response");
  const total = page.total;
  return {
    items: page.jobPostings,
    // 0 and anything that isn't a count mean the board didn't say: later pages say 0 too.
    total: typeof total === "number" && Number.isFinite(total) && total > 0 ? total : null,
  };
}

export const workday: JobSource = {
  id: "workday",
  slugFrom: (url) => (typeof url === "string" ? keyFrom(url) : null),
  apiUrl(key) {
    const board = parseKey(key);
    if (board === null) throw new Error(`not a Workday board: ${key}`);
    return `https://${board.host}/wday/cxs/${board.tenant}/${board.site}/jobs`;
  },
  /**
   * Pages are read one at a time, each a POST of the job search. A posting that can't be read is
   * skipped (see postingReader). That, a read that stops at WORKDAY_MAX_PAGES with postings left,
   * and a short page (a page of fewer than 20, an empty one included) before the total the first
   * page gave all leave the read not complete. A page of the wrong shape is an error, never an
   * empty board.
   */
  async fetchJobs(key, company) {
    const board = parseKey(key);
    if (board === null) throw new Error(`not a Workday board: ${key}`);
    const source = workday.apiUrl(key);
    const siteUrl = `https://${board.host}/${board.site}`;
    const now = new Date();
    const read = postingReader();
    let total: number | null = null;
    let cutOff = false;
    for (let pageNumber = 0; pageNumber < WORKDAY_MAX_PAGES; pageNumber += 1) {
      const offset = pageNumber * WORKDAY_PAGE_SIZE;
      const page = readPage(
        await fetchJson(source, {
          json: { limit: WORKDAY_PAGE_SIZE, offset, searchText: "", appliedFacets: {} },
        }),
      );
      // Only the first page's total is trusted: later pages may say 0.
      if (pageNumber === 0) total = page.total;
      for (const item of page.items)
        read.add(() => toJob(item, siteUrl, company.name, source, now));
      if (page.items.length < WORKDAY_PAGE_SIZE) {
        // A short page ends the read. Before the board's own total, postings are missing from it.
        cutOff = total !== null && offset + page.items.length < total;
        break;
      }
      // An unknown total is read on to a short page, so it never ends a read early.
      if (total !== null && offset + WORKDAY_PAGE_SIZE >= total) break;
      if (pageNumber === WORKDAY_MAX_PAGES - 1) cutOff = true;
    }
    const { jobs, complete } = read.done();
    return { jobs, complete: complete && !cutOff };
  },
};

/** The posting's path when it is a plain path on the board's own host, else null. */
function plainPath(value: unknown): string | null {
  return typeof value === "string" && PLAIN_PATH.test(value) ? value : null;
}

/**
 * One posting as a Job. One with no title is kept (the title is ""); one with no plain path has no
 * link, and postingReader skips it. Workday already percent-encodes the path, so it is used as given.
 */
function toJob(item: unknown, siteUrl: string, company: string, source: string, now: Date): Job {
  const posting = rec(item);
  const path = plainPath(posting.externalPath);
  return {
    company,
    title: str(posting.title),
    url: path === null ? "" : `${siteUrl}${path}`,
    // Workday's list gives no country.
    location: boardLocation(
      [{ text: workdayLocation(str(posting.locationsText), path ?? "") }],
      false,
    ),
    source,
    postedAt: workdayPostedOn(posting.postedOn, now),
  };
}

/** The address a board's jobs are read from, as `apiUrl` makes it. */
const BOARD_API =
  /^https:\/\/([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/wday\/cxs\/\1\/([\w-]+)\/jobs$/;

/** Where Workday gives one job, or null when `jobUrl` isn't a job on the board `source`. */
export function workdayJobApiUrl(source: string, jobUrl: string): string | null {
  const board = BOARD_API.exec(source);
  if (board === null) return null;
  const [, tenant, dataCenter, site] = board;
  const siteUrl = `https://${tenant}.${dataCenter}.myworkdayjobs.com/${site}`;
  const path = jobUrl.startsWith(`${siteUrl}/`) ? plainPath(jobUrl.slice(siteUrl.length)) : null;
  return path === null ? null : `${source.slice(0, -"/jobs".length)}${path}`;
}

/**
 * One job's description from Workday: title, place, then text. It is one small request, where the
 * job's page is a whole app to load.
 *
 * Null when `source` isn't a Workday board, `jobUrl` isn't a job on it, or it has no text. Throws
 * what `fetchJson` throws: a job that was taken down answers 404.
 */
export async function fetchWorkdayDescription(
  source: string,
  jobUrl: string,
): Promise<string | null> {
  const apiUrl = workdayJobApiUrl(source, jobUrl);
  if (apiUrl === null) return null;
  const answer = rec(await fetchJson(apiUrl));
  const job = rec(answer.jobPostingInfo);
  return describedJob(job.title, job.location, htmlToText(plainText(job.jobDescription))) ?? null;
}
