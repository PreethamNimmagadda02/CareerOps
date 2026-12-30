import { describe, expect, it } from "vitest";

import { locationMatch, normalizeMatchingPrefs } from "../src/lib/matching.js";
import { deriveMatchingDefaults } from "../web/lib/matching-defaults.ts";
import {
  US_GATE_PROFILES,
  US_GATE_RESUME_ROWS,
  US_GATE_RESUMES,
  US_GATE_ROWS,
  US_GATE_TYPED,
  US_GATE_TYPED_COMMON,
  US_GATE_TYPED_ROWS,
  US_GATE_UNSTATED,
  US_GATE_UNSTATED_ROWS,
  type UsGateProfile,
  type UsGateResume,
  type UsGateTyped,
  type UsGateUnstated,
} from "./helpers/us-gate-fixture.js";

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
    work_setups: ["remote", "hybrid", "on_site"],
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

/**
 * Jobs in another city that were let in only because the text says the country's name: "Austin, TX"
 * never was one for a user in Seattle, but "Austin, TX, USA" was. A listed city means that city, however the
 * board writes the others.
 */
const IN_ANOTHER_CITY: Readonly<Record<UsGateResume, readonly string[]>> = {
  resumeAustin: [
    "Costa Mesa, California, United States",
    "New York, New York, United States",
    "San Francisco, California, United States",
    "San Mateo, CA, United States",
    "Long Beach, California, United States",
    "San Mateo, CA United States",
    "Santa Ana, California, United States",
    "Irvine, California, United States",
    "New York, United States",
  ],
  resumeNewYork: [
    "Costa Mesa, California, United States",
    "San Francisco, California, United States",
    "San Mateo, CA, United States",
    "Long Beach, California, United States",
    "San Mateo, CA United States",
    "Santa Ana, California, United States",
    "Irvine, California, United States",
    "Austin, Texas, United States",
    "United States, Texas",
  ],
  resumeSeattle: [
    "New York, New York, USA",
    "Mountain View, CA, USA",
    "Austin, TX, USA",
    "USA - Texas - Austin",
  ],
};

describe("the US-user gate for lists filled from a résumé", () => {
  function resumePrefs(preferred: readonly string[]) {
    return normalizeMatchingPrefs({
      role_domains: ["software"],
      role_nouns: ["engineer"],
      preferred_locations: [...preferred],
      work_setups: ["remote", "hybrid", "on_site"],
    });
  }

  it.each(Object.keys(US_GATE_RESUMES) as UsGateResume[])(
    "keeps every location that was eligible for %s before the country tables, but other cities",
    (resume) => {
      const prefs = resumePrefs(US_GATE_RESUMES[resume].saved);
      const lost = US_GATE_RESUME_ROWS.filter(
        ([location, eligible]) =>
          eligible.includes(resume) && !locationMatch(location, prefs).eligible,
      ).map(([location]) => location);
      expect(lost).toEqual(IN_ANOTHER_CITY[resume]);
    },
  );

  it.each(Object.keys(US_GATE_RESUMES) as UsGateResume[])(
    "keeps them for %s when the list is filled again",
    (resume) => {
      const { location } = US_GATE_RESUMES[resume];
      const filled = deriveMatchingDefaults({
        candidate: { location },
        location: { country: "United States" },
      });
      const prefs = resumePrefs(filled.preferred_locations);
      const lost = US_GATE_RESUME_ROWS.filter(
        ([place, eligible]) => eligible.includes(resume) && !locationMatch(place, prefs).eligible,
      ).map(([place]) => place);
      expect(lost).toEqual(IN_ANOTHER_CITY[resume]);
    },
  );

  it("doesn't take the rest of the country, which the résumé's country never asked for", () => {
    const elsewhere = ["New York, NY", "Seattle, WA", "Boston, MA", "San Francisco", "Chicago, IL"];
    const austin = resumePrefs(US_GATE_RESUMES.resumeAustin.saved);
    for (const location of elsewhere) expect(locationMatch(location, austin).eligible).toBe(false);
  });
});

describe("the US-user gate for a place typed as city and state", () => {
  function typedPrefs(typed: UsGateTyped) {
    return normalizeMatchingPrefs({
      role_domains: ["software"],
      role_nouns: ["engineer"],
      preferred_locations: [US_GATE_TYPED[typed]],
      work_setups: ["remote", "hybrid", "on_site"],
    });
  }

  it.each(Object.keys(US_GATE_TYPED) as UsGateTyped[])(
    "keeps every location that was eligible for %s before the country tables",
    (typed) => {
      const prefs = typedPrefs(typed);
      const before = [
        ...US_GATE_TYPED_COMMON,
        ...US_GATE_TYPED_ROWS.filter(([, eligible]) => eligible.includes(typed)).map(
          ([location]) => location,
        ),
      ];
      expect(before.length).toBeGreaterThan(US_GATE_TYPED_COMMON.length);
      expect(before.filter((location) => !locationMatch(location, prefs).eligible)).toEqual([]);
    },
  );

  // None of these was eligible at 9c304dd.
  it.each<[UsGateTyped, string[]]>([
    ["typedDublin", ["Dublin, Ireland", "Dublin", "Cork, Ireland", "Remote - Ireland"]],
    ["typedParis", ["Paris, France", "Paris", "Remote - France", "Paris, Île-de-France"]],
    [
      "typedMelbourne",
      ["Melbourne, Australia", "Melbourne", "Melbourne, VIC", "Remote - Australia"],
    ],
    ["typedBirmingham", ["Birmingham, UK", "Birmingham, England", "Remote - UK"]],
    ["typedStPetersburg", ["Saint Petersburg, Russia", "Санкт-Петербург"]],
    ["typedAthens", ["Athens, Greece", "Athens", "Libreville, Gabon"]],
    ["typedCambridge", ["Cambridge, UK", "Cambridge, England"]],
    ["typedVancouver", ["Vancouver, BC", "Vancouver, Canada", "Remote - Canada"]],
    ["typedRichmond", ["Richmond, BC", "Richmond, UK"]],
    ["typedPortland", ["Portland, ME"]],
  ])("takes no job in the namesake abroad for %s", (typed, jobs) => {
    const prefs = typedPrefs(typed);
    expect(jobs.filter((job) => locationMatch(job, prefs).eligible)).toEqual([]);
  });
});

describe("the US-user gate for a résumé that names no country", () => {
  const unstated = Object.keys(US_GATE_UNSTATED) as UsGateUnstated[];

  function unstatedPrefs(resume: UsGateUnstated) {
    return normalizeMatchingPrefs({
      role_domains: ["software"],
      role_nouns: ["engineer"],
      preferred_locations: [...US_GATE_UNSTATED[resume].saved],
      work_setups: ["remote", "hybrid", "on_site"],
    });
  }

  it.each(unstated)("saves the list the gate tests for %s", (resume) => {
    const { location, saved } = US_GATE_UNSTATED[resume];
    const filled = deriveMatchingDefaults({ candidate: { location } });
    expect(filled.preferred_locations).toEqual(saved);
  });

  it.each(unstated)(
    "keeps every location that was eligible for %s before the country tables",
    (resume) => {
      const prefs = unstatedPrefs(resume);
      const own = US_GATE_UNSTATED_ROWS.filter(([, eligible]) => eligible.includes(resume));
      expect(own.length).toBeGreaterThan(0);
      const before = [...US_GATE_TYPED_COMMON, ...own.map(([location]) => location)];
      expect(before.filter((location) => !locationMatch(location, prefs).eligible)).toEqual([]);
    },
  );

  it.each(unstated)("adds no job on site elsewhere in the US for %s", (resume) => {
    const prefs = unstatedPrefs(resume);
    const elsewhere = ["New York, NY", "Boston, MA", "San Francisco", "Chicago, IL", "Hybrid - US"];
    expect(elsewhere.filter((job) => locationMatch(job, prefs).eligible)).toEqual([]);
  });
});
