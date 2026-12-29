import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HOUR = 60 * 60 * 1000;
const feed = (title: string) =>
  `<rss><title>We Work Remotely</title><item><title>${title}</title></item></rss>`;

let listedTitles: () => string[];
const boards = vi.fn();
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", boards);
  vi.resetModules(); // it holds its titles in the module
  ({ listedTitles } = await import("../web/lib/listed-titles.ts"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  boards.mockReset();
});

const settled = () => vi.advanceTimersByTimeAsync(1);

describe("listedTitles", () => {
  it("answers at once, and with the boards' titles once they are read", async () => {
    boards.mockImplementation(async () => new Response(feed("Acme: R&amp;D Engineer")));

    expect(listedTitles()).toEqual([]);
    await settled();

    expect(listedTitles()).toEqual(["R&D Engineer"]);
  });

  it("reads the boards again after six hours, not before", async () => {
    boards.mockImplementation(async () => new Response(feed("Acme: Data Engineer")));
    listedTitles();
    await settled();
    const reads = boards.mock.calls.length;

    await vi.advanceTimersByTimeAsync(5.9 * HOUR);
    listedTitles();
    expect(boards).toHaveBeenCalledTimes(reads);

    await vi.advanceTimersByTimeAsync(0.2 * HOUR);
    listedTitles();
    expect(boards).toHaveBeenCalledTimes(2 * reads);
  });

  it("leaves boards that are down alone for ten minutes", async () => {
    boards.mockRejectedValue(new Error("down"));
    listedTitles();
    await settled();
    const reads = boards.mock.calls.length;

    await vi.advanceTimersByTimeAsync(HOUR / 7);
    expect(listedTitles()).toEqual([]);
    expect(boards).toHaveBeenCalledTimes(reads);

    await vi.advanceTimersByTimeAsync(HOUR / 7);
    listedTitles();
    expect(boards).toHaveBeenCalledTimes(2 * reads);
  });
});
