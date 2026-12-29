import { describe, expect, it } from "vitest";

import { placeError } from "../web/lib/matching-save.ts";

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
