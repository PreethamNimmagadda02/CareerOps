import { APIConnectionError, APIUserAbortError } from "openai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { askMany, NoAnswers } from "../src/lib/ask-many.js";

/** An error as the AI client throws it. */
const httpError = (status: number, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`HTTP ${status}`), { status, headers: new Headers(headers) });
const refused = (seconds?: number) =>
  httpError(429, seconds === undefined ? {} : { "retry-after": String(seconds) });
const timedOut = () => new APIUserAbortError();
const good = (answer: string) => answer !== "";

/** A service that answers a second after it is asked, unless the script says otherwise. */
function service(reply: (call: number, prompt: string) => string | Error = () => "ok") {
  const calls: { prompt: string; at: number }[] = [];
  let going = 0;
  let most = 0;
  const send = async (prompt: string) => {
    const call = calls.push({ prompt, at: Date.now() - start }) - 1;
    going += 1;
    most = Math.max(most, going);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    going -= 1;
    const outcome = reply(call, prompt);
    if (outcome instanceof Error) throw outcome;
    return outcome;
  };
  return { send, calls, most: () => most };
}

const start = Date.UTC(2026, 11, 31);
beforeEach(() => void vi.useFakeTimers({ now: start }));
afterEach(() => vi.useRealTimers());

const prompts = (count: number) => Array.from({ length: count }, (_, i) => `p${i}`);
/** Every ask's outcome, once all are settled. */
async function settle(asks: Promise<string>[]) {
  const all = Promise.allSettled(asks);
  await vi.runAllTimersAsync();
  return all;
}
const reasons = (outcomes: PromiseSettledResult<string>[]) =>
  outcomes.map((o) => (o.status === "rejected" ? o.reason : null));

describe("askMany", () => {
  it("never has more than `atOnce` calls going, and takes the asks in order", async () => {
    const { send, calls, most } = service();
    const ask = askMany({ send, atOnce: 40 });
    const outcomes = await settle(prompts(100).map((p) => ask(p, good)));
    expect(outcomes.every((o) => o.status === "fulfilled" && o.value === "ok")).toBe(true);
    expect(most()).toBe(40);
    expect(calls.map((c) => c.prompt)).toEqual(prompts(100));
  });

  it("asks again after a timeout, three tries in all", async () => {
    const error = timedOut();
    const { send, calls } = service(() => error);
    const [outcome] = await settle([askMany({ send, atOnce: 40 })("p", good)]);
    expect(calls).toHaveLength(3);
    expect(outcome).toEqual({ status: "rejected", reason: error });
  });

  it("asks again when the answer isn't usable", async () => {
    const once = service((call) => (call === 0 ? "" : "fine"));
    expect(await settle([askMany({ send: once.send, atOnce: 1 })("p", good)])).toEqual([
      { status: "fulfilled", value: "fine" },
    ]);
    const never = service(() => "");
    const [outcome] = await settle([askMany({ send: never.send, atOnce: 1 })("p", good)]);
    expect(outcome!.status).toBe("rejected");
    expect(never.calls).toHaveLength(3);
  });

  it("asks again after a failure of the service", async () => {
    const { send } = service((call) => (call < 2 ? httpError(503) : "ok"));
    const [outcome] = await settle([askMany({ send, atOnce: 1 })("p", good)]);
    expect(outcome!.status).toBe("fulfilled");
  });

  it.each([
    ["503s", () => httpError(503)],
    ["dropped connections", () => new APIConnectionError({ message: "Connection error." })],
  ])(
    "loses no question to %s that last a while, and goes on with the first ones",
    async (_, trouble) => {
      // Everything asked in the first 20 seconds fails at once.
      const answered: string[] = [];
      const calls: number[] = [];
      const send = async (prompt: string) => {
        calls.push(Date.now() - start);
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (Date.now() - start < 20_000) throw trouble();
        await new Promise((resolve) => setTimeout(resolve, 1000));
        answered.push(prompt);
        return "ok";
      };
      const ask = askMany({ send, atOnce: 40 });
      const outcomes = await settle(prompts(324).map((p) => ask(p, good)));
      expect(reasons(outcomes).filter(Boolean)).toEqual([]);
      expect(answered.slice(0, 40).filter((p) => Number(p.slice(1)) < 60).length).toBeGreaterThan(
        35,
      );
      // It waits a second between looks, instead of asking all over again.
      expect(calls.filter((at) => at < 20_000).length).toBeLessThan(120);
    },
  );

  it("doesn't let one question that always fails hold up the others", async () => {
    const calls: string[] = [];
    const send = async (prompt: string) => {
      calls.push(prompt);
      await new Promise((resolve) => setTimeout(resolve, prompt === "p3" ? 5 : 1000));
      if (prompt === "p3") throw httpError(500);
      return "ok";
    };
    const ask = askMany({ send, atOnce: 4 });
    const outcomes = await settle(prompts(60).map((p) => ask(p, good)));
    expect(outcomes.map((o) => o.status).filter((s) => s === "rejected")).toHaveLength(1);
    expect(outcomes[3]).toMatchObject({ status: "rejected", reason: { status: 500 } });
    expect(calls.filter((p) => p === "p3").length).toBeLessThan(10);
    expect(Date.now() - start).toBeLessThan(40_000);
  });

  it("gives up on a service that fails for 2 minutes", async () => {
    const { send } = service(() => httpError(503));
    const outcomes = await settle(prompts(60).map((p) => askMany({ send, atOnce: 40 })(p, good)));
    expect(reasons(outcomes).every((reason) => reason instanceof NoAnswers)).toBe(true);
    expect(Date.now() - start).toBeLessThan(125_000);
  });

  it("doesn't repeat a request that can't succeed", async () => {
    const { send, calls } = service(() => httpError(401));
    const [outcome] = await settle([askMany({ send, atOnce: 1 })("p", good)]);
    expect(outcome!.status).toBe("rejected");
    expect(calls).toHaveLength(1);
  });

  it("waits as told after a refusal, and goes on with half as many", async () => {
    // The first forty are answered, but one of the next is refused. The answers to the others say
    // nothing about half as many: they were asked before.
    const { send, calls } = service((call) => (call === 40 ? refused(20) : "ok"));
    const ask = askMany({ send, atOnce: 40 });
    const all = Promise.allSettled(prompts(200).map((p) => ask(p, good)));
    await vi.advanceTimersByTimeAsync(2000);
    const before = calls.length;
    await vi.advanceTimersByTimeAsync(19_500);
    expect(calls).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(before + 20);
    expect(calls[before]!.at).toBe(22_000);
    expect(calls[before]!.prompt).toBe("p40");
    await vi.runAllTimersAsync();
    expect((await all).every((o) => o.status === "fulfilled")).toBe(true);
  });

  it("waits a second when the refusal doesn't say", async () => {
    const { send, calls } = service((call) => (call === 0 ? refused() : "ok"));
    await settle([askMany({ send, atOnce: 1 })("p", good)]);
    expect(calls.map((c) => c.at)).toEqual([0, 2000]);
  });

  it("speeds up again with every answer, to `atOnce` and no further", async () => {
    // Eight are refused, then the four and the two and the one that follow.
    const { send, calls } = service((call) => (call < 14 ? refused(1) : "ok"));
    const ask = askMany({ send, atOnce: 8 });
    await settle(prompts(40).map((p) => ask(p, good)));
    const startedAt = (second: number) => calls.filter(({ at }) => at === second * 1000).length;
    expect([0, 2, 4].map(startedAt)).toEqual([8, 4, 2]);
    expect([6, 7, 8, 9, 10].map(startedAt)).toEqual([1, 2, 4, 8, 8]);
  });

  it("halves once for refusals of calls sent together", async () => {
    const { send, calls } = service((call) => (call < 40 ? refused(1) : "ok"));
    const ask = askMany({ send, atOnce: 40 });
    const all = Promise.allSettled(prompts(80).map((p) => ask(p, good)));
    await vi.advanceTimersByTimeAsync(2500);
    expect(calls).toHaveLength(40 + 20);
    await vi.runAllTimersAsync();
    await all;
  });

  it("goes on halving while it is refused, down to one at a time", async () => {
    const { send, calls } = service((call) => (call < 8 ? refused(1) : "ok"));
    const ask = askMany({ send, atOnce: 4 });
    const outcomes = await settle(prompts(12).map((p) => ask(p, good)));
    expect(outcomes.every((o) => o.status === "fulfilled")).toBe(true);
    // Four refused, then two, then one, and one again.
    expect(calls.slice(0, 9).map((c) => c.at)).toEqual([0, 0, 0, 0, 2000, 2000, 4000, 6000, 8000]);
  });

  it("doesn't count a refusal as a try", async () => {
    const { send, calls } = service((call) => (call < 4 ? refused(1) : "ok"));
    const [outcome] = await settle([askMany({ send, atOnce: 1 })("p", good)]);
    expect(outcome!.status).toBe("fulfilled");
    expect(calls).toHaveLength(5);
  });

  it("gives up after 2 minutes without one answer", async () => {
    const { send } = service(() => refused(10));
    const ask = askMany({ send, atOnce: 40 });
    const outcomes = await settle(prompts(60).map((p) => ask(p, good)));
    expect(reasons(outcomes).every((reason) => reason instanceof NoAnswers)).toBe(true);
    expect(Date.now() - start).toBeLessThan(125_000);
  });

  it("starts the 2 minutes again with each answer", async () => {
    // Refused for a minute and a half, answered, and refused as long again.
    const { send } = service(() => {
      const second = (Date.now() - start) / 1000;
      return (second > 90 && second < 100) || second > 190 ? "ok" : refused(5);
    });
    const ask = askMany({ send, atOnce: 1 });
    const outcomes = await settle(prompts(20).map((p) => ask(p, good)));
    expect(reasons(outcomes).every((reason) => reason === null)).toBe(true);
    expect(Date.now() - start).toBeGreaterThan(190_000);
  });

  // Review focus 1: a spent daily quota says "tomorrow".
  it("fails at once when told to wait longer than that", async () => {
    const { send, calls } = service(() => refused(86_400));
    const ask = askMany({ send, atOnce: 40 });
    const outcomes = await settle(prompts(300).map((p) => ask(p, good)));
    expect(reasons(outcomes).every((reason) => reason instanceof NoAnswers)).toBe(true);
    expect(calls).toHaveLength(40);
    expect(Date.now() - start).toBeLessThan(2000);
    await expect(ask("later", good)).rejects.toBeInstanceOf(NoAnswers);
    expect(calls).toHaveLength(40);
  });

  it("leaves no timer running once every ask is settled", async () => {
    const { send } = service();
    await settle([askMany({ send, atOnce: 1 })("p", good)]);
    expect(Date.now() - start).toBe(1000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
