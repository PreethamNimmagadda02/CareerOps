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

/**
 * Keeps the reads of the list apart. `start` begins one, and returns whether it is still the
 * newest: an overtaken one shows nothing more. A read can carry rows from before a change the user
 * made while it ran, so `withChanges` puts those changes back on what it brings.
 */
export function trackReads() {
  let newest = 0;
  const changes = new Map<string, Partial<Application>>();
  return {
    start(): () => boolean {
      const mine = ++newest;
      changes.clear();
      return () => mine === newest;
    },
    changed(num: string, change: Partial<Application>): void {
      changes.set(num, { ...changes.get(num), ...change });
    },
    withChanges(apps: Application[]): Application[] {
      if (changes.size === 0) return apps;
      return apps.map((app) => (changes.has(app.num) ? { ...app, ...changes.get(app.num) } : app));
    },
  };
}

/** Whether the evaluation has been over a job, and so left details to read. */
export const isEvaluated = (app: Application): boolean =>
  app.score !== null || app.recommendation !== null || app.reportNumber !== null;
