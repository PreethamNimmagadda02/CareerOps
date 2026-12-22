import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// job-signal publishes a "job queued" nudge to Redis. A one-shot CLI that
// publishes must close that connection before it exits, or the open client
// keeps the Node process alive (closeJobSignal). ioredis is mocked here: no
// connection is ever made.

class FakeRedis {
  readonly publish = vi.fn(async () => 1);
  readonly quit = vi.fn(async () => "OK");
  readonly disconnect = vi.fn();
  readonly on = vi.fn();
  readonly subscribe = vi.fn(async () => 1);
  constructor() {
    m.instances.push(this);
  }
}

const m = vi.hoisted(() => ({ instances: [] as unknown[] }));
vi.mock("ioredis", () => ({ Redis: FakeRedis }));

const load = () => import("../src/lib/job-signal.js");
const instances = () => m.instances as FakeRedis[];

let lines: string[];

beforeEach(() => {
  m.instances.length = 0;
  lines = [];
  vi.resetModules(); // the publisher is module state: start every test without one
  vi.stubEnv("REDIS_URL", "redis://localhost:6379");
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    for (const l of String(chunk).split("\n").slice(0, -1)) lines.push(l);
    return true;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("closeJobSignal", () => {
  it("does nothing when there is no REDIS_URL", async () => {
    vi.stubEnv("REDIS_URL", "");
    const { notifyJobQueued, closeJobSignal } = await load();

    await notifyJobQueued();
    await expect(closeJobSignal()).resolves.toBeUndefined();

    expect(instances()).toHaveLength(0);
  });

  it("does nothing when nothing was ever published", async () => {
    const { closeJobSignal } = await load();

    await expect(closeJobSignal()).resolves.toBeUndefined();

    expect(instances()).toHaveLength(0);
  });

  it("quits the publish connection once, after a publish", async () => {
    const { notifyJobQueued, closeJobSignal } = await load();
    await notifyJobQueued();
    expect(instances()).toHaveLength(1);

    await closeJobSignal();

    const [publisher] = instances();
    expect(publisher?.publish).toHaveBeenCalledWith("career-ops:job-queued", "1");
    expect(publisher?.quit).toHaveBeenCalledTimes(1);
    expect(publisher?.disconnect).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
  });

  it("drops the connection when QUIT fails, without throwing", async () => {
    const { notifyJobQueued, closeJobSignal } = await load();
    await notifyJobQueued();
    const [publisher] = instances();
    publisher?.quit.mockRejectedValue(new Error("Connection is closed."));

    await expect(closeJobSignal()).resolves.toBeUndefined();

    expect(publisher?.quit).toHaveBeenCalledTimes(1);
    expect(publisher?.disconnect).toHaveBeenCalledTimes(1);
    expect(lines).toContain(
      "[job-signal] publish client didn't close cleanly: Connection is closed.",
    );
  });

  it("drops the connection when QUIT takes too long, without throwing", async () => {
    vi.useFakeTimers();
    const { notifyJobQueued, closeJobSignal } = await load();
    await notifyJobQueued();
    const [publisher] = instances();
    publisher?.quit.mockReturnValue(new Promise<string>(() => {})); // Redis never answers

    const closing = closeJobSignal();
    await vi.advanceTimersByTimeAsync(999);
    expect(publisher?.disconnect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(closing).resolves.toBeUndefined();

    expect(publisher?.disconnect).toHaveBeenCalledTimes(1);
  });

  it("leaves no timer behind after a clean quit, which would delay the exit", async () => {
    vi.useFakeTimers();
    const { notifyJobQueued, closeJobSignal } = await load();
    await notifyJobQueued();

    await closeJobSignal();

    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not throw when disconnecting fails too", async () => {
    const { notifyJobQueued, closeJobSignal } = await load();
    await notifyJobQueued();
    const [publisher] = instances();
    publisher?.quit.mockRejectedValue(new Error("Connection is closed."));
    publisher?.disconnect.mockImplementation(() => {
      throw new Error("already gone");
    });

    await expect(closeJobSignal()).resolves.toBeUndefined();
  });

  it("is a no-op the second time", async () => {
    const { notifyJobQueued, closeJobSignal } = await load();
    await notifyJobQueued();

    await closeJobSignal();
    await closeJobSignal();

    const [publisher] = instances();
    expect(publisher?.quit).toHaveBeenCalledTimes(1);
    expect(publisher?.disconnect).not.toHaveBeenCalled();
  });

  it("lets a later publish open a fresh connection", async () => {
    const { notifyJobQueued, closeJobSignal } = await load();
    await notifyJobQueued();
    await closeJobSignal();

    await notifyJobQueued();

    expect(instances()).toHaveLength(2);
    expect(instances()[1]?.publish).toHaveBeenCalledTimes(1);
  });

  it("leaves the worker's subscriber alone", async () => {
    const { notifyJobQueued, subscribeJobQueued, closeJobSignal } = await load();
    subscribeJobQueued(() => {});
    await notifyJobQueued();
    expect(instances()).toHaveLength(2);
    const [subscriber, publisher] = instances();

    await closeJobSignal();

    expect(publisher?.quit).toHaveBeenCalledTimes(1);
    expect(subscriber?.quit).not.toHaveBeenCalled();
    expect(subscriber?.disconnect).not.toHaveBeenCalled();
  });
});
