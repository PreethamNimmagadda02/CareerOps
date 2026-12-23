import type { Job } from "../../types.js";
import { fetchJson } from "./http.js";
import { parsePublishDate, slugMatch } from "./shared.js";
import type { JobSource } from "./types.js";

export const ashby: JobSource = {
  id: "ashby",
  slugFrom: (url) => slugMatch(url, /jobs\.ashbyhq\.com\/([^/?#"\s]+)/i),
  apiUrl: (slug) => `https://api.ashbyhq.com/posting-api/job-board/${slug}`,
  async fetchJobs(slug, company) {
    const source = ashby.apiUrl(slug);
    // The shape varies per provider; we defensively access optional fields.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await fetchJson(source)) as any;
    const jobs: Job[] = [];
    for (const job of data.jobs || []) {
      jobs.push({
        company: company.name,
        title: job.title,
        url: job.jobUrl || job.applyUrl || `${company.careers_url}/${job.id || ""}`,
        location: (job.location || job.locationName || "").trim(),
        source,
        postedAt: parsePublishDate(job.publishedAt),
      });
    }
    return { jobs, complete: true };
  },
};
