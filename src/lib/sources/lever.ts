import type { Job } from "../../types.js";
import { fetchJson } from "./http.js";
import { parsePublishDate, slugMatch } from "./shared.js";
import type { JobSource } from "./types.js";

export const lever: JobSource = {
  id: "lever",
  slugFrom: (url) => slugMatch(url, /jobs\.lever\.co\/([^/?#"\s]+)/i),
  apiUrl: (slug) => `https://api.lever.co/v0/postings/${slug}?mode=json`,
  async fetchJobs(slug, company) {
    const source = lever.apiUrl(slug);
    // The shape varies per provider; we defensively access optional fields.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await fetchJson(source)) as any;
    const jobs: Job[] = [];
    for (const job of data || []) {
      jobs.push({
        company: company.name,
        title: job.text,
        url: job.hostedUrl || job.applyUrl,
        location: (job.categories?.location || "").trim(),
        source,
        postedAt: parsePublishDate(job.createdAt),
      });
    }
    return { jobs, complete: true };
  },
};
