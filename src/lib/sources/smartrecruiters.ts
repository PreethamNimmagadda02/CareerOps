import type { Job } from "../../types.js";
import { fetchJson } from "./http.js";
import {
  arr,
  boardLocation,
  joinDistinct,
  parsePublishDate,
  postingReader,
  rec,
  slugMatch,
  str,
} from "./shared.js";
import type { JobSource } from "./types.js";

/** Postings asked for in one request, and so the step between two pages. */
export const SMARTRECRUITERS_PAGE_SIZE = 100;
/** Most pages one scan reads. A board with more left is read only in part. */
export const SMARTRECRUITERS_MAX_PAGES = 10;

/** A company key that is safe to put in a URL path: no dots, slashes or leading dash. */
const KEY = /^[A-Za-z0-9][\w-]*$/;

/** One page of SmartRecruiters postings, read as it comes: nothing about it is trusted. */
function readPage(body: unknown): { items: unknown[]; totalFound: number | null } {
  const page = rec(body);
  if (!Array.isArray(page.content)) throw new Error("unexpected SmartRecruiters response");
  const total = page.totalFound;
  return {
    items: arr(page.content),
    totalFound: typeof total === "number" && Number.isFinite(total) ? total : null,
  };
}

export const smartrecruiters: JobSource = {
  id: "smartrecruiters",
  slugFrom(url) {
    const key = slugMatch(url, /(?:^|\/\/)(?:careers|jobs)\.smartrecruiters\.com\/([^/?#"\s]+)/i);
    return key !== null && KEY.test(key) && key.toLowerCase() !== "api" ? key : null;
  },
  apiUrl: (id) => `https://api.smartrecruiters.com/v1/companies/${id}/postings`,
  /**
   * Pages are read one at a time. A posting that can't be read is skipped (see postingReader),
   * and so is a read cut off at SMARTRECRUITERS_MAX_PAGES with postings left: both leave the
   * read not complete. A page of the wrong shape is an error, never an empty board.
   */
  async fetchJobs(id, company) {
    const source = smartrecruiters.apiUrl(id);
    const read = postingReader();
    let cutOff = false;
    for (let page = 0; page < SMARTRECRUITERS_MAX_PAGES; page += 1) {
      const offset = page * SMARTRECRUITERS_PAGE_SIZE;
      const { items, totalFound } = readPage(
        await fetchJson(`${source}?limit=${SMARTRECRUITERS_PAGE_SIZE}&offset=${offset}`),
      );
      for (const item of items) read.add(() => toJob(item, id, company.name, source));
      if (items.length === 0) break;
      // An unknown total is read on to an empty page, so it never ends a read early.
      if (totalFound !== null && offset + SMARTRECRUITERS_PAGE_SIZE >= totalFound) break;
      if (page === SMARTRECRUITERS_MAX_PAGES - 1) cutOff = true;
    }
    const { jobs, complete } = read.done();
    return { jobs, complete: complete && !cutOff };
  },
};

/** One posting as a Job. Throws for one with no title; one with no id has no link and is skipped. */
function toJob(item: unknown, id: string, company: string, source: string): Job {
  const posting = rec(item);
  const title = str(posting.name);
  if (title === "") throw new Error("posting has no title");
  const postingId = str(posting.id);
  const location = rec(posting.location);
  return {
    company,
    title,
    url: postingId === "" ? "" : `https://jobs.smartrecruiters.com/${id}/${postingId}`,
    location: boardLocation(
      [
        {
          text: str(location.fullLocation) || joinDistinct([location.city, location.region]),
          country: location.country,
        },
      ],
      location.remote === true,
    ),
    source,
    postedAt: parsePublishDate(posting.releasedDate),
  };
}
