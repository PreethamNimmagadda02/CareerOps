import type { Company, Job } from "../../types.js";
import { fetchJson } from "./http.js";
import { parsePublishDate, slugMatch } from "./shared.js";
import type { BoardJobs, JobSource } from "./types.js";

/** Read the jobs of a Greenhouse board from its API URL. */
export async function fetchGreenhouseJobs(apiUrl: string, company: Company): Promise<BoardJobs> {
  // The shape varies per provider; we defensively access optional fields.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = (await fetchJson(apiUrl)) as any;
  const jobs: Job[] = [];
  for (const job of data.jobs || []) {
    jobs.push({
      company: company.name,
      title: job.title,
      url: job.absolute_url || job.url,
      location: (job.location?.name || "").trim(),
      source: apiUrl,
      postedAt: parsePublishDate(job.first_published),
    });
  }
  return { jobs, complete: true };
}

export const greenhouse: JobSource = {
  id: "greenhouse",
  slugFrom: (url) => slugMatch(url, /(?:boards|job-boards)\.greenhouse\.io\/([^/?#"\s]+)/i),
  apiUrl: (slug) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`,
  fetchJobs: (slug, company) => fetchGreenhouseJobs(greenhouse.apiUrl(slug), company),
};
