import { describe, expect, it } from "vitest";

import { glides, type Place } from "../web/lib/glide.ts";

const VIEW = { top: 0, bottom: 800 };
const row = (top: number, height = 60): Place => ({ top, height });
const places = (rows: Record<string, Place>) => new Map(Object.entries(rows));

const glide = (before: Record<string, Place>, after: Record<string, Place>) =>
  glides(places(before), places(after), VIEW);

describe("glides", () => {
  it("starts a row where it was and ends it at its place", () => {
    expect(glide({ a: row(100), b: row(160) }, { b: row(100), a: row(300) })).toEqual([
      { key: "b", from: 60, to: 0, fade: false },
      { key: "a", from: -200, to: 0, fade: false },
    ]);
  });

  it("leaves a row alone that hardly moved, or that nobody sees before or after", () => {
    expect(glide({ a: row(100) }, { a: row(100.6) })).toEqual([]);
    expect(glide({ a: row(5000) }, { a: row(900) })).toEqual([]);
    expect(glide({ a: row(-500) }, { a: row(2000) })).toEqual([]);
  });

  it("takes a row that leaves the screen just past its edge, not all the way", () => {
    // Just below the view at 800; its place is at 6000.
    expect(glide({ a: row(100) }, { a: row(6000) })).toEqual([
      { key: "a", from: -5900, to: -5200, fade: false },
    ]);
    // Just above it: 60 high, so at -60.
    expect(glide({ a: row(100) }, { a: row(-3000) })).toEqual([
      { key: "a", from: 3100, to: 2940, fade: false },
    ]);
  });

  it("brings a row in from just past the edge, however far away it was", () => {
    expect(glide({ a: row(6000) }, { a: row(300) })).toEqual([
      { key: "a", from: 500, to: 0, fade: false },
    ]);
    expect(glide({ a: row(-3000) }, { a: row(300) })).toEqual([
      { key: "a", from: -360, to: 0, fade: false },
    ]);
  });

  it("fades in a row that wasn't drawn before, when it is on the screen", () => {
    expect(glide({}, { a: row(100), b: row(3000) })).toEqual([
      { key: "a", from: 0, to: 0, fade: true },
    ]);
  });

  it("has nothing to do for a row that is gone", () => {
    expect(glide({ a: row(100) }, {})).toEqual([]);
  });
});
