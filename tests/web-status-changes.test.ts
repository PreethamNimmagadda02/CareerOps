import { beforeEach, describe, expect, it } from "vitest";

import {
  focusAfterMove,
  statusChanges,
  type SavedChange,
  type Shown,
  type UndoneChange,
} from "../web/lib/status-changes.ts";
import type { Application } from "../web/lib/types.ts";

/** A server whose answers come when the test says so, in the order they were asked for. */
function server() {
  const asked: string[] = [];
  const waiting: { answer: (value: never) => void; fail: (err: Error) => void }[] = [];
  const ask = <T>(what: string) =>
    new Promise<T>((answer, fail) => {
      asked.push(what);
      waiting.push({ answer: answer as (value: never) => void, fail });
    });
  return {
    asked,
    save: (num: string, status: string) => ask<SavedChange>(`save ${num} ${status}`),
    undo: (num: string, changeId: string) => ask<UndoneChange>(`undo ${num} ${changeId}`),
    /** Answers the oldest question, and lets what follows from it happen. */
    async answers(value: SavedChange | UndoneChange) {
      waiting.shift()?.answer(value as never);
      await settle();
    },
    async fails(message: string) {
      waiting.shift()?.fail(new Error(message));
      await settle();
    },
  };
}
const settle = () => new Promise((done) => setTimeout(done, 0));

const AT = "2026-12-31T08:00:00.000Z";
const NEW: Shown = { status: "Evaluated", appliedAt: null };
const job = (num: string, now: Shown = NEW) => ({ num, ...now });
const saved = (status: string, changeId: string | null = "c1"): SavedChange => ({
  status,
  appliedAt: status === "Evaluated" ? null : AT,
  changeId,
});

let api: ReturnType<typeof server>;
let shown: string[];
let changes: ReturnType<typeof statusChanges>;
beforeEach(() => {
  api = server();
  shown = [];
  changes = statusChanges({
    save: api.save,
    undo: api.undo,
    show: (num, now) => shown.push(`${num} ${now.status}${now.appliedAt ? " dated" : ""}`),
  });
});

describe("a status change", () => {
  it("shows at once, and gets its applied date when it is saved", async () => {
    const done = changes.change(job("a"), "Applied");
    expect(shown).toEqual(["a Applied"]);
    await settle();
    expect(api.asked).toEqual(["save a Applied"]);

    await api.answers(saved("Applied"));
    expect(shown).toEqual(["a Applied", "a Applied dated"]);
    expect(await done).toEqual({ state: "saved" });
  });

  it("goes back to what is saved when it can't be saved", async () => {
    const done = changes.change(job("a"), "Applied");
    await settle();
    await api.fails("connection lost");
    expect(shown.at(-1)).toBe("a Evaluated");
    expect(await done).toEqual({ state: "failed", message: "connection lost" });
  });

  it("shows another change that won, and says so", async () => {
    const done = changes.change(job("a"), "Applied");
    await settle();
    await api.answers(saved("Interview", null));
    expect(shown.at(-1)).toBe("a Interview dated");
    expect(await done).toEqual({ state: "elsewhere", status: "Interview" });
  });

  it("saves two quick changes to one job in order, and shows only the last", async () => {
    const first = changes.change(job("a"), "Applied");
    const second = changes.change(job("a", { status: "Applied", appliedAt: null }), "Interview");
    await settle();
    expect(api.asked).toEqual(["save a Applied"]);

    await api.answers(saved("Applied"));
    expect(api.asked).toEqual(["save a Applied", "save a Interview"]);
    expect(shown).toEqual(["a Applied", "a Interview"]);
    expect(await first).toEqual({ state: "overtaken" });

    await api.fails("connection lost");
    expect(shown.at(-1)).toBe("a Applied dated");
    expect(await second).toMatchObject({ state: "failed" });
  });

  it("doesn't let one job wait for another", async () => {
    void changes.change(job("a"), "Applied");
    void changes.change(job("b"), "SKIP");
    await settle();
    expect(api.asked).toEqual(["save a Applied", "save b SKIP"]);
  });
});

describe("taking it back", () => {
  it("shows the job as it was at once, and names the change to the server", async () => {
    void changes.change(job("a"), "Applied");
    await settle();
    await api.answers(saved("Applied", "c7"));

    const done = changes.undo("a");
    expect(shown.at(-1)).toBe("a Evaluated");
    await settle();
    expect(api.asked.at(-1)).toBe("undo a c7");
    await api.answers({ undone: true, ...NEW });
    expect(shown.at(-1)).toBe("a Evaluated");
    expect(await done).toEqual({ state: "saved" });
  });

  it("waits for the change to be saved first", async () => {
    void changes.change(job("a"), "Applied");
    const done = changes.undo("a");
    await settle();
    expect(api.asked).toEqual(["save a Applied"]);
    await api.answers(saved("Applied", "c7"));
    // The answer must not show the change again.
    expect(shown).toEqual(["a Applied", "a Evaluated"]);
    expect(api.asked.at(-1)).toBe("undo a c7");
    await api.answers({ undone: true, ...NEW });
    expect(await done).toEqual({ state: "saved" });
  });

  it("asks nothing of the server when the change was never saved", async () => {
    void changes.change(job("a"), "Applied");
    const done = changes.undo("a");
    await settle();
    await api.fails("connection lost");
    expect(api.asked).toEqual(["save a Applied"]);
    expect(shown.at(-1)).toBe("a Evaluated");
    expect(await done).toEqual({ state: "saved" });
  });

  it("says so when the job was changed elsewhere since", async () => {
    void changes.change(job("a"), "Applied");
    await settle();
    await api.answers(saved("Applied"));
    const done = changes.undo("a");
    await settle();
    await api.answers({ undone: false, status: "Offer", appliedAt: AT });
    expect(shown.at(-1)).toBe("a Offer dated");
    expect(await done).toEqual({ state: "elsewhere", status: "Offer" });
  });

  it("shows what is saved when the job is gone or the session has ended", async () => {
    void changes.change(job("a"), "Applied");
    await settle();
    await api.answers(saved("Applied"));
    const done = changes.undo("a");
    await settle();
    await api.fails("Application not found");
    expect(shown.at(-1)).toBe("a Applied dated");
    expect(await done).toEqual({ state: "failed", message: "Application not found" });
  });

  it("takes back only the last of two changes", async () => {
    void changes.change(job("a"), "Applied");
    void changes.change(job("a", { status: "Applied", appliedAt: null }), "Interview");
    await settle();
    await api.answers(saved("Applied", "c1"));
    await api.answers(saved("Interview", "c2"));
    void changes.undo("a");
    expect(shown.at(-1)).toBe("a Applied");
    await settle();
    expect(api.asked.at(-1)).toBe("undo a c2");
  });
});

describe("overlay", () => {
  const rows = (status: string) =>
    [{ num: "a", status, normStatus: status.toLowerCase(), appliedAt: null }] as Application[];

  it("keeps a change that isn't saved yet on a list that was read meanwhile", async () => {
    void changes.change(job("a"), "Applied");
    expect(changes.overlay(rows("Evaluated"))[0]).toMatchObject({
      status: "Applied",
      normStatus: "applied",
    });
    await settle();
    await api.answers(saved("Applied"));
    // From here the list knows best: it may have been changed elsewhere.
    expect(changes.overlay(rows("Interview"))[0]).toMatchObject({ status: "Interview" });
  });
});

describe("focusAfterMove", () => {
  const before = ["a", "b", "c", "d"];
  const at = (after: string[], onScreen: boolean, num = "b") =>
    focusAfterMove({ before, after, num, onScreen: () => onScreen });

  it("stays with the job while it can be seen", () => {
    expect(at(["b", "a", "c", "d"], true)).toBe("b");
  });

  it("goes to the job that took its place when it left the screen or the list", () => {
    expect(at(["a", "c", "d", "b"], false)).toBe("c");
    expect(at(["a", "c", "d"], false)).toBe("c");
  });

  it("goes to the one before it when it was the last", () => {
    expect(at(["a", "b", "c"], false, "d")).toBe("c");
  });

  it("has nowhere to go in an empty list", () => {
    expect(at([], false)).toBeNull();
  });
});
