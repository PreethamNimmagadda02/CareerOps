import { describe, expect, it } from "vitest";

import { buildMatchingPrefs } from "../web/lib/matching-defaults.ts";
import { matchingSave, placeError, type MatchingDraft } from "../web/lib/matching-save.ts";

const draft = (edits: Partial<MatchingDraft> = {}): MatchingDraft => ({
  titles: ["Data Engineer"],
  avoid: ["sales"],
  remoteOk: true,
  locations: { value: ["Berlin"], text: "" },
  eligible: { value: ["Germany"], text: "" },
  ...edits,
});

describe("what the Job Matching section saves", () => {
  const built = (locations: string[], eligibleLocations: string[]) => ({
    ok: true,
    matching: buildMatchingPrefs({
      titles: ["Data Engineer"],
      avoid: ["sales"],
      remoteOk: true,
      locations,
      eligibleLocations,
    }),
  });

  it("saves the lists as they are when nothing is left in a box", () => {
    expect(matchingSave(draft())).toEqual(built(["Berlin"], ["Germany"]));
  });

  it("adds places that were typed but not added", () => {
    const typed = draft({
      locations: { value: ["Berlin"], text: " São Paulo " },
      eligible: { value: [], text: "Brazil" },
    });
    const saved = matchingSave(typed);
    expect(saved).toEqual(built(["Berlin", "São Paulo"], ["Brazil"]));
    // One already listed is saved once, however it is written.
    const again = draft({ locations: { value: ["Berlin"], text: "berlin" } });
    expect(matchingSave(again)).toEqual(built(["Berlin"], ["Germany"]));
  });

  it("saves nothing when the text can't be a place, and says which box", () => {
    const error = "Enter a city or country.";
    const bad = { value: ["Berlin"], text: "94107" };
    expect(matchingSave(draft({ locations: bad }))).toEqual({
      ok: false,
      box: "locations",
      error,
    });
    expect(matchingSave(draft({ eligible: bad }))).toEqual({ ok: false, box: "eligible", error });
  });
});

describe("placeError", () => {
  it("takes any name, since the tables don't list every town", () => {
    for (const place of ["Berlin", "Ulm", "東京", "الرياض", "Mwanza", "Paris 9e", "", "  "]) {
      expect(placeError(place), place).toBeNull();
    }
  });

  it("refuses text with no letters", () => {
    for (const text of ["12345", "?", "--", "🙂"]) {
      expect(placeError(text), text).toBe("Enter a city or country.");
    }
  });
});
