import { describe, expect, it } from "vitest";

import {
  pullOrScroll,
  release,
  restsAt,
  springPath,
  stretch,
  velocity,
} from "../web/lib/sheet-drag.ts";

describe("pullOrScroll", () => {
  const move = (dx: number, dy: number, over: { onHead?: boolean; scrolled?: boolean } = {}) =>
    pullOrScroll({ dx, dy, onHead: false, scrolled: false, ...over });

  it("waits until the finger went 10 px", () => {
    expect(move(0, 9)).toBe("wait");
    expect(move(4, 4)).toBe("wait");
    expect(move(0, 11)).toBe("pull");
  });

  it("leaves a move that goes more sideways than down to the page", () => {
    expect(move(12, 11)).toBe("scroll");
    expect(move(-12, 11, { onHead: true })).toBe("scroll");
  });

  it("scrolls content that can scroll up, and pulls it once it is at its top", () => {
    expect(move(0, 11, { scrolled: true })).toBe("scroll");
    expect(move(0, 11)).toBe("pull");
  });

  it("pulls on the handle and the title wherever the content is", () => {
    expect(move(0, 11, { onHead: true, scrolled: true })).toBe("pull");
    // Up too: the window stretches a little.
    expect(move(0, -11, { onHead: true })).toBe("pull");
  });

  it("scrolls the content when the finger goes up", () => {
    expect(move(0, -11)).toBe("scroll");
  });
});

describe("velocity", () => {
  it("is what the finger did in the last tenth of a second, in px per ms", () => {
    const samples = [
      { y: 0, at: 0 },
      { y: 400, at: 100 },
      { y: 410, at: 300 },
      { y: 430, at: 320 },
      { y: 450, at: 340 },
    ];
    expect(velocity(samples, 340)).toBeCloseTo(1);
  });

  it("isn't less because the screen told of the lifted finger a moment later", () => {
    const flick = [0, 32, 64, 96].map((at) => ({ y: 0.7 * at, at }));
    expect(velocity(flick, 128)).toBeCloseTo(0.7);
    // It was still for longer than that: it had stopped.
    expect(velocity(flick, 250)).toBe(0);
  });

  it("is nothing when the finger rested before it let go, or only touched", () => {
    expect(velocity([{ y: 10, at: 0 }], 0)).toBe(0);
    expect(velocity([], 0)).toBe(0);
    expect(
      velocity(
        [
          { y: 0, at: 0 },
          { y: 300, at: 0 },
        ],
        0,
      ),
    ).toBe(0);
  });
});

describe("release", () => {
  const height = 700;

  it("goes by where a slow pull was let go", () => {
    expect(release({ y: 0.4 * height, v: 0, height })).toBe("open");
    expect(release({ y: 0.6 * height, v: 0, height })).toBe("close");
  });

  it("closes on a flick, however short the way", () => {
    expect(restsAt(70, 1)).toBeCloseTo(569);
    expect(release({ y: 0.1 * height, v: 1, height })).toBe("close");
  });

  it("stays when the finger was going back up", () => {
    expect(release({ y: 0.6 * height, v: -0.1, height })).toBe("open");
  });

  it("stays when it was pulled up", () => {
    expect(release({ y: -40, v: 0, height })).toBe("open");
  });
});

describe("stretch", () => {
  it("gives less and less, and never the whole height", () => {
    const at = [50, 100, 200, 400, 4000].map((over) => stretch(over, 700));
    expect(at[0]).toBeLessThan(50 * 0.56);
    for (let i = 1; i < at.length; i += 1) expect(at[i]).toBeGreaterThan(at[i - 1] as number);
    expect(at.at(-1)).toBeLessThan(700);
    expect(stretch(0, 700)).toBe(0);
  });
});

describe("springPath", () => {
  it("goes from one place to the other, and is calm at the end", () => {
    const { at, duration } = springPath({ from: 200, to: 0, velocity: 0 });
    expect(at[0]).toBe(200);
    expect(at.at(-1)).toBe(0);
    expect(duration).toBeGreaterThan(200);
    expect(duration).toBeLessThan(700);
    // No bounce from a standing start.
    expect(Math.min(...at)).toBeGreaterThanOrEqual(0);
    for (let i = 1; i < at.length; i += 1) expect(at[i]).toBeLessThanOrEqual(at[i - 1] as number);
  });

  it("goes on at the finger's speed", () => {
    const { at, duration } = springPath({ from: 100, to: 700, velocity: 2 });
    const step = duration / (at.length - 1);
    expect(((at[1] as number) - 100) / step).toBeGreaterThan(1.7);
    expect(at.at(-1)).toBe(700);
  });

  it("stops where it is out of sight, without the slow end of the way", () => {
    const whole = springPath({ from: 420, to: 875, velocity: 0 });
    const cut = springPath({ from: 420, to: 875, velocity: 0, until: 700 });
    expect(cut.at.at(-1)).toBe(700);
    expect(cut.duration).toBeLessThan(whole.duration / 2);
  });

  it("has somewhere to go even when it is there already", () => {
    expect(springPath({ from: 0, to: 0, velocity: 0 }).at.length).toBeGreaterThan(1);
  });
});
