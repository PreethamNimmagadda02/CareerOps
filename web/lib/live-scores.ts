/**
 * Showing the scores of a run in the list while they are saved, without moving the list under the
 * person who is using it.
 */
import type { Application } from "./types";

/** How often the list asks for the jobs scored since the last time. */
const ASK_EVERY_MS = 2_000;

/** The numbers above the list are counted from every job, so they are read once in so many asks. */
const NUMBERS_EVERY = 5;

/** The jobs in `read` whose score the list doesn't show yet. */
export function newScores(shown: Application[], read: Application[]): string[] {
  const scores = new Map(shown.map((app) => [app.num, app.score]));
  return read
    .filter(({ num, score }) => score !== null && score !== scores.get(num))
    .map(({ num }) => num);
}

/** `apps` with the scored ones in the place of the rows they were, and unknown ones at the end. */
export function mergeScored(apps: Application[], scored: Application[]): Application[] {
  if (scored.length === 0) return apps;
  const byNum = new Map(scored.map((app) => [app.num, app]));
  const merged = apps.map((app) => {
    const now = byNum.get(app.num);
    byNum.delete(app.num);
    return now ?? app;
  });
  return [...merged, ...byNum.values()];
}

/** `sorted` with the jobs of `held` first, in that order: rows stay put, and others follow them. */
export function holdOrder(sorted: Application[], held: readonly string[]): Application[] {
  const byNum = new Map(sorted.map((app) => [app.num, app]));
  const kept = held.flatMap((num) => {
    const app = byNum.get(num);
    byNum.delete(num);
    return app ? [app] : [];
  });
  return [...kept, ...byNum.values()];
}

/**
 * Follows a scoring run until it is `stopped`: `ask` reads the jobs scored since the last time, and
 * `numbers` the counts above the list. One question at a time, and one that fails is asked again
 * with the next. `wait` may take longer than it is told, while nobody is looking.
 */
export async function followScores({
  ask,
  numbers,
  wait,
  stopped,
}: {
  ask(): Promise<void>;
  numbers(): Promise<void>;
  wait(ms: number): Promise<void>;
  stopped(): boolean;
}): Promise<void> {
  for (let round = 0; !stopped(); round += 1) {
    const due = round > 0 && round % NUMBERS_EVERY === 0;
    await Promise.allSettled([ask(), ...(due ? [numbers()] : [])]);
    if (stopped()) return;
    await wait(ASK_EVERY_MS);
  }
}

/**
 * When each score that just came counts up (ms from now): one after the other down the list, close
 * enough that the last doesn't keep anyone waiting.
 */
export function landingDelays(
  rows: readonly string[],
  scored: readonly string[],
): Map<string, number> {
  const fresh = new Set(scored);
  const landing = rows.filter((num) => fresh.has(num));
  return new Map(landing.map((num, i) => [num, Math.min(i * 40, 400)]));
}

/** What the pointer or the keyboard did, and whether that was in the list. */
export type ListEvent =
  | { type: "enter" | "leave"; pointer: string }
  | { type: "down"; inside: boolean }
  /** `visible`: the focus came by keyboard, as the browser tells it (`:focus-visible`). */
  | { type: "focus"; inside: boolean; visible: boolean };

/**
 * Whether someone is using the list after `event`, when they were or weren't before. `covered`: a
 * window lies over the page. Whoever opened it from a row comes back to that row, so what happens
 * meanwhile isn't leaving the list.
 */
export function inListAfter(before: boolean, event: ListEvent, covered = false): boolean {
  if (covered) return before;
  switch (event.type) {
    case "enter":
      return true;
    case "leave":
      // A finger that lifts "leaves" too, and so does a pen. Only a tap elsewhere ends it.
      return event.pointer === "mouse" ? false : before;
    case "down":
      return event.inside;
    case "focus":
      return event.visible ? event.inside : before;
  }
}
