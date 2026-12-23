import type { Job } from "../../types.js";
import { fetchJson } from "./http.js";
import { boardLocation, parsePublishDate, slugMatch } from "./shared.js";
import type { JobSource } from "./types.js";

export const ashby: JobSource = {
  id: "ashby",
  slugFrom: (url) => slugMatch(url, /jobs\.ashbyhq\.com\/([^/?#"\s]+)/i),
  apiUrl: (slug) => `https://api.ashbyhq.com/posting-api/job-board/${slug}`,
  /** A job that can't be read is skipped, and the read is then not complete. */
  async fetchJobs(slug, company) {
    const source = ashby.apiUrl(slug);
    // The shape varies per provider; we defensively access optional fields.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await fetchJson(source)) as any;
    const jobs: Job[] = [];
    let skipped = 0;
    for (const job of data.jobs || []) {
      try {
        jobs.push({
          company: company.name,
          title: job.title,
          url: job.jobUrl || job.applyUrl || `${company.careers_url}/${job.id || ""}`,
          // `.trim()` throws on a location that isn't text: that job is skipped. The remote flag
          // counts only for a fully remote job: Ashby's `isRemote` is true for hybrid jobs too.
          location: boardLocation(
            [
              {
                text: (job.location || job.locationName || "").trim(),
                country: job.address?.postalAddress?.addressCountry,
              },
            ],
            job.workplaceType === "Remote",
          ),
          source,
          postedAt: parsePublishDate(job.publishedAt),
        });
      } catch {
        skipped += 1;
      }
    }
    return { jobs, complete: skipped === 0 };
  },
};
