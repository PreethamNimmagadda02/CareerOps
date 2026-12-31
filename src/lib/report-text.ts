/**
 * The text a job's report is written from. A file of its own, because the web app asks whether there
 * is one, and must not pull in the AI client or a browser for it.
 */
import { checkJdReadable, MAX_JD_CHARS } from "./jd.js";
import { getPostingJD } from "./postings.js";

/**
 * The text the score was made from, else the description the candidate pasted, else the listing's
 * stored one. Null when there is none that reads as a description. The job's page is never opened:
 * by now it may be closed, and another text could contradict the score.
 */
export async function reportText(job: {
  scoredText: string | null;
  jdText: string | null;
  url: string | null;
}): Promise<string | null> {
  const own = job.scoredText || job.jdText;
  if (own) return own.slice(0, MAX_JD_CHARS);
  const posted = job.url ? await getPostingJD(job.url) : null;
  return posted && checkJdReadable(posted).ok ? posted.slice(0, MAX_JD_CHARS) : null;
}
