import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  followScores,
  holdOrder,
  inListAfter,
  landingDelays,
  mergeScored,
  newScores,
  type ListEvent,
} from "../web/lib/live-scores.ts";
import type { Application } from "../web/lib/types.ts";

const row = (num: string, score: number | null = null) => ({ num, score }) as Application;
const rows = (...names: string[]) => names.map((num) => row(num));
const nums = (apps: Application[]) => apps.map((app) => app.num);

describe("mergeScored", () => {
  it("puts scored rows in the place of the ones they were, and unknown ones at the end", () => {
    const merged = mergeScored(rows("a", "b", "c"), [row("d", 3), row("b", 4)]);
    expect(merged).toEqual([row("a"), row("b", 4), row("c"), row("d", 3)]);
  });

  it("gives the same list back when nothing was scored", () => {
    const apps = rows("a", "b");
    expect(mergeScored(apps, [])).toBe(apps);
  });
});

describe("newScores", () => {
  it("names the jobs whose score the list doesn't show yet", () => {
    const shown = [row("a", 4), row("b"), row("c", 2), row("d")];
    // Each question covers some seconds the last one covered too: "a" comes again.
    const read = [row("a", 4), row("b", 3), row("c", 5), row("d"), row("e", 1)];
    expect(newScores(shown, read)).toEqual(["b", "c", "e"]);
  });
});

describe("landingDelays", () => {
  it("lets the scores follow each other down the list, whatever order they came in", () => {
    expect([...landingDelays(["a", "b", "c", "d"], ["d", "b"])]).toEqual([
      ["b", 0],
      ["d", 40],
    ]);
  });

  it("keeps nobody waiting for more than 0.4 s", () => {
    const many = Array.from({ length: 30 }, (_, i) => String(i));
    const delays = [...landingDelays(many, many).values()];
    expect(delays.slice(9, 13)).toEqual([360, 400, 400, 400]);
  });

  it("has nothing for a job that isn't in the list", () => {
    expect(landingDelays(["a"], ["x"]).size).toBe(0);
  });
});

describe("holdOrder", () => {
  it("keeps rows where they are and puts new ones after them", () =>
    expect(nums(holdOrder(rows("c", "a", "new", "b"), ["a", "b", "gone", "c"]))).toEqual([
      "a",
      "b",
      "c",
      "new",
    ]));
});

describe("inListAfter", () => {
  it.each([
    [false, { type: "enter", pointer: "mouse" }, true],
    [true, { type: "leave", pointer: "mouse" }, false],
    [false, { type: "down", inside: true }, true],
    // A finger that lifts "leaves" too. Only a tap elsewhere ends it.
    [true, { type: "leave", pointer: "touch" }, true],
    [true, { type: "down", inside: false }, false],
    [false, { type: "focus", inside: true, visible: true }, true],
    [false, { type: "focus", inside: true, visible: false }, false],
    [true, { type: "focus", inside: false, visible: true }, false],
    // A window that closes gives the focus back to the page without the keyboard.
    [true, { type: "focus", inside: false, visible: false }, true],
    [true, { type: "focus", inside: true, visible: false }, true],
  ])("in the list: %s after %j is %s", (before, event, after) =>
    expect(inListAfter(before, event as ListEvent)).toBe(after),
  );

  // The report's window lies over the list. Its reader comes back to the row they opened it from.
  it.each([
    { type: "leave", pointer: "mouse" },
    { type: "down", inside: false },
    { type: "focus", inside: false, visible: true },
  ] satisfies ListEvent[])("%j over an open window changes nothing", (event) => {
    expect(inListAfter(true, event, true)).toBe(true);
    expect(inListAfter(false, event, true)).toBe(false);
  });
});

describe("followScores", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Follows a run for `forMs`, with questions that take `askMs`. */
  async function follow(forMs: number, askMs = 0, fails: (n: number) => boolean = () => false) {
    const start = Date.now();
    const at = () => (Date.now() - start) / 1000;
    const asked: number[] = [];
    const numbers: number[] = [];
    let going = 0;
    let most = 0;
    const done = followScores({
      ask: async () => {
        asked.push(at());
        most = Math.max(most, ++going);
        if (askMs > 0) await new Promise((resolve) => setTimeout(resolve, askMs));
        going -= 1;
        if (fails(asked.length)) throw new Error("no connection");
      },
      numbers: async () => {
        numbers.push(at());
        if (fails(numbers.length)) throw new Error("no connection");
      },
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      stopped: () => at() * 1000 >= forMs,
    });
    await vi.advanceTimersByTimeAsync(forMs + 10_000);
    await done;
    return { asked, numbers, most };
  }

  it("asks at once and every 2 seconds, and reads the numbers every 10", async () => {
    const { asked, numbers } = await follow(21_000);
    expect(asked).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
    expect(numbers).toEqual([10, 20]);
  });

  it("never has two questions going", async () => {
    const { asked, most } = await follow(12_000, 3000);
    expect(most).toBe(1);
    expect(asked).toEqual([0, 5, 10]);
  });

  it("goes on after a failed question", async () => {
    const { asked, numbers } = await follow(21_000, 0, () => true);
    expect(asked).toHaveLength(11);
    expect(numbers).toHaveLength(2);
  });
});
