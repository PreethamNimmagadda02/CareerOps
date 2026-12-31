/**
 * Status changes that show at once. The server is told behind them, one change at a time for each
 * job, and what it answers corrects the list only where that is still news.
 */
import { normalizeStatus } from "./status";
import type { Application } from "./types";

/** What a change of status changes on a job. */
export interface Shown {
  status: string;
  appliedAt: string | null;
}

/** The server's answer to a change: where the job stands, and the change it wrote, if any. */
export interface SavedChange extends Shown {
  changeId: string | null;
}

export interface UndoneChange extends Shown {
  undone: boolean;
}

export type Outcome =
  | { state: "saved" }
  /** Someone else's change stands, and is shown. */
  | { state: "elsewhere"; status: string }
  | { state: "failed"; message: string }
  /** A newer change to the same job was asked for meanwhile: that one's outcome counts. */
  | { state: "overtaken" };

interface Job {
  /** What the server has. */
  saved: Shown;
  /** What the list shows. */
  shown: Shown;
  /** What it showed before the last change. */
  before: Shown;
  /** The last change the server wrote. */
  changeId: string | null;
  asked: number;
  unsaved: number;
  last: Promise<unknown>;
}

/** The fields of a row that go with a status. */
export const withStatus = ({ status, appliedAt }: Shown) => ({
  status,
  normStatus: normalizeStatus(status),
  appliedAt,
});

export function statusChanges({
  save,
  undo,
  show,
}: {
  save(num: string, status: string): Promise<SavedChange>;
  undo(num: string, changeId: string): Promise<UndoneChange>;
  /** Puts a job in the list as it is now. */
  show(num: string, now: Shown): void;
}) {
  const jobs = new Map<string, Job>();

  /** Shows `next` now, and asks the server after what was asked for this job before. */
  function ask(num: string, job: Job, next: Shown, tell: () => Promise<Outcome>): Promise<Outcome> {
    const mine = ++job.asked;
    job.unsaved += 1;
    job.shown = next;
    show(num, next);
    const done = job.last.then(async () => {
      const outcome = await tell().catch(
        (err: Error): Outcome => ({ state: "failed", message: err.message }),
      );
      job.unsaved -= 1;
      if (mine !== job.asked) return { state: "overtaken" } as const;
      job.shown = job.saved;
      show(num, job.saved);
      return outcome;
    });
    job.last = done;
    return done;
  }

  return {
    change({ num, status, appliedAt }: { num: string } & Shown, to: string): Promise<Outcome> {
      const now: Shown = { status, appliedAt };
      const job: Job = jobs.get(num) ?? {
        saved: now,
        shown: now,
        before: now,
        changeId: null,
        asked: 0,
        unsaved: 0,
        last: Promise.resolve(),
      };
      jobs.set(num, job);
      if (job.unsaved === 0) job.saved = now;
      job.before = now;
      return ask(num, job, { status: to, appliedAt }, async () => {
        job.changeId = null;
        const answer = await save(num, to);
        job.saved = { status: answer.status, appliedAt: answer.appliedAt };
        job.changeId = answer.changeId;
        return answer.status === to
          ? { state: "saved" }
          : { state: "elsewhere", status: answer.status };
      });
    },

    /** Takes back the last change of a job. */
    undo(num: string): Promise<Outcome> {
      const job = jobs.get(num);
      if (!job) return Promise.resolve({ state: "saved" });
      const { before } = job;
      return ask(num, job, before, async () => {
        const { changeId } = job;
        if (changeId === null) {
          // It never got to the server, or lost to another change there.
          return job.saved.status === before.status
            ? { state: "saved" }
            : { state: "elsewhere", status: job.saved.status };
        }
        const answer = await undo(num, changeId);
        job.saved = { status: answer.status, appliedAt: answer.appliedAt };
        job.changeId = null;
        return answer.undone ? { state: "saved" } : { state: "elsewhere", status: answer.status };
      });
    },

    /** Rows just read, with the changes on them that the server may not have had then. */
    overlay(apps: Application[]): Application[] {
      return apps.map((app) => {
        const job = jobs.get(app.num);
        return job && job.unsaved > 0 ? { ...app, ...withStatus(job.shown) } : app;
      });
    },
  };
}

/**
 * The job whose status button gets the keyboard's focus after `num` moved: itself while it is on
 * the screen, else the one that took its place, so that the next can be handled at once.
 */
export function focusAfterMove({
  before,
  after,
  num,
  onScreen,
}: {
  before: readonly string[];
  after: readonly string[];
  num: string;
  onScreen(num: string): boolean;
}): string | null {
  if (after.includes(num) && onScreen(num)) return num;
  const left = new Set(after);
  left.delete(num);
  const at = before.indexOf(num);
  return (
    before.slice(at + 1).find((other) => left.has(other)) ??
    before.slice(0, Math.max(at, 0)).findLast((other) => left.has(other)) ??
    null
  );
}
