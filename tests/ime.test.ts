import { describe, expect, it } from "vitest";

import { isComposing } from "../web/lib/ime.ts";

const key = (nativeEvent: { isComposing: boolean }, keyCode = 13) => ({ nativeEvent, keyCode });

describe("isComposing", () => {
  it("is true while an input method is choosing a word", () => {
    expect(isComposing(key({ isComposing: true }))).toBe(true);
    // Safari ends the composition before the Enter that confirms it, and marks that key 229.
    expect(isComposing(key({ isComposing: false }, 229))).toBe(true);
  });

  it("is false for an ordinary key", () => {
    expect(isComposing(key({ isComposing: false }))).toBe(false);
  });
});
