import { describe, expect, it } from "vitest";

import {
  type CheckedJob,
  type CheckedPerson,
  exitCodeOf,
  formatReport,
  measure,
  pickAtRandom,
  verdict,
} from "../src/lib/chooser-check.js";
import type { Fit } from "../src/lib/job-fit.js";

const LIKELY: Fit = { order: 0.9, label: "likely", reason: null };
const POSSIBLE: Fit = { order: 0.5, label: "possible", reason: null };
const UNLIKELY: Fit = { order: 0.1, label: "unlikely", reason: "a lead role" };

const job = (score: number, chosen: boolean, fit: Fit | null = POSSIBLE): CheckedJob => ({
  score,
  fit,
  chosen,
});
const jobs = (count: number, score: number, chosen: boolean, fit?: Fit | null): CheckedJob[] =>
  Array.from({ length: count }, () => job(score, chosen, fit));

/**
 * A person with `strong` jobs at 4.5, `found` of them chosen, on a list of `size` jobs with
 * `picked` jobs chosen in all. The rest scored 3.0.
 */
function person(
  name: string,
  opts: {
    strong?: number;
    found?: number;
    size?: number;
    picked?: number;
    software?: boolean;
  } = {},
): CheckedPerson {
  const { strong = 10, size = 100, picked = 20, software = true } = opts;
  const found = opts.found ?? strong;
  const weakChosen = picked - found;
  return {
    name,
    software,
    jobs: [
      ...jobs(found, 4.5, true, LIKELY),
      ...jobs(strong - found, 4.5, false),
      ...jobs(weakChosen, 3.0, true),
      ...jobs(size - strong - weakChosen, 3.0, false),
    ],
  };
}

/** Ten people the check counts and passes: six in software, four outside. */
const sound = (): CheckedPerson[] =>
  Array.from({ length: 10 }, (_, i) => person(`person-${i}`, { software: i < 6 }));

describe("measure", () => {
  it("counts strong jobs at the line given", () => {
    const people = [
      { name: "a", software: true, jobs: [job(3.9, true), job(4.0, true), job(4.2, false)] },
    ];
    expect(measure(people, 4.0)).toMatchObject({ line: 4.0, strong: 2, strongChosen: 1 });
    expect(measure(people, 4.2)).toMatchObject({ line: 4.2, strong: 1, strongChosen: 0 });
  });

  it("counts each person's list, strong jobs and chosen set", () => {
    const report = measure(
      [
        person("a", { strong: 5, found: 4, size: 120, picked: 22 }),
        person("b", { software: false }),
      ],
      4.0,
    );
    expect(report.people).toEqual([
      { name: "a", software: true, jobs: 120, strong: 5, strongChosen: 4, chosen: 22 },
      { name: "b", software: false, jobs: 100, strong: 10, strongChosen: 10, chosen: 20 },
    ]);
    expect(report).toMatchObject({ strong: 15, strongChosen: 14, meanChosen: 21 });
  });

  it("counts the unlikely jobs, and those of them that scored 3.6 or more", () => {
    const people = [
      {
        name: "a",
        software: true,
        jobs: [
          job(3.6, false, UNLIKELY),
          job(3.5, false, UNLIKELY),
          job(4.8, false, null),
          job(4.8, true),
        ],
      },
    ];
    expect(measure(people, 4.0)).toMatchObject({ unlikely: 2, unlikelyGood: 1 });
  });

  it("reports what scoring the first 20, 30, 45 and 60 would have found", () => {
    // Fifty jobs in the order's reverse: the strong ones are the 10th, 25th, 40th and 50th best.
    const strongAt = new Set([10, 25, 40, 50]);
    const list = Array.from({ length: 50 }, (_, i) => {
      const place = 50 - i;
      return job(strongAt.has(place) ? 4.4 : 3.0, false, { ...POSSIBLE, order: 1 - place / 100 });
    });
    const people = [
      { name: "a", software: true, jobs: list },
      { name: "b", software: true, jobs: list },
    ];
    expect(measure(people, 4.0).foundAt).toEqual({ 20: 2, 30: 4, 45: 6, 60: 8 });
  });

  it("puts a job with no fit last in that order, and keeps the list's order among equals", () => {
    const list = [
      job(4.5, false, null),
      ...jobs(20, 3.0, false, POSSIBLE),
      job(4.5, false, POSSIBLE),
    ];
    // The first twenty are the twenty that came first of the 21 equal ones.
    expect(measure([{ name: "a", software: true, jobs: list }], 4.0).foundAt).toEqual({
      20: 0,
      30: 2,
      45: 2,
      60: 2,
    });
  });

  it("measures nobody as nothing", () => {
    expect(measure([], 4.0)).toMatchObject({
      strong: 0,
      strongChosen: 0,
      meanChosen: 0,
      people: [],
    });
  });
});

describe("verdict", () => {
  const judge = (people: CheckedPerson[]) => verdict(measure(people, 4.0));

  it("counts and passes when every measure holds", () => {
    expect(judge(sound())).toEqual({ counts: true, passed: true, why: [] });
  });

  it("passes at nine in ten", () => {
    // Ten people with ten strong jobs each: a hundred in all.
    const finding = (first: number) =>
      judge(
        sound().map((p, i) => person(p.name, { found: i === 0 ? first : 9, software: p.software })),
      );
    expect(finding(9).passed).toBe(true);
    const short = finding(8);
    expect(short.passed).toBe(false);
    expect(short.why).toEqual([
      "89 of 100 jobs scored 4.0 or more were chosen; it must be 9 in 10 or more",
    ]);
  });

  it("fails when one person has under two in three", () => {
    const people = [person("Asha", { strong: 3, found: 1 }), ...sound()];
    const result = judge(people);
    // 101 of 103 overall.
    expect(result).toMatchObject({ counts: true, passed: false });
    expect(result.why).toEqual([
      "Asha: 1 of 3 jobs scored 4.0 or more were chosen; it must be 2 in 3 or more for each person",
    ]);
    expect(judge([person("Asha", { strong: 3, found: 2 }), ...sound()]).passed).toBe(true);
  });

  it("does not hold a person with fewer than three strong jobs to two in three", () => {
    expect(judge([person("Asha", { strong: 2, found: 0 }), ...sound()]).passed).toBe(true);
  });

  it("fails when the chosen sets average more than thirty", () => {
    expect(
      judge(sound().map((p) => person(p.name, { picked: 30, software: p.software }))).passed,
    ).toBe(true);
    const wide = judge(sound().map((p) => person(p.name, { picked: 31, software: p.software })));
    expect(wide.passed).toBe(false);
    expect(wide.why).toEqual(["the chosen sets average 31 jobs; it must be 30 or fewer"]);
  });

  it("fails when too many unlikely jobs were good", () => {
    // Twenty of the first person's weak jobs are labelled unlikely; `good` of them scored 3.6.
    const withUnlikely = (good: number): CheckedPerson[] => {
      const [first, ...rest] = sound() as [CheckedPerson, ...CheckedPerson[]];
      const labelled = [
        ...jobs(good, 3.6, false, UNLIKELY),
        ...jobs(20 - good, 2.0, false, UNLIKELY),
      ];
      return [{ ...first, jobs: [...first.jobs.slice(0, 80), ...labelled] }, ...rest];
    };
    expect(judge(withUnlikely(1)).passed).toBe(true);
    const bad = judge(withUnlikely(2));
    expect(bad.passed).toBe(false);
    expect(bad.why).toEqual([
      "2 of 20 jobs labelled unlikely scored 3.6 or more; it must be 1 in 20 or fewer",
    ]);
  });

  it("does not count with a list under a hundred jobs", () => {
    const result = judge([person("Asha", { size: 99 }), ...sound()]);
    expect(result.counts).toBe(false);
    expect(result.why).toEqual(["Asha's list has 99 jobs; every list needs 100 or more"]);
  });

  it("does not count with fewer than sixty strong jobs", () => {
    const result = judge(sound().map((p) => person(p.name, { strong: 5, software: p.software })));
    expect(result.counts).toBe(false);
    expect(result.why).toEqual(["50 jobs scored 4.0 or more; the check needs 60 or more"]);
  });

  it("does not count without six people who have three strong jobs", () => {
    const people = sound().map((p, i) =>
      person(p.name, { strong: i < 5 ? 20 : 2, software: i < 2 }),
    );
    const result = judge(people);
    expect(result.counts).toBe(false);
    expect(result.why).toEqual([
      "5 people have three or more jobs scored 4.0 or more; the check needs six or more",
    ]);
  });

  it("does not count without three people outside software who have three strong jobs", () => {
    const people = sound().map((p, i) => person(p.name, { software: i < 8 }));
    const result = judge(people);
    expect(result.counts).toBe(false);
    expect(result.why).toEqual([
      "2 people outside software have three or more jobs scored 4.0 or more; the check needs three or more",
    ]);
  });

  it("says everything that is wrong, what keeps it from counting first", () => {
    const result = judge([person("Asha", { size: 50, strong: 3, found: 0, picked: 40 })]);
    expect(result).toMatchObject({ counts: false, passed: false });
    expect(result.why).toHaveLength(7);
    expect(result.why[0]).toBe("Asha's list has 50 jobs; every list needs 100 or more");
  });

  it("writes the line as the report's own, at 4.2 too", () => {
    const result = verdict(
      measure(
        sound().map((p) => person(p.name, { strong: 5, software: p.software })),
        4.2,
      ),
    );
    expect(result.why).toEqual(["50 jobs scored 4.2 or more; the check needs 60 or more"]);
  });
});

describe("exitCodeOf", () => {
  it("is 0 for passed, 1 for failed, and 2 whenever the check does not count", () => {
    expect(exitCodeOf({ counts: true, passed: true, why: [] })).toBe(0);
    expect(exitCodeOf({ counts: true, passed: false, why: ["x"] })).toBe(1);
    expect(exitCodeOf({ counts: false, passed: true, why: ["x"] })).toBe(2);
    expect(exitCodeOf({ counts: false, passed: false, why: ["x"] })).toBe(2);
  });
});

describe("formatReport", () => {
  it("prints the totals, each person and the trade", () => {
    const text = formatReport(
      measure([person("Asha", { strong: 4, found: 3, picked: 21, software: false })], 4.0),
    ).join("\n");
    expect(text).toContain("Jobs scored 4.0 or more: 4, of which chosen: 3 (75%)");
    expect(text).toContain("Chosen set, on average: 21 jobs");
    expect(text).toContain("Labelled unlikely: 0, of which scored 3.6 or more: 0");
    expect(text).toContain("Found by scoring the first 20: 4, 30: 4, 45: 4, 60: 4");
    expect(text).toContain(
      "Asha (outside software): 100 jobs, 4 scored 4.0 or more, 3 of them chosen, 21 chosen in all",
    );
  });

  it("prints no share of nothing", () => {
    expect(formatReport(measure([], 4.0)).join("\n")).toContain(
      "Jobs scored 4.0 or more: 0, of which chosen: 0",
    );
  });
});

describe("pickAtRandom", () => {
  const items = Array.from({ length: 500 }, (_, i) => i);

  it("keeps the number asked for, each once, in the order they were in", () => {
    const kept = pickAtRandom(items, 200, 7);
    expect(kept).toHaveLength(200);
    expect(new Set(kept).size).toBe(200);
    expect(kept).toEqual([...kept].sort((a, b) => a - b));
  });

  it("keeps the same ones for the same seed, and others for another", () => {
    expect(pickAtRandom(items, 200, 7)).toEqual(pickAtRandom(items, 200, 7));
    expect(pickAtRandom(items, 200, 7)).not.toEqual(pickAtRandom(items, 200, 8));
  });

  it("does not just take the first ones", () => {
    expect(pickAtRandom(items, 200, 7)).not.toEqual(items.slice(0, 200));
  });

  it("keeps a list that is short enough whole", () => {
    expect(pickAtRandom([1, 2, 3], 200, 7)).toEqual([1, 2, 3]);
    expect(pickAtRandom([], 200, 7)).toEqual([]);
  });
});
