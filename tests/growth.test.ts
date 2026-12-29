import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { growth, LINEAR } from "./helpers/growth.js";

describe("growth, which the linear-time tests rely on", () => {
  let now = 0;
  let runs = 0;
  /** Takes `ms` milliseconds on a clock that only this moves. */
  const work = (ms: number): void => {
    now += ms;
    runs += 1;
  };

  beforeEach(() => {
    now = 0;
    runs = 0;
    vi.spyOn(process, "cpuUsage").mockImplementation((since) => ({
      user: now * 1000 - (since?.user ?? 0),
      system: 0,
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes linear work after one run of the larger size", () => {
    expect(growth((size) => work(size), 10)).toBe(8);
    expect(runs).toBe(4);
  });

  it("fails quadratic work", () => {
    expect(growth((size) => work(size * size), 10)).toBe(64);
    expect(LINEAR).toBeLessThan(64);
  });

  it("doesn't count one pause of the machine", () => {
    // The fourth run is the first of the larger size.
    expect(growth((size) => work(runs === 3 ? 1_000 : size), 10)).toBe(8);
  });

  it("doesn't repeat a run that took seconds", () => {
    expect(growth((size) => work(size ** 4), 10)).toBe(4_096);
    expect(runs).toBe(4);
  });
});
