import { describe, expect, it } from "vitest";

import {
  engineeringMatch,
  isHighSignal,
  locationMatch,
  normalizeMatchingPrefs,
} from "../src/lib/matching.js";
import type { MatchingPrefs } from "../src/lib/profile-store.js";
import { clearPlaceCache } from "../src/lib/geo/places.js";
import { growth, LINEAR } from "./helpers/growth.js";
import { LOCATION_SAMPLES } from "./helpers/location-samples.js";

/**
 * A prefs fixture equivalent to what a candidate would enter in the
 * "Job preferences" section of their profile (here: an entry-level engineer
 * based in India, open to remote).
 */
const PREFS: MatchingPrefs = normalizeMatchingPrefs({
  role_domains: ["software", "backend", "ai", "ml", "machine learning", "forward deployed"],
  role_nouns: ["engineer", "engineering", "developer", "architect"],
  include_titles: ["ai engineer", "software engineer", "forward deployed engineer"],
  exclude_titles: ["sales", "data scientist", "support engineer", "marketing", "recruiter"],
  strong_titles: ["ai engineer", "software engineer", "machine learning", "backend engineer"],
  seniority_exclusions: ["senior", "staff", "principal", "lead", "manager", "director", "head"],
  preferred_locations: ["india", "bengaluru", "bangalore", "hyderabad", "mumbai"],
  work_setups: ["remote", "hybrid", "on_site"],
  eligible_locations: ["india"],
});

describe("engineeringMatch", () => {
  it("includes roles matching the user's domains + nouns", () => {
    expect(engineeringMatch("Backend Engineer", PREFS).engineering).toBe(true);
    expect(engineeringMatch("AI Engineer", PREFS).engineering).toBe(true);
    expect(engineeringMatch("Forward Deployed Engineer", PREFS).engineering).toBe(true);
  });

  it("excludes roles hitting the user's excluded title keywords", () => {
    expect(engineeringMatch("Sales Engineer", PREFS).engineering).toBe(false);
    expect(engineeringMatch("Data Scientist", PREFS).engineering).toBe(false);
    expect(engineeringMatch("Support Engineer", PREFS).engineering).toBe(false);
  });

  it("rejects every title when no role config is present (fails loudly, not wide)", () => {
    const noRoles = normalizeMatchingPrefs({ preferred_locations: ["india"] });
    expect(engineeringMatch("Software Engineer", noRoles).engineering).toBe(false);
    expect(engineeringMatch("Underwater Basket Weaver", noRoles).engineering).toBe(false);
  });
});

describe("locationMatch", () => {
  it("accepts the user's preferred locations", () => {
    expect(locationMatch("Bengaluru, India", PREFS).eligible).toBe(true);
    expect(locationMatch("Hyderabad", PREFS).preferred).toBe(true);
  });

  it("accepts remote when the user allows it and it is not restricted elsewhere", () => {
    expect(locationMatch("Remote", PREFS).eligible).toBe(true);
  });

  it("rejects remote when the user does not allow it", () => {
    const onsiteOnly = { ...PREFS, work_setups: ["hybrid", "on_site"] };
    expect(locationMatch("Remote", onsiteOnly).eligible).toBe(false);
    expect(locationMatch("Bengaluru, India", onsiteOnly).eligible).toBe(true);
  });

  it("rejects locations outside the user's preferences", () => {
    expect(locationMatch("San Francisco, CA", PREFS).eligible).toBe(false);
    expect(locationMatch("London, UK", PREFS).eligible).toBe(false);
  });

  it("accepts remote that also lists a preferred location", () => {
    expect(locationMatch("Remote (US / India)", PREFS).eligible).toBe(true);
  });

  it("accepts worldwide remote regardless of visa status", () => {
    expect(locationMatch("Remote", PREFS).eligible).toBe(true);
    expect(locationMatch("Remote, Worldwide", PREFS).eligible).toBe(true);
    expect(locationMatch("Remote - Anywhere", PREFS).eligible).toBe(true);
  });

  it("rejects country-restricted remote when the user isn't eligible for that country", () => {
    expect(locationMatch("Remote (US)", PREFS).eligible).toBe(false);
    expect(locationMatch("Remote - US only", PREFS).eligible).toBe(false);
    expect(locationMatch("US Remote", PREFS).eligible).toBe(false);
  });

  it("rejects '<country> - Remote' / '<country>-Remote' dash formats when not eligible", () => {
    expect(locationMatch("US - Remote", PREFS).eligible).toBe(false);
    expect(locationMatch("US-Remote", PREFS).eligible).toBe(false);
    expect(locationMatch("Germany - Remote", PREFS).eligible).toBe(false);
    expect(locationMatch("China - Remote", PREFS).eligible).toBe(false);
  });

  it("treats en/em dashes like hyphens in country-restricted remote", () => {
    expect(locationMatch("United States – Remote", PREFS).eligible).toBe(false);
    expect(locationMatch("Remote — US only", PREFS).eligible).toBe(false);
    expect(locationMatch("India – Remote", PREFS).eligible).toBe(true);
  });

  // A US candidate: prefers two cities, may work anywhere in the US. Their
  // country is only in `eligible_locations`, so a remote role can't pass on
  // `preferred` alone — these exercise the remote-restriction path itself.
  const US_PREFS: MatchingPrefs = {
    ...PREFS,
    preferred_locations: ["san francisco", "new york"],
    eligible_locations: ["united states"],
  };

  it("reads '<place> (Remote)' as remote restricted to the place before it", () => {
    expect(locationMatch("United States (Remote)", US_PREFS).eligible).toBe(true);
    expect(locationMatch("Germany (Remote)", US_PREFS).eligible).toBe(false);
    expect(locationMatch("Bengaluru, India (Remote)", US_PREFS).eligible).toBe(false);
    expect(locationMatch("Bengaluru, India (Remote)", PREFS).eligible).toBe(true);
  });

  it("knows US, USA and United States are one country", () => {
    for (const loc of [
      "Remote - US",
      "Remote - USA",
      "Remote US",
      "US - Remote",
      "US Remote",
      "Remote, US",
      "Remote (USA)",
      "United States – Remote",
    ]) {
      expect(locationMatch(loc, US_PREFS).eligible, loc).toBe(true);
    }
    // The other way round: a candidate whose country reads "USA".
    expect(
      locationMatch("Remote - United States", { ...US_PREFS, eligible_locations: ["usa"] })
        .eligible,
    ).toBe(true);
    // Still no match for a country they can't work in.
    expect(locationMatch("Remote - UK", US_PREFS).eligible).toBe(false);
    expect(locationMatch("Remote - Canada", US_PREFS).eligible).toBe(false);
  });

  it("doesn't widen onsite matching with country aliases", () => {
    // "US" as a whole location string is onsite, not remote: only the
    // candidate's own preferred places count there, as before.
    expect(locationMatch("Austin, TX, US", US_PREFS).eligible).toBe(false);
  });

  it("accepts country-restricted remote when the user is eligible for that country", () => {
    expect(locationMatch("Remote (India)", PREFS).eligible).toBe(true);
    expect(locationMatch("Remote - India only", PREFS).eligible).toBe(true);
    expect(locationMatch("India - Remote", PREFS).eligible).toBe(true);
    expect(locationMatch("India-Remote", PREFS).eligible).toBe(true);
  });

  it("accepts country-restricted remote via eligible_locations even without a matching preferred location", () => {
    const usEligible: MatchingPrefs = { ...PREFS, eligible_locations: ["united states"] };
    expect(locationMatch("Remote (United States)", usEligible).eligible).toBe(true);
    expect(locationMatch("Remote (Germany)", usEligible).eligible).toBe(false);
  });
});

describe("isHighSignal", () => {
  const base = { company: "Acme", url: "https://x", source: "s" };

  it("accepts a strong, location-eligible, junior-enough role", () => {
    expect(
      isHighSignal({ ...base, title: "AI Engineer", location: "Bengaluru, India" }, PREFS),
    ).toBe(true);
  });

  it("rejects titles above the user's seniority ceiling", () => {
    expect(
      isHighSignal({ ...base, title: "Senior Software Engineer", location: "Remote India" }, PREFS),
    ).toBe(false);
  });

  it("allows senior titles when the user has no seniority ceiling", () => {
    const noCeiling = { ...PREFS, seniority_exclusions: [] };
    expect(
      isHighSignal(
        { ...base, title: "Staff Software Engineer", location: "Remote India" },
        noCeiling,
      ),
    ).toBe(true);
  });

  it("rejects eligible location but excluded title", () => {
    expect(isHighSignal({ ...base, title: "Sales Manager", location: "India" }, PREFS)).toBe(false);
  });

  it("rejects strong title but ineligible location", () => {
    expect(isHighSignal({ ...base, title: "AI Engineer", location: "San Francisco" }, PREFS)).toBe(
      false,
    );
  });
});

describe("normalizeMatchingPrefs", () => {
  it("fills defaults for a missing record", () => {
    const p = normalizeMatchingPrefs(undefined);
    expect(p.work_setups).toEqual(["remote", "hybrid", "on_site"]);
    expect(p.preferred_locations).toEqual([]);
    expect(p.exclude_titles).toEqual([]);
  });
});

describe("titles in any language", () => {
  const roles = { role_domains: [], role_nouns: [], include_titles: [] };

  it("matches title keywords in any script and accent", () => {
    const included = (include_titles: string[], title: string) =>
      engineeringMatch(title, normalizeMatchingPrefs({ ...roles, include_titles })).engineering;

    expect(included(["ingeniero de software"], "Ingeniero de Software Senior")).toBe(true);
    expect(included(["développeur backend"], "Developpeur Backend (H/F)")).toBe(true);
    expect(
      engineeringMatch(
        "Software-Engineer (m/w/d)",
        normalizeMatchingPrefs({ role_domains: ["software"], role_nouns: ["engineer"] }),
      ).engineering,
    ).toBe(true);
    expect(included(["ソフトウェアエンジニア"], "シニアソフトウェアエンジニア")).toBe(true);
    expect(included(["ai engineer"], "Kai Engineer")).toBe(false);
  });
});

describe("locationMatch in any language", () => {
  const roles = { role_domains: ["software"], role_nouns: ["engineer"], include_titles: [] };
  const prefs = (preferred: string[], eligible: string[] = [], remoteOk = true) =>
    normalizeMatchingPrefs({
      ...roles,
      preferred_locations: preferred,
      eligible_locations: eligible,
      work_setups: remoteOk ? ["remote", "hybrid", "on_site"] : ["hybrid", "on_site"],
    });

  it("matches a city under any of its names", () => {
    const cases: [string, string[]][] = [
      ["Bangalore, IN", ["bengaluru"]],
      ["Bengaluru, Karnataka", ["bangalore"]],
      ["München", ["munich, germany"]],
      ["Malmö", ["malmo"]],
      ["東京都", ["tokyo"]],
      ["Tokyo, Japan", ["東京"]],
    ];
    for (const [job, preferred] of cases) {
      expect(locationMatch(job, prefs(preferred)).preferred, `${job} / ${preferred}`).toBe(true);
    }
  });

  it("a preferred country takes every city in it, in any language", () => {
    const germany = prefs(["germany"]);
    for (const job of ["Köln", "Berlin", "Allemagne"]) {
      expect(locationMatch(job, germany).preferred, job).toBe(true);
    }
    expect(locationMatch("Vienna, Austria", germany).preferred).toBe(false);
  });

  it("a preferred region takes its countries", () => {
    const europe = prefs(["europe"]);
    expect(locationMatch("Lisboa, Portugal", europe).preferred).toBe(true);
    expect(locationMatch("Austin, TX", europe).preferred).toBe(false);

    const dach = prefs(["DACH"]);
    expect(locationMatch("Zürich", dach).preferred).toBe(true);
    expect(locationMatch("Paris", dach).preferred).toBe(false);

    const latam = prefs(["LATAM"]);
    expect(locationMatch("Bogotá", latam).preferred).toBe(true);
    expect(locationMatch("Toronto, CA", latam).preferred).toBe(false);
  });

  it("reads City, ST against a preferred country", () => {
    const us = prefs(["united states"]);
    expect(locationMatch("Austin, TX", us).preferred).toBe(true);
    expect(locationMatch("San Francisco, CA", us).preferred).toBe(true);
    expect(locationMatch("Toronto, CA", us).preferred).toBe(false);

    const canada = prefs(["canada"]);
    expect(locationMatch("Toronto, CA", canada).preferred).toBe(true);
    expect(locationMatch("San Francisco, CA", canada).preferred).toBe(false);
  });

  it("a preferred city doesn't imply its country", () => {
    const match = locationMatch("Mumbai, India", prefs(["bengaluru"]));
    expect(match.preferred).toBe(false);
    expect(match.eligible).toBe(false);
  });

  it("never reads 'in' or 'us' in prose as a country", () => {
    const job = "Work with us in Berlin";
    expect(locationMatch(job, prefs(["germany"])).preferred).toBe(true);
    expect(locationMatch(job, prefs(["united states"])).preferred).toBe(false);
    expect(locationMatch(job, prefs(["india"])).preferred).toBe(false);
  });

  it("remote limits in any language follow the setups and the user's countries", () => {
    const cases: [string, string[], string[], boolean, boolean][] = [
      ["Remoto - México", [], ["mexico"], true, true],
      ["Remoto - México", [], ["india"], true, false],
      ["Télétravail (France)", [], ["france"], true, true],
      ["Homeoffice, Deutschland", [], ["germany"], true, true],
      ["Homeoffice, Deutschland", [], ["india"], true, false],
      ["Remote (EMEA)", [], ["germany"], true, true],
      ["Remote (EMEA)", [], ["india"], true, false],
      ["Remote (EMEA)", ["india"], ["united kingdom"], true, true],
      ["Anywhere in the US", [], ["india"], true, false],
      ["Anywhere in the US", [], ["usa"], true, true],
      ["Remoto - México", [], ["mexico"], false, false],
    ];
    for (const [job, preferred, eligible, remoteOk, expected] of cases) {
      expect(
        locationMatch(job, prefs(preferred, eligible, remoteOk)).eligible,
        `${job} / ${preferred} / ${eligible} / remote=${remoteOk}`,
      ).toBe(expected);
    }
  });

  it("keyword matching still runs for places the tables don't know", () => {
    const bayArea = prefs(["bay area"]);
    expect(locationMatch("Bay Area, CA", bayArea).preferred).toBe(true);
    expect(locationMatch("Remote - Bay Area", bayArea).eligible).toBe(true);
    // As a place the candidate may work in, not a preferred one: the limit check alone passes it.
    const limitOnly = locationMatch("Remote - Bay Area", prefs([], ["bay area"]));
    expect(limitOnly.preferred).toBe(false);
    expect(limitOnly.eligible).toBe(true);

    expect(locationMatch("NYC", prefs(["nyc"])).preferred).toBe(true);
    expect(locationMatch("SF Bay Area", prefs(["sf bay area"])).preferred).toBe(true);
  });

  it("copes with missing and junk locations", () => {
    const none = { eligible: false, preferred: false, remote: false };
    expect(locationMatch(undefined, PREFS)).toEqual(none);
    expect(locationMatch("", PREFS)).toEqual(none);
    expect(locationMatch("N/A", PREFS)).toEqual(none);
    expect(locationMatch("qzx, ".repeat(1000), PREFS)).toEqual(none);
  });

  it("matches 10,000 locations fast", () => {
    expect(LOCATION_SAMPLES).toHaveLength(200);
    clearPlaceCache();
    const start = performance.now();
    for (let at = 0; at < 10_000; at += 1) {
      locationMatch(LOCATION_SAMPLES[at % LOCATION_SAMPLES.length], PREFS);
    }
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("a read limit and a named place win over a region and the legacy worldwide", () => {
  const roles = { role_domains: ["software"], role_nouns: ["engineer"], include_titles: [] };
  const prefs = (preferred: string[], eligible: string[] = [], remoteOk = true) =>
    normalizeMatchingPrefs({
      ...roles,
      preferred_locations: preferred,
      eligible_locations: eligible,
      work_setups: remoteOk ? ["remote", "hybrid", "on_site"] : ["hybrid", "on_site"],
    });

  it("a limit in a script the legacy reader can't parse is not worldwide", () => {
    expect(locationMatch("Remote - 日本", prefs([], ["india"])).eligible).toBe(false);
    expect(locationMatch("Remote, Россия", prefs([], ["india"])).eligible).toBe(false);
    // Read the right way, the same limit still passes for someone who may work there.
    expect(locationMatch("Remote - 日本", prefs([], ["japan"])).eligible).toBe(true);
  });

  it("a limit the tables can't read still matches by keyword", () => {
    expect(locationMatch("Remote - Bay Area", prefs(["bay area"], ["india"])).eligible).toBe(true);
    expect(locationMatch("Remote - Texas", prefs(["texas"], ["india"])).eligible).toBe(true);
    // As places the candidate may work in, not preferred ones: only the keyword limit check passes.
    expect(locationMatch("Remote - Bay Area", prefs([], ["bay area"])).eligible).toBe(true);
    expect(locationMatch("Remote - Texas", prefs([], ["texas", "india"])).eligible).toBe(true);
  });

  it("a region counts as preferred only when the job names no place of its own", () => {
    expect(locationMatch("Singapore (APAC)", prefs(["india"])).preferred).toBe(false);
    expect(locationMatch("Remote - APAC", prefs(["india"])).preferred).toBe(true);
    expect(locationMatch("Singapore (APAC)", prefs(["singapore"])).preferred).toBe(true);
    expect(locationMatch("Singapore (APAC)", prefs(["india"], [], false)).eligible).toBe(false);
  });
});

describe("titles with punctuation at a keyword's edge, and trade marks", () => {
  const included = (include_titles: string[], title: string) =>
    engineeringMatch(
      title,
      normalizeMatchingPrefs({ role_domains: [], role_nouns: [], include_titles }),
    ).engineering;

  it("matches .net, c++ and c# keywords", () => {
    expect(included([".net"], "ASP.NET Developer")).toBe(true);
    expect(included([".net"], ".NET Developer")).toBe(true);
    expect(included(["c++"], "C++ Engineer")).toBe(true);
    expect(included(["c#"], "C# Developer")).toBe(true);
    expect(included([".net"], "Net Developer")).toBe(false);
    expect(included(["c#"], "Abc# Developer")).toBe(false);
  });

  it("matches a title keyword before a trade-mark sign", () => {
    expect(included(["engineer"], "Senior Engineer™")).toBe(true);
    expect(included(["engineer"], "Engineer® II")).toBe(true);
  });
});

describe("US remote limits and exclusions for a user in the US", () => {
  const roles = { role_domains: ["software"], role_nouns: ["engineer"], include_titles: [] };
  const eligibleIn = (eligible: string[], preferred: string[] = []) =>
    normalizeMatchingPrefs({
      ...roles,
      preferred_locations: preferred,
      eligible_locations: eligible,
      work_setups: ["remote", "hybrid", "on_site"],
    });

  const US_LIMITS = [
    "Remote - US East Coast",
    "Remote (US East Coast)",
    "Remote US East",
    "Remote East Coast US",
    "Remote - Eastern US",
    "Remote (Northeast US)",
    "Remote - Midwest US",
    "Remote - Southern US",
    "Remote (Continental US)",
    "Remote - Contiguous US",
    "Remote (US East)",
    "US East Coast - Remote",
    "Remote - US Eastern Time",
    "Remote - US PT",
    "Remote (US hours)",
    "Remote - US business hours",
    "REMOTE IN THE US OR CANADA",
  ];

  it.each([["united states"], ["usa"], ["united states of america"]])(
    "reads every US limit as eligible with %j",
    (country) => {
      for (const text of US_LIMITS) {
        expect(locationMatch(text, eligibleIn([country])).eligible, text).toBe(true);
      }
    },
  );

  it("doesn't read a US limit as open to everyone", () => {
    for (const text of US_LIMITS) {
      expect(locationMatch(text, eligibleIn(["india"])).eligible, text).toBe(false);
    }
  });

  it("reads a role worldwide except some places as open", () => {
    const us = eligibleIn(["united states"]);
    for (const text of [
      "Remote - Worldwide except Russia",
      "Remote (Anywhere but India)",
      "Remote - excluding China / Cuba / Russia and Belarus",
      "Remote (outside the EU)",
    ]) {
      expect(locationMatch(text, us).eligible, text).toBe(true);
    }
    // An accepted cost: "Anywhere but India" is open, so it stays open for an Indian user too.
    expect(locationMatch("Remote (Anywhere but India)", eligibleIn(["india"])).eligible).toBe(true);
  });

  it("limits a region by what is left after the exclusion", () => {
    expect(locationMatch("Remote - Americas except Brazil", eligibleIn(["mexico"])).eligible).toBe(
      true,
    );
    expect(locationMatch("Remote - Americas except Brazil", eligibleIn(["india"])).eligible).toBe(
      false,
    );
  });
});

describe("a limit the tables read isn't widened by a name inside a longer name", () => {
  const roles = { role_domains: ["software"], role_nouns: ["engineer"], include_titles: [] };
  const eligibleIn = (eligible: string[]) =>
    normalizeMatchingPrefs({
      ...roles,
      preferred_locations: [],
      eligible_locations: eligible,
      work_setups: ["remote", "hybrid", "on_site"],
    });

  it("doesn't read 'america' in Latin, South or Central America as the US", () => {
    for (const country of ["united states", "usa", "united states of america"]) {
      for (const text of [
        "Remote - Latin America",
        "Remote - South America",
        "Remote (Central America)",
        "Remote, Latin America",
        "Latin America - Remote",
      ]) {
        expect(locationMatch(text, eligibleIn([country])).eligible, `${text} / ${country}`).toBe(
          false,
        );
      }
    }
  });

  it("doesn't read 'england' in New England or 'wales' in New South Wales as the UK", () => {
    for (const country of ["united kingdom", "uk", "great britain"]) {
      for (const text of [
        "Remote - New England",
        "Remote - Northeast US / New England",
        "Remote - New South Wales",
      ]) {
        expect(locationMatch(text, eligibleIn([country])).eligible, `${text} / ${country}`).toBe(
          false,
        );
      }
    }
  });

  it("keeps an excluded country out of the user's reach", () => {
    expect(locationMatch("Remote - EU except Germany", eligibleIn(["deutschland"])).eligible).toBe(
      false,
    );
    expect(
      locationMatch("Remote - Europe except UK", eligibleIn(["united kingdom"])).eligible,
    ).toBe(false);
    expect(locationMatch("Remote - Europe except UK", eligibleIn(["germany"])).eligible).toBe(true);
  });

  it("still reads the limits the tables leave as a note, as words", () => {
    for (const country of ["united states", "usa", "united states of america"]) {
      for (const text of [
        "Remote - US Eastern Time",
        "Remote - US PT",
        "Remote (US hours)",
        "Remote - US business hours",
      ]) {
        expect(locationMatch(text, eligibleIn([country])).eligible, `${text} / ${country}`).toBe(
          true,
        );
      }
    }
  });

  it("reads a limit of many words in linear time", () => {
    const user = eligibleIn(["united states", "germany", "india"]);
    const read = (size: number) => `Remote - Japan ${"east coast ".repeat(size)}`;
    expect(growth((size) => locationMatch(read(size), user), 500)).toBeLessThan(LINEAR);
    // A limit the tables can't read is looked through for a country, word by word.
    const unread = (size: number) => `Remote - ${"east coast ".repeat(size)}`;
    expect(growth((size) => locationMatch(unread(size), user), 15)).toBeLessThan(LINEAR);
  });
});

describe("an exclusion's clause", () => {
  const roles = { role_domains: ["software"], role_nouns: ["engineer"], include_titles: [] };
  const eligibleIn = (eligible: string[]) =>
    normalizeMatchingPrefs({
      ...roles,
      preferred_locations: [],
      eligible_locations: eligible,
      work_setups: ["remote", "hybrid", "on_site"],
    });

  const WORLDWIDE_EXCEPT = [
    "Remote - Worldwide, excluding sanctioned countries (Cuba, Iran, North Korea, Syria)",
    "Remote - anywhere except the following countries: Russia, Belarus",
    "Remote - Worldwide, excluding applicants from Russia",
    "Remote - Worldwide, except candidates in Russia and Belarus",
    "Remote - Global, excluding OFAC-sanctioned countries such as Cuba and Iran",
    "Remote - Anywhere except embargoed countries (Cuba, Iran, Syria)",
    "Remote (Worldwide) - except sanctioned countries: Cuba, Iran",
    "Remote - excluding sanctioned regions (Cuba, Iran)",
  ];

  it.each([["united states"], ["usa"], ["united states of america"]])(
    "a worldwide role that excludes countries is open to a user in the US (%j)",
    (country) => {
      for (const text of WORLDWIDE_EXCEPT) {
        expect(locationMatch(text, eligibleIn([country])).eligible, text).toBe(true);
      }
    },
  );

  it("and to a user outside the countries it excludes", () => {
    expect(locationMatch(WORLDWIDE_EXCEPT[2] ?? "", eligibleIn(["india"])).eligible).toBe(true);
  });

  it("keeps a role limited to the places it names when the exclusion names nothing", () => {
    expect(locationMatch("Outside IR35 - Remote UK", eligibleIn(["united kingdom"])).eligible).toBe(
      true,
    );
    expect(locationMatch("Outside IR35 - Remote UK", eligibleIn(["united states"])).eligible).toBe(
      false,
    );
    expect(
      locationMatch("Outside Sales Representative - Remote US", eligibleIn(["united states"]))
        .eligible,
    ).toBe(true);
    expect(
      locationMatch("Outside Sales Representative - Remote US", eligibleIn(["india"])).eligible,
    ).toBe(false);
  });
});

describe("a user whose lists name only cities or states (Ruling final I1)", () => {
  const roles = { role_domains: ["software"], role_nouns: ["engineer"], include_titles: [] };
  const lists = (preferred: string[], eligible: string[] = []) =>
    normalizeMatchingPrefs({
      ...roles,
      preferred_locations: preferred,
      eligible_locations: eligible,
      work_setups: ["remote", "hybrid", "on_site"],
    });

  it("can take remote roles limited to the country its cities are in", () => {
    for (const preferred of [["san francisco", "ca"], ["Austin", "Texas"], ["California"]]) {
      for (const text of [
        "United States, Remote",
        "New York, NY or Remote",
        "US, Remote",
        "Work from Home - US",
        "Texas, USA, Remote",
      ]) {
        expect(locationMatch(text, lists(preferred)).eligible, `${preferred} / ${text}`).toBe(true);
      }
      expect(locationMatch("Germany, Remote", lists(preferred)).eligible, `${preferred}`).toBe(
        false,
      );
    }
  });

  it("takes the city's country for the remote limit only, not as a preferred place", () => {
    const sf = lists(["san francisco", "ca"]);
    expect(locationMatch("United States, Remote", sf).preferred).toBe(false);
    expect(locationMatch("Seattle, WA", sf).eligible).toBe(false);
    // A city abroad implies its own country in the same way.
    expect(locationMatch("Remote - Canada", lists(["Toronto"])).eligible).toBe(true);
    expect(locationMatch("Remote - US", lists(["Toronto"])).eligible).toBe(false);
  });

  it("leaves a limit to the old reading when the lists hold no country at all", () => {
    // "Remote" is in no table, so no country is known; the legacy reading decides, as before.
    const remoteOnly = lists(["Remote"]);
    expect(locationMatch("United States, Remote", remoteOnly).eligible).toBe(true);
    expect(locationMatch("Germany, Remote", remoteOnly).eligible).toBe(true);
  });
});

describe("Latin words glued to Han, kana, Hangul or Thai (Ruling final I4)", () => {
  it("matches a title keyword beside another script", () => {
    const included = (include_titles: string[], title: string) =>
      engineeringMatch(
        title,
        normalizeMatchingPrefs({ role_domains: [], role_nouns: [], include_titles }),
      ).engineering;
    for (const [keyword, title] of [
      ["java", "Javaエンジニア"],
      ["python", "Pythonエンジニア"],
      ["ai", "AIエンジニア"],
      ["ai", "AI工程师"],
      ["react", "React開発者"],
      ["ios", "iOSエンジニア"],
      ["java", "Java개발자"],
      ["java", "วิศวกรJava"],
    ] as const) {
      expect(included([keyword], title), title).toBe(true);
    }
    expect(included(["java"], "Javascript Developer")).toBe(false);
  });

  it("reads a remote word beside another script as remote", () => {
    const us = normalizeMatchingPrefs({
      role_domains: ["software"],
      role_nouns: ["engineer"],
      preferred_locations: [],
      eligible_locations: ["united states"],
      work_setups: ["remote", "hybrid", "on_site"],
    });
    expect(locationMatch("東京remote勤務", us).remote).toBe(true);
    expect(locationMatch("Remote勤務可", us).eligible).toBe(true);
  });
});

describe("Part 2 Task 3 fix round 1: a place the reading leaves unpinned still matches", () => {
  const prefs = (preferred: string[], eligible: string[] = []): MatchingPrefs =>
    normalizeMatchingPrefs({
      role_domains: ["software"],
      role_nouns: ["engineer"],
      preferred_locations: preferred,
      eligible_locations: eligible,
      work_setups: ["remote", "hybrid", "on_site"],
    });

  for (const [location, preferred] of [
    ["Dublin, CA; London, UK", "United States"],
    ["Paris, TX | Berlin", "United States"],
    ["London, ON | Berlin", "Canada"],
    ["Ontario, CA | London, UK", "Canada"],
  ] as const) {
    it(`a user preferring ${preferred} still prefers "${location}"`, () => {
      expect(locationMatch(location, prefs([preferred]))).toEqual({
        eligible: true,
        preferred: true,
        remote: false,
      });
    });
  }

  it("an unpinned place a user lists still implies its country for a remote limit", () => {
    expect(locationMatch("Remote - Canada", prefs(["Berlin"], ["London, ON"])).eligible).toBe(true);
    expect(locationMatch("Remote (US)", prefs(["Berlin"], ["Paris, TX"])).eligible).toBe(true);
  });

  it("a region still counts only when the job names no place", () => {
    expect(locationMatch("Singapore (APAC)", prefs(["India"])).preferred).toBe(false);
  });
});

describe("Part 2 Task 3 fix round 2: Ontario, CA may be California", () => {
  const prefs = (preferred: string[]): MatchingPrefs =>
    normalizeMatchingPrefs({
      role_domains: ["software"],
      role_nouns: ["engineer"],
      preferred_locations: preferred,
      eligible_locations: [],
      work_setups: ["remote", "hybrid", "on_site"],
    });

  it.each(["Ontario, CA", "Ontario, CA 91761"])(
    "a user preferring the US or Canada prefers %j",
    (location) => {
      expect(locationMatch(location, prefs(["United States"])).preferred).toBe(true);
      expect(locationMatch(location, prefs(["Canada"])).preferred).toBe(true);
      expect(locationMatch(location, prefs(["Germany"])).preferred).toBe(false);
    },
  );

  it.each(["Toronto, Ontario, CA", "Karnataka, IN", "Bavaria, DE"])(
    "a user preferring the US doesn't prefer %j",
    (location) => {
      expect(locationMatch(location, prefs(["United States"])).preferred).toBe(false);
    },
  );
});

describe("each target title keeps its own field and noun", () => {
  const wants = (include_titles: string[], extra: Partial<MatchingPrefs> = {}) => {
    const words = include_titles.map((title) => title.split(" "));
    const prefs = normalizeMatchingPrefs({
      include_titles,
      role_domains: words.map((parts) => parts.slice(0, -1).join(" ")),
      role_nouns: words.map((parts) => parts.at(-1)!),
      ...extra,
    });
    return (title: string) => engineeringMatch(title, prefs).engineering;
  };

  it("finds the title's own words apart and in any order, and never mixes two titles", () => {
    const match = wants(["product designer", "design lead"]);
    expect(match("Senior Product Designer")).toBe(true);
    expect(match("Designer, Product Growth")).toBe(true);
    expect(match("Lead, Design Systems")).toBe(true);
    // "product" from one title, "lead" from the other.
    expect(match("Product Lead")).toBe(false);
    const data = wants(["backend engineer", "data scientist"]);
    expect(data("Data Engineer")).toBe(false);
    expect(data("Backend Scientist")).toBe(false);
  });

  it("takes the other nouns for one job, and titles that name only the work", () => {
    const match = wants(["backend engineer"]);
    expect(match("Backend Developer")).toBe(true);
    expect(match("Software Engineering, Backend")).toBe(true);
    expect(match("Engineering Manager, Backend")).toBe(false);
    expect(match("Backend Architect")).toBe(false);
  });

  it("reads one thing under all its spellings", () => {
    expect(wants(["frontend engineer"])("Front-End Engineer")).toBe(true);
    expect(wants(["machine learning engineer"])("ML Engineer")).toBe(true);
    expect(wants(["site reliability engineer"])("SRE")).toBe(true);
    expect(wants(["data engineer"])("Data Center Engineer")).toBe(false);
    expect(wants(["soc analyst"])("SOC Analyst II")).toBe(true);
    expect(wants(["soc engineer"])("SoC Verification Engineer")).toBe(false);
  });

  it("lets a field or noun the user listed by hand go with every other", () => {
    const match = wants(["backend engineer"], {
      role_domains: ["backend", "payments"],
      role_nouns: ["engineer", "analyst"],
    });
    expect(match("Payments Engineer")).toBe(true);
    expect(match("Backend Analyst")).toBe(true);
  });
});

describe("the work setup", () => {
  const prefs = (extra: Partial<MatchingPrefs>) =>
    normalizeMatchingPrefs({
      preferred_locations: ["berlin", "germany"],
      eligible_locations: ["germany"],
      ...extra,
    });

  it.each([
    ["Remote", true],
    ["Remote - Germany", true],
    ["Berlin (Remote)", true],
    // Boards list remote jobs as a whole country too.
    ["Germany", true],
    ["Berlin, Germany", false],
    ["Hybrid - Berlin", false],
    ["Hybrid - Berlin; Remote - Germany", true],
    ["Remote - Japan", false],
  ])("remote only: %s is %s", (location, fits) => {
    expect(locationMatch(location, prefs({ work_setups: ["remote"] })).eligible).toBe(fits);
  });

  it.each([
    ["Berlin, Germany", true],
    ["Hybrid - Berlin", true],
    ["Berlin (Hybrid, remote possible)", true],
    ["Berlin; Remote - Germany", true],
    ["Remote", false],
    ["Remote - Germany", false],
    ["Berlin (Remote)", false],
  ])("no remote work: %s is %s", (location, fits) => {
    expect(locationMatch(location, prefs({ work_setups: ["hybrid", "on_site"] })).eligible).toBe(
      fits,
    );
  });

  it("fills in every setup when none is chosen, and reads the two older answers", () => {
    expect(prefs({}).work_setups).toEqual(["remote", "hybrid", "on_site"]);
    const old = prefs({ remote_ok: false } as Partial<MatchingPrefs>);
    expect(old.work_setups).toEqual(["hybrid", "on_site"]);
    expect(old).not.toHaveProperty("remote_ok");
  });
});

describe("a title with the user's words and another job", () => {
  const wants = (wanted: string[], title: string) => {
    const pairs = wanted.map((each) => each.split(/ (?=\S+$)/) as [string, string]);
    const prefs = normalizeMatchingPrefs({
      include_titles: wanted,
      role_domains: pairs.map(([field]) => field),
      role_nouns: pairs.map(([, noun]) => noun),
    });
    return engineeringMatch(title, prefs).engineering;
  };

  it("isn't one of the user's jobs", () => {
    expect(wants(["product manager"], "Senior Product Marketing Manager")).toBe(false);
    expect(wants(["account manager"], "Manager, Account Executives")).toBe(false);
  });

  it("is one when they want that job too, or the title says theirs whole", () => {
    expect(wants(["product manager", "marketing manager"], "Product Marketing Manager")).toBe(true);
    expect(wants(["product manager"], "Product Manager, Marketing Platform")).toBe(true);
  });
});

describe("what a title says about the place and the language", () => {
  const prefs = (extra: Partial<MatchingPrefs> = {}) =>
    normalizeMatchingPrefs({
      include_titles: ["account executive"],
      preferred_locations: ["berlin"],
      eligible_locations: ["germany"],
      ...extra,
    });
  const fits = (title: string, location: string, given = prefs()) =>
    isHighSignal({ title, location }, given);

  it("keeps a job from anywhere to the countries its title names", () => {
    expect(fits("Account Executive", "Remote")).toBe(true);
    expect(fits("Account Executive - USA (Chicago)", "Remote")).toBe(false);
    expect(fits("Account Executive (EMEA)", "Remote")).toBe(true);
    expect(fits("Account Executive - Chicago", "Distributed")).toBe(false);
    // The board gives a region, the title the countries in it.
    expect(fits("Account Executive (Spain, Italy)", "Remote, EMEA")).toBe(false);
    expect(fits("Account Executive (Spain, Germany)", "Remote, EMEA")).toBe(true);
    // The board's own place counts before the title's.
    expect(fits("Account Executive - USA", "Berlin, Germany")).toBe(true);
  });

  it("leaves out titles that ask for a language the user doesn't speak", () => {
    const german = { ...prefs(), languages: ["en", "de"] };
    expect(fits("Account Executive (French speaking)", "Berlin", german)).toBe(false);
    expect(fits("Account Executive (German speaking)", "Berlin", german)).toBe(true);
    expect(fits("Account Executive, French/German", "Berlin", german)).toBe(true);
    // Their languages aren't known.
    expect(fits("Account Executive (French speaking)", "Berlin")).toBe(true);
  });
});
