import type { Job } from "../../types.js";
import { fetchJson } from "./http.js";
import {
  boardLocation,
  countryCodeOf,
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

/** An account that is safe to put in a URL path: no dots, slashes or leading dash. */
const ACCOUNT = /^[A-Za-z0-9][\w-]*$/;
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
      country: countryCodeOf(entry.countryCode) ?? entry.country,
    }))
    .filter((place) => place.text !== "" || countryCodeOf(place.country) !== null);
  if (listed.length > 0) return listed;
  return [{ text: joinDistinct([job.city, job.state]), country: job.country }];
}

export const workable: JobSource = {
  id: "workable",
  slugFrom(url) {
    // apply.workable.com/<account>[/j/<shortcode>]
    const path = slugMatch(url, /(?:^|\/\/)apply\.workable\.com\/([^/?#"\s]+)/i);
    if (path !== null) {
      const lower = path.toLowerCase();
      return ACCOUNT.test(path) && lower !== "api" && lower !== "j" ? path : null;
    }
    // <account>.workable.com: a host is not case-sensitive, so its account is read in lower case.
    const host = slugMatch(
      url,
      /(?:^|\/\/)([^/.?#"\s]+)\.workable\.com(?:[/?#:]|$)/i,
    )?.toLowerCase();
    return host !== undefined && ACCOUNT.test(host) && !NOT_AN_ACCOUNT.has(host) ? host : null;
  },
  apiUrl: (account) => `https://apply.workable.com/api/v1/widget/accounts/${account}`,
  /**
   * One call, no paging. A job that can't be read is skipped (see postingReader) and the read is
   * then not complete. A body with no `jobs` list is an error, never an empty board.
   */
  async fetchJobs(account, company) {
    const source = workable.apiUrl(account);
    const body = rec(await fetchJson(source));
    if (!Array.isArray(body.jobs)) throw new Error("unexpected Workable response");
    const read = postingReader();
    for (const item of body.jobs) read.add(() => toJob(item, account, company.name, source));
    return read.done();
  },
};

/** One job as a Job. Throws for one with no title; one with no link is skipped. */
function toJob(item: unknown, account: string, company: string, source: string): Job {
  const job = rec(item);
  const title = str(job.title);
  if (title === "") throw new Error("job has no title");
  const shortcode = str(job.shortcode);
  return {
    company,
    title,
    // The careers-page form, as postings stored from the browser scan have it.
    url:
      shortcode !== ""
        ? `https://apply.workable.com/${account}/j/${encodeURIComponent(shortcode)}/`
        : str(job.url) || str(job.application_url),
    location: boardLocation(placesOf(job), job.telecommuting === true),
    source,
    postedAt: parsePublishDate(job.published_on),
  };
}
