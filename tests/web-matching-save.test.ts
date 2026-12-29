import { describe, expect, it } from "vitest";

import { buildMatchingPrefs } from "../web/lib/matching-defaults.ts";
import { matchingSave, placeError, type MatchingDraft } from "../web/lib/matching-save.ts";

const draft = (edits: Partial<MatchingDraft> = {}): MatchingDraft => ({
  titles: ["Data Engineer"],
  avoid: ["sales"],
  setups: ["remote", "hybrid", "on_site"],
  locations: { value: ["Berlin"], text: "" },
  eligible: ["Germany"],
  ...edits,
});

describe("the roles and places Job preferences saves", () => {
  const built = (locations: string[], eligibleLocations: string[]) => ({
    ok: true,
    matching: buildMatchingPrefs({
      titles: ["Data Engineer"],
      avoid: ["sales"],
      setups: ["remote", "hybrid", "on_site"],
      locations,
      eligibleLocations,
    }),
  });

  it("saves the lists as they are when nothing is left in the box, and keeps old eligible places", () => {
    expect(matchingSave(draft())).toEqual(built(["Berlin"], ["Germany"]));
  });

  it("adds places that were typed but not added", () => {
    const typed = draft({
      locations: { value: ["Berlin"], text: " São Paulo " },
    });
    const saved = matchingSave(typed);
    expect(saved).toEqual(built(["Berlin", "São Paulo"], ["Germany"]));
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
  });
});

describe("the work setups Job preferences saves", () => {
  it("saves nothing with none ticked, and asks for one before a place", () => {
    const error = "Pick at least one.";
    const bad = { value: [], text: "94107" };
    expect(matchingSave(draft({ setups: [], locations: bad }))).toMatchObject({ box: "locations" });
    expect(matchingSave(draft({ setups: [] }))).toEqual({ ok: false, box: "setups", error });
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
