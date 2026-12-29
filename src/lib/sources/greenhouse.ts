import type { Company } from "../../types.js";
import { decodeEntities, htmlToText } from "../html-text.js";
import { fetchJson } from "./http.js";
import {
  arr,
  describedJob,
  parsePublishDate,
  plainText,
  postingReader,
  rec,
  slugMatch,
} from "./shared.js";
import type { BoardJobs, JobSource } from "./types.js";

/**
 * Keys of boards on Greenhouse's EU host start with this: "eu:acme". The prefix only keeps an EU board's
 * key apart from a US board of the same name. Both are read through the US API host, which serves EU
 * boards too: Greenhouse has no EU API host (boards-api.eu.greenhouse.io has no DNS record).
 */
const EU_PREFIX = "eu:";

/**
 * Read the jobs of a Greenhouse board from its API URL. A job that can't be read is skipped
 * and the read is then not complete (see postingReader).
 */
export async function fetchGreenhouseJobs(apiUrl: string, company: Company): Promise<BoardJobs> {
  // The shape varies per provider; we defensively access optional fields.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await fetchJson(apiUrl)) as any;
  const read = postingReader();
  for (const job of data.jobs || []) {
    read.add(() => ({
      company: company.name,
      title: job.title,
      url: job.absolute_url || job.url,
      // A location that isn't text reads as empty: the job is kept, its location unknown.
      location: plainText(job.location?.name),
      source: apiUrl,
      postedAt: parsePublishDate(job.first_published),
    }));
  }
  return read.done();
}

/** A Greenhouse board's API address, as a posting keeps it in `source`. */
const BOARD_API = /^https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/([A-Za-z0-9_-]+)\/jobs$/;

/**
 * Where Greenhouse's API gives one job's details, or null when the posting didn't come from a
 * Greenhouse board or its link doesn't hold the job's id. The id is the `gh_jid` every link to an
 * employer's own careers page carries, or the number after `/jobs/` on Greenhouse's own pages.
 */
export function greenhouseJobApiUrl(source: string, jobUrl: string): string | null {
  const board = BOARD_API.exec(source)?.[1];
  if (!board) return null;
  let link: URL;
  try {
    link = new URL(jobUrl);
  } catch {
    return null;
  }
  const fromQuery = link.searchParams.get("gh_jid") ?? "";
  const onGreenhouse = /(?:^|\.)greenhouse\.io$/i.test(link.hostname)
    ? /\/jobs\/(\d+)(?:\/|$)/.exec(link.pathname)?.[1]
    : undefined;
  const id = /^\d+$/.test(fromQuery) ? fromQuery : onGreenhouse;
  return id ? `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}` : null;
}

/** The description in one job of an API answer; undefined when it holds no text. */
function descriptionIn(job: Record<string, unknown>): string | undefined {
  // The API gives the HTML with its own markup escaped: "&lt;p&gt;".
  const text = htmlToText(decodeEntities(plainText(job.content)));
  return describedJob(job.title, rec(job.location).name, text);
}

/**
 * The descriptions of a board's jobs, by the jobs' links, read with one request for the whole
 * board. Only the jobs in `urls` that have a text are in it; none is when `source` isn't a
 * Greenhouse board's address. Throws what `fetchJson` throws.
 */
export async function fetchGreenhouseBoardDescriptions(
  source: string,
  urls: ReadonlySet<string>,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (!BOARD_API.test(source)) return found;
  for (const entry of arr(rec(await fetchJson(`${source}?content=true`)).jobs)) {
    const job = rec(entry);
    // The link as `fetchGreenhouseJobs` stores it.
    const url = plainText(job.absolute_url || job.url);
    const text = urls.has(url) ? descriptionIn(job) : undefined;
    if (text !== undefined) found.set(url, text);
  }
  return found;
}

/**
 * A job's description as Greenhouse's API gives it: the title, the place, then the text. Many
 * employers link a Greenhouse job to their own careers site, which shows a browser without a
 * person behind it a robot check, or an empty page that fills in later. The API has the same text
 * and asks nothing.
 *
 * Null when the posting can't be asked for (`greenhouseJobApiUrl`) or the answer holds no text.
 * Throws what `fetchJson` throws: a job that was taken down answers 404.
 */
export async function fetchGreenhouseDescription(
  source: string,
  jobUrl: string,
): Promise<string | null> {
  const apiUrl = greenhouseJobApiUrl(source, jobUrl);
  if (!apiUrl) return null;
  return descriptionIn(rec(await fetchJson(apiUrl))) ?? null;
}

export const greenhouse: JobSource = {
  id: "greenhouse",
  slugFrom(url) {
    const eu = slugMatch(url, /(?:boards|job-boards)\.eu\.greenhouse\.io\/([^/?#"\s]+)/i);
    if (eu !== null) return `${EU_PREFIX}${eu}`;
    return slugMatch(url, /(?:boards|job-boards)\.greenhouse\.io\/([^/?#"\s]+)/i);
  },
  apiUrl(slug) {
    const board = slug.startsWith(EU_PREFIX) ? slug.slice(EU_PREFIX.length) : slug;
    return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs`;
  },
  fetchJobs: (slug, company) => fetchGreenhouseJobs(greenhouse.apiUrl(slug), company),
};
