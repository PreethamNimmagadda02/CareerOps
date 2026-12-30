import { fetchJson } from "./http.js";
import {
  boardLocation,
  boardSetup,
  describedJob,
  parsePublishDate,
  plainText,
  postingReader,
  slugMatch,
} from "./shared.js";
import type { JobSource } from "./types.js";

const BOARD_API = /^https:\/\/api\.ashbyhq\.com\/posting-api\/job-board\/[^/?#]+$/;
const JOB_LINK = /^https:\/\/jobs\.ashbyhq\.com\/[^/?#]+\/[0-9a-f-]{36}$/i;

/**
 * Whether `jobUrl` is the page of a job on the Ashby board `source`. That page answers 404 once the
 * job is closed. (Ashby's API doesn't tell: its list can keep a closed job.)
 */
export function isAshbyJobPage(source: string, jobUrl: string): boolean {
  return BOARD_API.test(source) && JOB_LINK.test(jobUrl);
}

export const ashby: JobSource = {
  id: "ashby",
  slugFrom: (url) => slugMatch(url, /jobs\.ashbyhq\.com\/([^/?#"\s]+)/i),
  apiUrl: (slug) => `https://api.ashbyhq.com/posting-api/job-board/${slug}`,
  /** A job that can't be read is skipped, and the read is then not complete (see postingReader). */
  async fetchJobs(slug, company) {
    const source = ashby.apiUrl(slug);
    // The shape varies per provider; we defensively access optional fields.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await fetchJson(source)) as any;
    const read = postingReader();
    for (const job of data.jobs || []) {
      read.add(() => ({
        company: company.name,
        title: job.title,
        // No link and no id leaves no URL, and a posting without one can't be stored.
        url: job.jobUrl || job.applyUrl || (job.id ? `${company.careers_url}/${job.id}` : ""),
        // A location that isn't text reads as empty: the job is kept, its location unknown.
        // `isRemote` isn't read: it is true for hybrid jobs too.
        location: boardLocation(
          [
            {
              text: plainText(job.location) || plainText(job.locationName),
              countryName: job.address?.postalAddress?.addressCountry,
            },
          ],
          boardSetup(job.workplaceType),
        ),
        source,
        postedAt: parsePublishDate(job.publishedAt),
        description: describedJob(job.title, job.location, plainText(job.descriptionPlain)),
      }));
    }
    return read.done();
  },
};
