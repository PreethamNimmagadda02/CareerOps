import { fetchJson } from "./http.js";
import { boardLocation, parsePublishDate, plainText, postingReader, slugMatch } from "./shared.js";
import type { JobSource } from "./types.js";

/** Keys of boards on Lever's EU host start with this: "eu:acme". */
const EU_PREFIX = "eu:";

export const lever: JobSource = {
  id: "lever",
  slugFrom(url) {
    const eu = slugMatch(url, /jobs\.eu\.lever\.co\/([^/?#"\s]+)/i);
    if (eu !== null) return `${EU_PREFIX}${eu}`;
    return slugMatch(url, /jobs\.lever\.co\/([^/?#"\s]+)/i);
  },
  apiUrl: (slug) =>
    slug.startsWith(EU_PREFIX)
      ? `https://api.eu.lever.co/v0/postings/${slug.slice(EU_PREFIX.length)}?mode=json`
      : `https://api.lever.co/v0/postings/${slug}?mode=json`,
  /** A posting that can't be read is skipped, and the read is then not complete (see postingReader). */
  async fetchJobs(slug, company) {
    const source = lever.apiUrl(slug);
    // The shape varies per provider; we defensively access optional fields.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data = (await fetchJson(source)) as any;
    const read = postingReader();
    for (const job of data || []) {
      read.add(() => ({
        company: company.name,
        title: job.text,
        url: job.hostedUrl || job.applyUrl,
        // A location that isn't text reads as empty: the posting is kept, its location unknown.
        location: boardLocation(
          [{ text: plainText(job.categories?.location), country: job.country }],
          job.workplaceType === "remote",
        ),
        source,
        postedAt: parsePublishDate(job.createdAt),
      }));
    }
    return read.done();
  },
};
