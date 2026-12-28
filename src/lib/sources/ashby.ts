import { fetchJson } from "./http.js";
import {
  boardLocation,
  describedJob,
  parsePublishDate,
  plainText,
  postingReader,
  slugMatch,
} from "./shared.js";
import type { JobSource } from "./types.js";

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
        // A location that isn't text reads as empty: the job is kept, its location unknown. The
        // remote flag counts only for a fully remote job: Ashby's `isRemote` is true for hybrid too.
        location: boardLocation(
          [
            {
              text: plainText(job.location) || plainText(job.locationName),
              countryName: job.address?.postalAddress?.addressCountry,
            },
          ],
          job.workplaceType === "Remote",
        ),
        source,
        postedAt: parsePublishDate(job.publishedAt),
        description: describedJob(job.title, job.location, plainText(job.descriptionPlain)),
      }));
    }
    return read.done();
  },
};
