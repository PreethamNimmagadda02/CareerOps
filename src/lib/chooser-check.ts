/**
 * The sums of the chooser check: given each person's jobs with the score the AI gave, the fit the
 * chooser gave and whether the job was chosen, how many of the strong jobs the chooser found, and
 * whether that is good enough to score only the chosen ones. The numbers it is held to are the
 * design's (docs/superpowers/specs/2027-01-01-ai-for-likeliest-jobs-design.md, "Checking the
 * chooser"). `scripts/check-chooser.ts` gathers the jobs and prints what this works out. Pure.
 */
import type { Fit } from "./job-fit.js";

/** One job on a person's list, after it was scored and the chooser was run. */
export interface CheckedJob {
  /** The score the full scoring gave it, 1 to 5. */
  score: number;
  /** What the chooser made of it, or null when no posting has its link. */
  fit: Fit | null;
  chosen: boolean;
}

export interface CheckedPerson {
  name: string;
  /** Whether they work in software: the check needs people outside it too. */
  software: boolean;
  /** Their list, in the order it came. */
  jobs: CheckedJob[];
}

/** How many jobs would be scored, for the trade the owner is shown if the check fails. */
const SET_SIZES = [20, 30, 45, 60] as const;
type SetSize = (typeof SET_SIZES)[number];

export interface CheckReport {
  /** A job is strong when it scored this or more: 4.0 or 4.2. */
  line: number;
  /** Strong jobs, over everyone, and those of them that were chosen. */
  strong: number;
  strongChosen: number;
  people: Array<{
    name: string;
    software: boolean;
    jobs: number;
    strong: number;
    strongChosen: number;
    chosen: number;
  }>;
  /** The size of a person's chosen set, on average. */
  meanChosen: number;
  /** Jobs labelled unlikely, and those of them that scored 3.6 or more. */
  unlikely: number;
  unlikelyGood: number;
  /** Strong jobs found if the first 20, 30, 45 and 60 in order were scored. */
  foundAt: Record<SetSize, number>;
}

/** An unlikely job that scored this or more was a good job the label would have hidden. */
const GOOD_FROM = 3.6;

const sum = (numbers: readonly number[]): number => numbers.reduce((a, b) => a + b, 0);

/** What the chooser found of what the scores say is there, with `line` as what counts as strong. */
export function measure(people: readonly CheckedPerson[], line: number): CheckReport {
  const isStrong = (job: CheckedJob): boolean => job.score >= line;
  const rows = people.map(({ name, software, jobs }) => ({
    name,
    software,
    jobs: jobs.length,
    strong: jobs.filter(isStrong).length,
    strongChosen: jobs.filter((job) => isStrong(job) && job.chosen).length,
    chosen: jobs.filter((job) => job.chosen).length,
  }));
  const unlikely = people.flatMap(({ jobs }) =>
    jobs.filter((job) => job.fit?.label === "unlikely"),
  );

  // A person's jobs as the chooser orders them: a job with no fit has no place, so it comes last.
  const inOrder = people.map(({ jobs }) =>
    jobs
      .map((job) => ({ job, order: job.fit?.order ?? -1 }))
      .sort((a, b) => b.order - a.order)
      .map(({ job }) => job),
  );
  const found = (size: number): number =>
    sum(inOrder.map((jobs) => jobs.slice(0, size).filter(isStrong).length));

  return {
    line,
    strong: sum(rows.map((row) => row.strong)),
    strongChosen: sum(rows.map((row) => row.strongChosen)),
    people: rows,
    meanChosen: rows.length === 0 ? 0 : sum(rows.map((row) => row.chosen)) / rows.length,
    unlikely: unlikely.length,
    unlikelyGood: unlikely.filter((job) => job.score >= GOOD_FROM).length,
    foundAt: { 20: found(20), 30: found(30), 45: found(45), 60: found(60) },
  };
}

export interface Verdict {
  /** Whether there was enough to measure: without it, passing proves nothing. */
  counts: boolean;
  /** Whether every measure holds. */
  passed: boolean;
  /** What keeps it from counting, then what keeps it from passing. Empty when neither. */
  why: string[];
}

/** What the check needs before it counts. */
const NEEDS = { jobsAList: 100, strong: 60, people: 6, outsideSoftware: 3, strongEach: 3 };
/** The most jobs a chosen set may hold, on average. */
const MOST_CHOSEN = 30;

/** A number as people read it: whole when it is, else to one place. */
const plain = (value: number): string => String(Number(value.toFixed(1)));

/** Whether the check counts, whether it passed, and why not. */
export function verdict(report: CheckReport): Verdict {
  const { people, strong, strongChosen, meanChosen, unlikely, unlikelyGood } = report;
  const scored = `jobs scored ${report.line.toFixed(1)} or more`;

  const uncounted: string[] = [];
  for (const { name, jobs } of people) {
    if (jobs < NEEDS.jobsAList) {
      uncounted.push(
        `${name}'s list has ${jobs} jobs; every list needs ${NEEDS.jobsAList} or more`,
      );
    }
  }
  if (strong < NEEDS.strong) {
    uncounted.push(`${strong} ${scored}; the check needs ${NEEDS.strong} or more`);
  }
  const withStrong = people.filter((person) => person.strong >= NEEDS.strongEach);
  if (withStrong.length < NEEDS.people) {
    uncounted.push(
      `${withStrong.length} people have three or more ${scored}; the check needs six or more`,
    );
  }
  const outside = withStrong.filter((person) => !person.software).length;
  if (outside < NEEDS.outsideSoftware) {
    uncounted.push(
      `${outside} people outside software have three or more ${scored}; the check needs three or more`,
    );
  }

  // Whole numbers on both sides: 0.9 and 2/3 are not exact in binary.
  const failed: string[] = [];
  if (strongChosen * 10 < strong * 9) {
    failed.push(`${strongChosen} of ${strong} ${scored} were chosen; it must be 9 in 10 or more`);
  }
  for (const person of withStrong) {
    if (person.strongChosen * 3 < person.strong * 2) {
      failed.push(
        `${person.name}: ${person.strongChosen} of ${person.strong} ${scored} were chosen; ` +
          "it must be 2 in 3 or more for each person",
      );
    }
  }
  if (meanChosen > MOST_CHOSEN) {
    failed.push(
      `the chosen sets average ${plain(meanChosen)} jobs; it must be ${MOST_CHOSEN} or fewer`,
    );
  }
  if (unlikelyGood * 20 > unlikely) {
    failed.push(
      `${unlikelyGood} of ${unlikely} jobs labelled unlikely scored ${GOOD_FROM} or more; ` +
        "it must be 1 in 20 or fewer",
    );
  }

  return {
    counts: uncounted.length === 0,
    passed: failed.length === 0,
    why: [...uncounted, ...failed],
  };
}

/** What the check's command ends with: 0 passed, 1 failed, 2 there was too little to tell. */
export function exitCodeOf({ counts, passed }: Verdict): 0 | 1 | 2 {
  if (!counts) return 2;
  return passed ? 0 : 1;
}

/** `part` of `whole` as " (75%)", or nothing of nothing. */
const share = (part: number, whole: number): string =>
  whole === 0 ? "" : ` (${Math.round((part / whole) * 100)}%)`;

/** The report as lines to print. */
export function formatReport(report: CheckReport): string[] {
  const line = report.line.toFixed(1);
  const { strong, strongChosen, unlikely, unlikelyGood, foundAt } = report;
  return [
    `At ${line}:`,
    `  Jobs scored ${line} or more: ${strong}, of which chosen: ${strongChosen}${share(strongChosen, strong)}`,
    `  Chosen set, on average: ${plain(report.meanChosen)} jobs`,
    `  Labelled unlikely: ${unlikely}, of which scored ${GOOD_FROM} or more: ${unlikelyGood}${share(unlikelyGood, unlikely)}`,
    `  Found by scoring the first ${SET_SIZES.map((size) => `${size}: ${foundAt[size]}`).join(", ")}`,
    ...report.people.map(
      (person) =>
        `  ${person.name} (${person.software ? "software" : "outside software"}): ${person.jobs} jobs, ` +
        `${person.strong} scored ${line} or more, ${person.strongChosen} of them chosen, ` +
        `${person.chosen} chosen in all`,
    ),
  ];
}

/**
 * `count` of `items` picked at random, in the order they were in. The same `seed` picks the same
 * ones, so a check that is run again scores the same lists.
 */
export function pickAtRandom<T>(items: readonly T[], count: number, seed: number): T[] {
  if (items.length <= count) return [...items];
  // mulberry32: small, and the same on every machine.
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const places = items.map((_, i) => i);
  for (let i = places.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [places[i], places[j]] = [places[j] as number, places[i] as number];
  }
  const kept = new Set(places.slice(0, count));
  return items.filter((_, i) => kept.has(i));
}
