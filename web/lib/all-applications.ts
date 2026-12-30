import type { Application } from "./types";

/** One answer of the list request. `nextCursor` asks for the page after it; null on the last. */
interface Page {
  applications: Application[];
  nextCursor: string | null;
}

/**
 * Every job the user tracks, a page at a time, so that the tabs, the search, the order and "Next
 * up" see all of them. `onPage` gets the jobs read so far after each page, and returns whether to
 * go on: not once a newer read has started. A page that fails rejects.
 */
export async function readAllApplications(
  readPage: (cursor: string | null) => Promise<Page>,
  onPage: (soFar: Application[]) => boolean,
): Promise<Application[]> {
  let all: Application[] = [];
  let cursor: string | null = null;
  do {
    const page: Page = await readPage(cursor);
    all = [...all, ...page.applications];
    cursor = page.nextCursor;
  } while (onPage(all) && cursor !== null);
  return all;
}
