import type { Job } from "../../types.js";
import { fetchJson } from "./http.js";
import {
  boardLocation,
  placeCountry,
  isSafeBoardKey,
  joinDistinct,
  arr,
  parsePublishDate,
  postingReader,
  rec,
  slugMatch,
  str,
  type BoardPlace,
} from "./shared.js";
import type { JobSource } from "./types.js";

/** Hosts on workable.com that are never an employer's own board. */
const NOT_AN_ACCOUNT: ReadonlySet<string> = new Set([
  "www",
  "apply",
  "api",
  "help",
  "resources",
  "jobs",
]);

/** The places a job names: its visible locations, else the one city, state and country it carries. */
function placesOf(job: Record<string, unknown>): BoardPlace[] {
  const listed: BoardPlace[] = arr(job.locations)
    .map(rec)
    .filter((entry) => entry.hidden !== true)
    .map((entry) => ({
      text: joinDistinct([entry.city, entry.region]),
      country: entry.countryCode,
      countryName: entry.country,
    }))
    .filter((place) => place.text !== "" || placeCountry(place) !== null);
  if (listed.length > 0) return listed;
  return [{ text: joinDistinct([job.city, job.state]), countryName: job.country }];
}

export const workable: JobSource = {
  id: "workable",
  slugFrom(url) {
    // apply.workable.com/<account>[/j/<shortcode>]
    const path = slugMatch(url, /(?:^|\/\/)apply\.workable\.com\/([^/?#"\s]+)/i);
    if (path !== null) {
      const lower = path.toLowerCase();
      return isSafeBoardKey(path) && lower !== "api" && lower !== "j" ? path : null;
    }
    // <account>.workable.com: a host is not case-sensitive, so its account is read in lower case.
    const host = slugMatch(
      url,
      /(?:^|\/\/)([^/.?#"\s]+)\.workable\.com(?:[/?#:]|$)/i,
    )?.toLowerCase();
    return host !== undefined && isSafeBoardKey(host) && !NOT_AN_ACCOUNT.has(host) ? host : null;
  },
  apiUrl: (account) => `https://apply.workable.com/api/v1/widget/accounts/${account}`,
  /**
   * One call, no paging. A job that can't be read is skipped (see postingReader) and the read is
   * then not complete. A body with no `jobs` list is an error, never an empty board. A job open in
   * several cities is listed once per city, under one link: see mergeCities.
   */
  async fetchJobs(account, company) {
    const source = workable.apiUrl(account);
    const body = rec(await fetchJson(source));
    if (!Array.isArray(body.jobs)) throw new Error("unexpected Workable response");
    const read = postingReader();
    for (const item of body.jobs) read.add(() => toJob(item, account, company.name, source));
    const { jobs, complete } = read.done();
    return { jobs: mergeCities(jobs), complete };
  },
};

/**
 * One job per link, with every place its rows name. A posting is stored by its link, so rows left
 * apart would overwrite each other and only the last city would be kept. Each place keeps its own
 * remote flag, and the earliest publish date stands, so an old job never looks new.
 */
function mergeCities(jobs: readonly Job[]): Job[] {
  const byUrl = new Map<string, Job>();
  for (const job of jobs) {
    const first = byUrl.get(job.url);
    if (first === undefined) {
      byUrl.set(job.url, job);
      continue;
    }
    const dates = [first.postedAt, job.postedAt].filter((date) => date instanceof Date);
    byUrl.set(job.url, {
      ...first,
      title: first.title || job.title,
      location: joinDistinct(
        [first.location, job.location].flatMap((text) => (text ?? "").split("; ")),
        "; ",
      ),
      postedAt: dates.sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
    });
  }
  return [...byUrl.values()];
}

/** One job as a Job. One with no title is kept (the title is ""); one with no link is skipped by postingReader. */
function toJob(item: unknown, account: string, company: string, source: string): Job {
  const job = rec(item);
  const shortcode = str(job.shortcode);
  return {
    company,
    title: str(job.title),
    // The careers-page form, as postings stored from the browser scan have it.
    url:
      shortcode !== ""
        ? `https://apply.workable.com/${account}/j/${encodeURIComponent(shortcode)}/`
        : str(job.url) || str(job.application_url),
    location: boardLocation(placesOf(job), job.telecommuting === true ? "remote" : null),
    source,
    postedAt: parsePublishDate(job.published_on),
  };
}
