import type { Job } from "../../types.js";
import { fetchJson } from "./http.js";
import {
  arr,
  boardLocation,
  placeCountry,
  isSafeBoardKey,
  joinDistinct,
  parsePublishDate,
  postingReader,
  rec,
  slugMatch,
  str,
  type BoardPlace,
} from "./shared.js";
import type { JobSource } from "./types.js";

/** Hosts on recruitee.com that are never an employer's own careers site. */
const NOT_A_COMPANY: ReadonlySet<string> = new Set([
  "www",
  "app",
  "api",
  "docs",
  "help",
  "support",
  "blog",
]);

/** The country an offer or one of its locations names: `country_code` holds a code, `country` a name. */
function countriesOf(entry: Record<string, unknown>): Pick<BoardPlace, "country" | "countryName"> {
  return { country: entry.country_code, countryName: entry.country };
}

/**
 * The places an offer names: each of its locations (city and state, with the country). When none
 * names anything, the one free-text location and country the offer itself carries.
 */
function placesOf(offer: Record<string, unknown>): BoardPlace[] {
  const listed: BoardPlace[] = arr(offer.locations)
    .map(rec)
    .map((entry) => ({
      text: joinDistinct([entry.city, entry.state]),
      ...countriesOf(entry),
    }))
    .filter((place) => place.text !== "" || placeCountry(place) !== null);
  if (listed.length > 0) return listed;
  return [{ text: str(offer.location), ...countriesOf(offer) }];
}

export const recruitee: JobSource = {
  id: "recruitee",
  slugFrom(url) {
    // <company>.recruitee.com: a host is not case-sensitive, so its company is read in lower case.
    const host = slugMatch(
      url,
      /(?:^|\/\/)([^/.?#"\s]+)\.recruitee\.com(?:[/?#:]|$)/i,
    )?.toLowerCase();
    return host !== undefined && isSafeBoardKey(host) && !NOT_A_COMPANY.has(host) ? host : null;
  },
  apiUrl: (key) => `https://${key}.recruitee.com/api/offers/`,
  /**
   * One call, no paging. An offer that can't be read is skipped (see postingReader) and the read
   * is then not complete. A body with no `offers` list is an error, never an empty board.
   */
  async fetchJobs(key, company) {
    const source = recruitee.apiUrl(key);
    const body = rec(await fetchJson(source));
    if (!Array.isArray(body.offers)) throw new Error("unexpected Recruitee response");
    const read = postingReader();
    for (const item of body.offers) read.add(() => toJob(item, company.name, source));
    return read.done();
  },
};

/** One offer as a Job. One with no title is kept (the title is ""); one with no link is skipped by postingReader. */
function toJob(item: unknown, company: string, source: string): Job {
  const offer = rec(item);
  return {
    company,
    title: str(offer.title),
    url: str(offer.careers_url),
    location: boardLocation(placesOf(offer), offer.remote === true ? "remote" : null),
    source,
    postedAt: parsePublishDate(offer.published_at),
  };
}
