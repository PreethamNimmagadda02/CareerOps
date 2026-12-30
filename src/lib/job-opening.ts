/**
 * Whether a job is still open, by asking the board it was found on. It is one small request, where
 * opening the job's page takes a browser several seconds.
 *
 * Greenhouse, SmartRecruiters, Lever and Ashby are asked. Workday refuses such requests, and other
 * boards and careers sites have no address for one job.
 */
import type { DescribedPosting } from "./job-description.js";
import { isAshbyJobPage } from "./sources/ashby.js";
import { fetchGreenhouseDescription, greenhouseJobApiUrl } from "./sources/greenhouse.js";
import { checkPage, HttpError } from "./sources/http.js";
import { isLeverJobPage } from "./sources/lever.js";
import { fetchSmartRecruitersJob, smartRecruitersJobApiUrl } from "./sources/smartrecruiters.js";

export interface Opening {
  open: boolean;
  /**
   * The job's text, when the answer has it. Null for Lever and Ashby jobs too: the shared scan
   * reads theirs from the job list.
   */
  description: string | null;
}

const CLOSED: Opening = { open: false, description: null };

/** The request that says whether the job is open, or null when its board can't be asked. */
function requestFor({ source, url }: DescribedPosting): (() => Promise<Opening>) | null {
  if (!source) return null;
  if (greenhouseJobApiUrl(source, url) !== null) {
    return async () => ({ open: true, description: await fetchGreenhouseDescription(source, url) });
  }
  if (smartRecruitersJobApiUrl(source, url) !== null) {
    return async () => {
      const job = await fetchSmartRecruitersJob(source, url);
      return job?.active ? { open: true, description: job.description } : CLOSED;
    };
  }
  if (isLeverJobPage(source, url) || isAshbyJobPage(source, url)) {
    return async () => {
      await checkPage(url);
      return { open: true, description: null };
    };
  }
  return null;
}

/** Whether `askBoard` would send a request for this posting. */
export function canAskBoard(posting: DescribedPosting): boolean {
  return requestFor(posting) !== null;
}

/**
 * Whether the posting's board still has the job. Null when the board can't be asked, or didn't
 * say: it was busy, refused, or couldn't be reached. The job's page is then the way to find out.
 */
export async function askBoard(posting: DescribedPosting): Promise<Opening | null> {
  const request = requestFor(posting);
  if (request === null) return null;
  try {
    return await request();
  } catch (err) {
    return err instanceof HttpError && (err.status === 404 || err.status === 410) ? CLOSED : null;
  }
}
