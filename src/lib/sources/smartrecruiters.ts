import type { Job } from "../../types.js";
import { placeInfo } from "../geo/places.js";
import { SUBDIVISIONS } from "../geo/subdivisions.js";
import { htmlToText } from "../html-text.js";
import { fetchJson } from "./http.js";
import {
  arr,
  boardLocation,
  countryCodeOf,
  describedJob,
  isSafeBoardKey,
  joinDistinct,
  parsePublishDate,
  plainText,
  postingReader,
  rec,
  slugMatch,
  str,
} from "./shared.js";
import type { JobSource } from "./types.js";

/** Postings asked for in one request, and so the step between two pages. */
export const SMARTRECRUITERS_PAGE_SIZE = 100;
/** Most pages one scan reads. A board with more left is read only in part. */
export const SMARTRECRUITERS_MAX_PAGES = 10;

/** First path segments of jobs.smartrecruiters.com that are not a company: the API and the apply app. */
const NOT_A_COMPANY: ReadonlySet<string> = new Set(["api", "oneclick-ui"]);

/** One page of SmartRecruiters postings, read as it comes: nothing about it is trusted. */
function readPage(body: unknown): { items: unknown[]; totalFound: number | null } {
  const page = rec(body);
  if (!Array.isArray(page.content)) throw new Error("unexpected SmartRecruiters response");
  const total = page.totalFound;
  return {
    items: arr(page.content),
    totalFound: typeof total === "number" && Number.isFinite(total) ? total : null,
  };
}

export const smartrecruiters: JobSource = {
  id: "smartrecruiters",
  slugFrom(url) {
    const key = slugMatch(url, /(?:^|\/\/)(?:careers|jobs)\.smartrecruiters\.com\/([^/?#"\s]+)/i);
    return key !== null && isSafeBoardKey(key) && !NOT_A_COMPANY.has(key.toLowerCase())
      ? key
      : null;
  },
  apiUrl: (id) => `https://api.smartrecruiters.com/v1/companies/${id}/postings`,
  /**
   * Pages are read one at a time. A posting that can't be read is skipped (see postingReader).
   * That, a read that stops at SMARTRECRUITERS_MAX_PAGES with postings left, and an empty page
   * before the board's own total all leave the read not complete. A page of the wrong shape is
   * an error, never an empty board.
   */
  async fetchJobs(id, company) {
    const source = smartrecruiters.apiUrl(id);
    const read = postingReader();
    let cutOff = false;
    for (let page = 0; page < SMARTRECRUITERS_MAX_PAGES; page += 1) {
      const offset = page * SMARTRECRUITERS_PAGE_SIZE;
      const { items, totalFound } = readPage(
        await fetchJson(`${source}?limit=${SMARTRECRUITERS_PAGE_SIZE}&offset=${offset}`),
      );
      for (const item of items) read.add(() => toJob(item, id, company.name, source));
      if (items.length === 0) {
        // An empty page before the board's own total means postings are missing from this read.
        cutOff = totalFound !== null && offset < totalFound;
        break;
      }
      // An unknown total is read on to an empty page, so it never ends a read early.
      if (totalFound !== null && offset + SMARTRECRUITERS_PAGE_SIZE >= totalFound) break;
      if (page === SMARTRECRUITERS_MAX_PAGES - 1) cutOff = true;
    }
    const { jobs, complete } = read.done();
    return { jobs, complete: complete && !cutOff };
  },
};

/** A region written as a code or with one: "NH", "NSW", "MI - Milan", "Lombardia(MI)". */
const REGION_CODE = /(?<![\p{L}\p{N}])[A-Z]{1,3}(?![\p{L}\p{N}])/u;

/** True when the text names `country` and no other. */
function readsAsOnly(text: string, country: string): boolean {
  const { countries } = placeInfo(text);
  return countries.length === 1 && countries[0] === country;
}

/**
 * Where a posting is, as text. The board writes a region as its own country codes it, and some of
 * those codes are places elsewhere: "Amsterdam, NH, Netherlands" is not in New Hampshire, nor
 * "Roorkee, UK, India" in the UK. The board's country field settles it: a code that brings in
 * another country is written as the region's name when it is one of that country's ("Tiruppur, TN,
 * India" → "Tiruppur, Tamil Nadu, India"), else left out. A region that causes no doubt stays as it
 * is. Empty parts of the board's full location ("Madrid, , Spain") are dropped.
 */
function placeText(location: Record<string, unknown>): string {
  const full = str(location.fullLocation)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const write = (region: string): string =>
    full.length > 0
      ? full.flatMap((part) => (part === code ? (region ? [region] : []) : [part])).join(", ")
      : joinDistinct([location.city, region]);

  const code = str(location.region);
  const country = countryCodeOf(location.country);
  const written = write(code);
  if (country === null || !REGION_CODE.test(code)) return written;
  // With no full location the country isn't in the text yet, so read it as boardLocation would.
  const settled = (text: string): boolean =>
    readsAsOnly(boardLocation([{ text, country }], null), country);
  if (settled(written)) return written;
  const own = SUBDIVISIONS.find(
    (record) => record.country === country && record.codes.includes(code),
  );
  const candidates = [...(own?.names[0] ? [write(own.names[0])] : []), write("")];
  return candidates.find(settled) ?? written;
}

/** One posting as a Job. One with no title is kept (the title is ""); one with no id has no link, and postingReader skips it. */
function toJob(item: unknown, id: string, company: string, source: string): Job {
  const posting = rec(item);
  const postingId = str(posting.id);
  const location = rec(posting.location);
  return {
    company,
    title: str(posting.name),
    url:
      postingId === ""
        ? ""
        : `https://jobs.smartrecruiters.com/${id}/${encodeURIComponent(postingId)}`,
    location: boardLocation(
      [{ text: placeText(location), country: location.country }],
      // A hybrid job may have both flags on.
      location.hybrid === true ? "hybrid" : location.remote === true ? "remote" : null,
    ),
    source,
    postedAt: parsePublishDate(posting.releasedDate),
  };
}

/** The address a board's jobs are read from, as `apiUrl` makes it, and a job's link, as `toJob` does. */
const BOARD_API = /^https:\/\/api\.smartrecruiters\.com\/v1\/companies\/([^/?#]+)\/postings$/;
const JOB_LINK = /^https:\/\/jobs\.smartrecruiters\.com\/([^/?#]+)\/([^/?#]+)$/;

/** The parts of a job's text, in the order they matter: a long text is cut at its end. */
const SECTIONS = [
  "jobDescription",
  "qualifications",
  "additionalInformation",
  "companyDescription",
];

/** Where SmartRecruiters gives one job, or null when `jobUrl` isn't a job on the board `source`. */
export function smartRecruitersJobApiUrl(source: string, jobUrl: string): string | null {
  const board = BOARD_API.exec(source)?.[1];
  const link = JOB_LINK.exec(jobUrl);
  if (board === undefined || link === null || link[1] !== board) return null;
  return `${source}/${link[2]}`;
}

/**
 * One job from SmartRecruiters: whether it is still open, and its description (title, place, then
 * text; null when it has no text). It is one small request, where the job's page has to be opened
 * in a browser.
 *
 * Null when `source` isn't a SmartRecruiters board or `jobUrl` isn't a job on it. Throws what
 * `fetchJson` throws. A job that was taken down either answers 404 or is still there with
 * `active` false.
 */
export async function fetchSmartRecruitersJob(
  source: string,
  jobUrl: string,
): Promise<{ active: boolean; description: string | null } | null> {
  const apiUrl = smartRecruitersJobApiUrl(source, jobUrl);
  if (apiUrl === null) return null;
  const job = rec(await fetchJson(apiUrl));
  const sections = rec(rec(job.jobAd).sections);
  const text = SECTIONS.flatMap((name) => {
    const section = rec(sections[name]);
    const body = htmlToText(plainText(section.text)).trim();
    return body ? [[plainText(section.title), body].filter(Boolean).join("\n")] : [];
  }).join("\n\n");
  return {
    active: job.active !== false,
    description: describedJob(job.name, rec(job.location).fullLocation, text) ?? null,
  };
}

/** The description alone (`fetchSmartRecruitersJob`), of a job that was taken down too. */
export async function fetchSmartRecruitersDescription(
  source: string,
  jobUrl: string,
): Promise<string | null> {
  return (await fetchSmartRecruitersJob(source, jobUrl))?.description ?? null;
}
