import type { BoardType, Company, Job } from "../../types.js";

/** What one read of a job board gives back. */
export interface BoardJobs {
  jobs: Job[];
  /** false when the board had more jobs than one scan reads: such a read never proves a posting is gone. */
  complete: boolean;
}

/** One job-board type, read through its public job API. */
export interface JobSource {
  id: BoardType;
  /** The board key in a careers or job URL of this board type; null when the URL isn't one. Never throws. */
  slugFrom(url: string | undefined): string | null;
  /** The API URL read for this key: each Job's `source`. */
  apiUrl(slug: string): string;
  fetchJobs(slug: string, company: Company): Promise<BoardJobs>;
}
