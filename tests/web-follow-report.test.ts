import { describe, expect, it, vi } from "vitest";

import { followReport } from "../web/lib/follow-report.ts";
import type { ReportView } from "../web/lib/report-view.ts";

type State = ReportView["state"];

const view = (state: State): ReportView =>
  state === "ready"
    ? { state, report: { number: "001", markdown: "# Report" } as never }
    : { state };

/** Runs a window against these answers in turn (null: the request failed). */
function open(answers: (State | null)[], closeAfter = Infinity) {
  const asked: string[] = [];
  const shown: State[] = [];
  const wait = vi.fn(async () => {});
  const done = followReport({
    ask: async (method) => {
      asked.push(method);
      const answer = answers[asked.length - 1];
      if (answer === undefined) throw new Error("asked too often");
      if (answer === null) throw new Error("no connection");
      return view(answer);
    },
    show: ({ state }) => shown.push(state),
    wait,
    closed: () => asked.length >= closeAfter,
  });
  return { asked, shown, wait, done };
}

describe("followReport", () => {
  it("shows a report that is there, and asks no more", async () => {
    const { asked, shown, wait, done } = open(["ready"]);
    await done;
    expect(asked).toEqual(["GET"]);
    expect(shown).toEqual(["ready"]);
    expect(wait).not.toHaveBeenCalled();
  });

  it("has a missing one written once, and waits for it", async () => {
    const { asked, shown, wait, done } = open(["none", "writing", "writing", "writing", "ready"]);
    await done;
    expect(asked).toEqual(["GET", "POST", "GET", "GET", "GET"]);
    expect(shown).toEqual(["writing", "writing", "writing", "ready"]);
    expect(wait).toHaveBeenCalledTimes(3);
  });

  it("starts nothing when it is being written already", async () => {
    const { asked, done } = open(["writing", "ready"]);
    await done;
    expect(asked).toEqual(["GET", "GET"]);
  });

  it.each(["failed", "no_text"] as const)("ends at %s", async (state) => {
    for (const answers of [[state], ["none", state], ["writing", state]] as State[][]) {
      const { shown, done } = open(answers);
      await done;
      expect(shown.at(-1)).toBe(state);
    }
  });

  it("calls it failed when it was asked for and still isn't there", async () => {
    const { asked, shown, done } = open(["none", "writing", "none"]);
    await done;
    expect(asked).toEqual(["GET", "POST", "GET"]);
    expect(shown).toEqual(["writing", "failed"]);
  });

  it("shows and asks nothing once the window is closed", async () => {
    const early = open(["none"], 1);
    await early.done;
    expect(early.asked).toEqual(["GET"]);
    expect(early.shown).toEqual([]);

    const later = open(["writing", "ready"], 2);
    await later.done;
    expect(later.shown).toEqual(["writing"]);
  });

  it("doesn't ask when it was closed while waiting", async () => {
    let closed = false;
    const ask = vi.fn(async () => view("writing"));
    await followReport({
      ask,
      show: () => {},
      wait: async () => void (closed = true),
      closed: () => closed,
    });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("tries again after a missed answer, and gives up after three in a row", async () => {
    const once = open(["writing", null, null, "writing", null, "ready"]);
    await once.done;
    expect(once.shown).toEqual(["writing", "writing", "ready"]);

    const lost = open(["writing", null, null, null]);
    await expect(lost.done).rejects.toThrow("no connection");
  });

  it("passes on at once what kept it from starting", async () => {
    const { asked, done } = open(["none", null]);
    await expect(done).rejects.toThrow("no connection");
    expect(asked).toEqual(["GET", "POST"]);
  });
});
