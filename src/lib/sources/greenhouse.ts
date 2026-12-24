import type { Company } from "../../types.js";
import { fetchJson } from "./http.js";
import { parsePublishDate, plainText, postingReader, slugMatch } from "./shared.js";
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
