import { htmlToText } from "../html-text.js";
import { fetchJson } from "./http.js";
import {
  arr,
  boardLocation,
  boardSetup,
  describedJob,
  parsePublishDate,
  plainText,
  postingReader,
  rec,
  slugMatch,
} from "./shared.js";
import type { JobSource } from "./types.js";

/** Keys of boards on Lever's EU host start with this: "eu:acme". */
const EU_PREFIX = "eu:";

const BOARD_API = /^https:\/\/api(\.eu)?\.lever\.co\/v0\/postings\/([^/?#]+)\?mode=json$/;
const JOB_LINK = /^https:\/\/jobs(\.eu)?\.lever\.co\/([^/?#]+)\/[0-9a-f-]{36}$/i;

/**
 * Whether `jobUrl` is the page of a job on the Lever board `source`. That page answers 404 once the
 * job is closed. (Lever's API doesn't tell: it can have a job whose page is gone.)
 */
export function isLeverJobPage(source: string, jobUrl: string): boolean {
  const board = BOARD_API.exec(source);
  const link = JOB_LINK.exec(jobUrl);
  return board !== null && link !== null && link[1] === board[1] && link[2] === board[2];
}

/**
 * A posting's text. Lever sends it in parts, shown here in its page's order: the introduction, the
 * lists (what the job asks for is there), the pay, and the closing notes.
 */
function textOf(posting: Record<string, unknown>): string {
  const lists = arr(posting.lists).map((list) => {
    const { text, content } = rec(list);
    const items = htmlToText(plainText(content));
    return items && [plainText(text), items].filter(Boolean).join("\n");
  });
  return [
    plainText(posting.descriptionPlain),
    ...lists,
    plainText(posting.salaryDescriptionPlain),
    plainText(posting.additionalPlain),
  ]
    .filter(Boolean)
    .join("\n\n");
}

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
          boardSetup(job.workplaceType),
        ),
        source,
        postedAt: parsePublishDate(job.createdAt),
        description: describedJob(job.text, job.categories?.location, textOf(job)),
      }));
    }
    return read.done();
  },
};
