import { describe, expect, it } from "vitest";

import { seenScoreCookie, seenScoreFrom } from "../web/lib/seen-score.ts";
import { shownBefore, wasShown } from "../web/lib/shown-before.ts";

describe("shownBefore", () => {
  it("is false the first time a page's data shows, and true when Back shows the same data", () => {
    const data = { applications: [] };
    expect(shownBefore(data)).toBe(false);
    expect(shownBefore(data)).toBe(true);
  });

  it("can be asked without noting a showing, for a first render", () => {
    const data = { applications: [] };
    expect([wasShown(data), wasShown(data)]).toEqual([false, false]);
    shownBefore(data);
    expect(wasShown(data)).toBe(true);
  });

  it("tells apart two answers with the same content", () => {
    expect(shownBefore({ applications: [] })).toBe(false);
    expect(shownBefore({ applications: [] })).toBe(false);
  });
});

describe("the closed celebration's cookie", () => {
  it("gives back the score it was written with", () => {
    const [pair] = seenScoreCookie(4.6, true).split("; ");
    expect(seenScoreFrom(pair.split("=")[1])).toBe(4.6);
  });

  it("is sent with every request for a year, and only over https where the site has it", () => {
    expect(seenScoreCookie(4, true)).toBe(
      "seen-score=4; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
    );
    expect(seenScoreCookie(4, false)).not.toContain("Secure");
  });

  it("counts a missing or broken value as no score", () => {
    for (const value of [undefined, "", "abc", "NaN"]) expect(seenScoreFrom(value)).toBeNull();
  });
});
