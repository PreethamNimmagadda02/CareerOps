import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/worker-scaling.js", () => ({ ensureWorkerRunning: vi.fn() }));

import { ensureWorkerRunning } from "../src/lib/worker-scaling.js";
import { wakeWorker } from "../web/lib/wake-worker.ts";
import { WARM_UP_USER } from "../web/lib/warm-up-user.ts";

let now = Date.UTC(2026, 11, 31);
beforeEach(() => {
  // Each test starts an hour later, as the minute is counted for the whole process.
  vi.useFakeTimers({ now: (now += 3_600_000) });
  vi.mocked(ensureWorkerRunning).mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe("wakeWorker", () => {
  it("asks for the worker once a minute, whoever visits", async () => {
    await wakeWorker("user-1");
    await wakeWorker("user-1");
    vi.advanceTimersByTime(59_000);
    await wakeWorker("user-2");
    expect(ensureWorkerRunning).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2_000);
    await wakeWorker("user-2");
    expect(ensureWorkerRunning).toHaveBeenCalledTimes(2);
  });

  it("doesn't take a new server's visit to its own pages for one", async () => {
    await wakeWorker(WARM_UP_USER.id);
    expect(ensureWorkerRunning).not.toHaveBeenCalled();
    await wakeWorker("user-1");
    expect(ensureWorkerRunning).toHaveBeenCalledTimes(1);
  });

  it("never fails the visit", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(ensureWorkerRunning).mockRejectedValue(new TypeError("no credentials for user-1"));
    await expect(wakeWorker("user-1")).resolves.toBeUndefined();
    expect(logged.mock.calls).toEqual([
      ["[wake-worker] couldn't ask for the worker:", "TypeError"],
    ]);
  });
});
