import { describe, expect, it } from "vitest";

import { locationMatch, normalizeMatchingPrefs } from "../src/lib/matching.js";
import { US_GATE_PROFILES, US_GATE_ROWS, type UsGateProfile } from "./helpers/us-gate-fixture.js";

// progress.md:131: the legacy reader's "worldwide" counts only when the place reader found no
// limit, and it called every limit outside a-z worldwide. These name a place abroad.
const NON_LATIN_LIMIT =
  "progress.md:131 (legacy worldwide only when no limit was read): a remote role limited to a place abroad";

/**
 * Results that were true at d2b53ef and are false now, each accepted by a ruling. A row here
 * loses for every profile; keep the list as short as the rulings allow.
 */
const RULED_LOSSES: ReadonlyMap<string, string> = new Map([
  ["Remote - 東京都", NON_LATIN_LIMIT],
  ["Remote - 大阪", NON_LATIN_LIMIT],
  ["Remote - 上海", NON_LATIN_LIMIT],
  ["Remote - Москва", NON_LATIN_LIMIT],
  // Ruling final I4 makes it remote, and Tokyo then limits it, as for "Remote - 東京都".
  ["東京remote勤務", `Ruling final I4 with ${NON_LATIN_LIMIT}`],
]);

function prefsFor(profile: UsGateProfile) {
  const lists = US_GATE_PROFILES[profile];
  return normalizeMatchingPrefs({
    role_domains: ["software"],
    role_nouns: ["engineer"],
    preferred_locations: [...lists.preferred_locations],
    eligible_locations: [...lists.eligible_locations],
    remote_ok: true,
  });
}

describe("the US-user gate (Ruling final recommendation 2)", () => {
  it("holds about 300 locations, each one once", () => {
    const locations = US_GATE_ROWS.map(([location]) => location);
    expect(locations.length).toBeGreaterThanOrEqual(300);
    expect(new Set(locations).size).toBe(locations.length);
  });

  it.each(Object.keys(US_GATE_PROFILES) as UsGateProfile[])(
    "keeps every location eligible for %s that was eligible before Part 1",
    (profile) => {
      const prefs = prefsFor(profile);
      const lost = US_GATE_ROWS.filter(
        ([location, eligible]) =>
          eligible.includes(profile) &&
          !RULED_LOSSES.has(location) &&
          !locationMatch(location, prefs).eligible,
      ).map(([location]) => location);
      expect(lost).toEqual([]);
    },
  );

  it("lists only losses that still happen, for rows in the gate", () => {
    for (const location of RULED_LOSSES.keys()) {
      const row = US_GATE_ROWS.find(([text]) => text === location);
      expect(row, location).toBeDefined();
      for (const profile of row?.[1] ?? []) {
        expect(locationMatch(location, prefsFor(profile)).eligible, `${location} ${profile}`).toBe(
          false,
        );
      }
    }
  });
});
