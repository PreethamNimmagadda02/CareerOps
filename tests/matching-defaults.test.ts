import { describe, expect, it } from "vitest";

import {
  buildMatchingPrefs,
  deriveMatchingDefaults,
  relocationPlaces,
  withRelocationPlaces,
} from "../web/lib/matching-defaults.ts";
import { engineeringMatch, locationMatch, normalizeMatchingPrefs } from "../src/lib/matching.js";

describe("buildMatchingPrefs", () => {
  it("splits titles into role_domains/role_nouns and keeps include_titles verbatim", () => {
    const m = buildMatchingPrefs({
      titles: ["Backend Engineer", "Machine Learning Engineer"],
      locations: ["Bengaluru", "India"],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.role_domains.sort()).toEqual(["backend", "machine learning"]);
    expect(m.role_nouns).toEqual(["engineer"]);
    expect(m.include_titles).toEqual(["backend engineer", "machine learning engineer"]);
  });

  it("strips a seniority prefix from the domain so the level doesn't narrow the funnel", () => {
    // Left in, the domain would be "senior backend" and a plain "Backend
    // Engineer" posting would no longer match at all.
    const m = buildMatchingPrefs({
      titles: ["Senior Backend Engineer"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.role_domains).toEqual(["backend"]);
    expect(m.role_nouns).toEqual(["engineer"]);
    // The full phrase is still kept verbatim for exact-title matching.
    expect(m.include_titles).toEqual(["senior backend engineer"]);
  });

  it("strips seniority prefixes from a multi-word domain", () => {
    const m = buildMatchingPrefs({
      titles: ["Staff Machine Learning Engineer"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.role_domains).toEqual(["machine learning"]);
  });

  it("collapses seniority variants of the same role to one domain", () => {
    const m = buildMatchingPrefs({
      titles: ["Junior Data Engineer", "Data Engineer", "Principal Data Engineer"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.role_domains).toEqual(["data"]);
  });

  it("keeps a seniority word that is itself the trailing role noun", () => {
    // "lead" is stripped from a domain, but "Tech Lead" ends in it — there the
    // word is the role noun and must survive.
    const m = buildMatchingPrefs({
      titles: ["Tech Lead"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.role_domains).toEqual(["tech"]);
    expect(m.role_nouns).toEqual(["lead"]);
  });

  it("falls back to include_titles only when a title has no recognized trailing noun", () => {
    const m = buildMatchingPrefs({
      titles: ["Founder"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.role_domains).toEqual([]);
    expect(m.role_nouns).toEqual([]);
    expect(m.include_titles).toEqual(["founder"]);
  });

  it("mirrors the avoid list into both exclude_titles and seniority_exclusions", () => {
    const m = buildMatchingPrefs({
      titles: ["Software Engineer"],
      avoid: ["Sales", "Senior", "Staff"],
      locations: ["Remote"],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.exclude_titles).toEqual(["sales", "senior", "staff"]);
    expect(m.seniority_exclusions).toEqual(["sales", "senior", "staff"]);
  });

  it("defaults avoid to an empty list when omitted", () => {
    const m = buildMatchingPrefs({
      titles: ["Engineer"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.exclude_titles).toEqual([]);
    expect(m.seniority_exclusions).toEqual([]);
  });

  it("drops an avoid keyword that appears in one of the candidate's own titles", () => {
    // Excluding "lead" here would veto "Lead Data Engineer" itself and leave
    // the candidate matching nothing at all.
    const m = buildMatchingPrefs({
      titles: ["Lead Data Engineer"],
      avoid: ["lead", "intern", "director"],
      locations: ["Remote"],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.exclude_titles).toEqual(["intern", "director"]);
    expect(m.seniority_exclusions).toEqual(["intern", "director"]);
  });

  it("keeps an avoid keyword that only appears as a substring of a target title word", () => {
    // "engineer" contains "engine", but a word-boundary match is what the scan
    // matchers use, so "engine" is not a real collision.
    const m = buildMatchingPrefs({
      titles: ["Backend Engineer"],
      avoid: ["engine"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.exclude_titles).toEqual(["engine"]);
  });

  it("drops a colliding avoid keyword regardless of casing", () => {
    const m = buildMatchingPrefs({
      titles: ["Senior Backend Engineer"],
      avoid: ["SENIOR", "junior"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.exclude_titles).toEqual(["junior"]);
  });

  it("never populates strong_titles, and defaults eligible_locations to an empty list", () => {
    const m = buildMatchingPrefs({
      titles: ["Backend Engineer"],
      avoid: ["senior"],
      locations: ["India"],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.strong_titles).toEqual([]);
    expect(m.eligible_locations).toEqual([]);
  });

  it("lowercases, trims, and dedupes eligible_locations", () => {
    const m = buildMatchingPrefs({
      titles: ["Backend Engineer"],
      locations: ["India"],
      setups: ["remote", "hybrid", "on_site"],
      eligibleLocations: ["India", " india", "UNITED STATES"],
    });
    expect(m.eligible_locations).toEqual(["india", "united states"]);
  });

  it("lowercases, trims, and dedupes titles, avoid, and locations", () => {
    const m = buildMatchingPrefs({
      titles: [" Backend Engineer ", "backend engineer", "Backend Engineer"],
      avoid: ["Senior", "senior "],
      locations: ["India", " india", "INDIA"],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.include_titles).toEqual(["backend engineer"]);
    expect(m.exclude_titles).toEqual(["senior"]);
    expect(m.preferred_locations).toEqual(["india"]);
  });

  it("drops empty/whitespace-only entries", () => {
    const m = buildMatchingPrefs({
      titles: ["", "  ", "Engineer"],
      locations: ["", "India"],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.include_titles).toEqual(["engineer"]);
    expect(m.preferred_locations).toEqual(["india"]);
  });

  it("keeps the setups, once each and in one order", () => {
    const setups = ["on_site", "remote", "remote"] as const;
    expect(buildMatchingPrefs({ titles: [], locations: [], setups }).work_setups).toEqual([
      "remote",
      "on_site",
    ]);
  });

  it("returns a fully-formed object with empty lists when given no titles or locations", () => {
    const m = buildMatchingPrefs({
      titles: [],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m).toEqual({
      role_domains: [],
      role_nouns: [],
      include_titles: [],
      exclude_titles: [],
      strong_titles: [],
      seniority_exclusions: [],
      preferred_locations: [],
      work_setups: ["remote", "hybrid", "on_site"],
      eligible_locations: [],
    });
  });
});

describe("relocation places", () => {
  it("reads the résumé reader's wording and the onboarding card's old colon form", () => {
    // The exact example the extraction prompt gives the model.
    expect(
      relocationPlaces("Open to relocating to Berlin, London; needs visa sponsorship"),
    ).toEqual(["Berlin", "London"]);
    expect(relocationPlaces("Open to relocating to: Berlin, Amsterdam, London")).toEqual([
      "Berlin",
      "Amsterdam",
      "London",
    ]);
    expect(
      relocationPlaces("Willing to relocate to Berlin or London with visa sponsorship."),
    ).toEqual(["Berlin", "London"]);
    expect(relocationPlaces("Prefers hybrid work")).toEqual([]);
    expect(relocationPlaces(undefined)).toEqual([]);
  });

  it("rewrites only the relocation clause, keeping whatever else was written", () => {
    expect(
      withRelocationPlaces("Open to relocating to Berlin, London; needs visa sponsorship", [
        "Berlin",
        "Amsterdam",
      ]),
    ).toBe("Open to relocating to Berlin, Amsterdam; needs visa sponsorship");
    expect(withRelocationPlaces("Prefers hybrid work", ["Berlin"])).toBe(
      "Prefers hybrid work; Open to relocating to Berlin",
    );
    expect(withRelocationPlaces("Open to relocating to: Berlin", [])).toBe("");
  });

  it("keeps a condition on the relocation clause when its places change", () => {
    const flex = "Open to relocating to Berlin or London with visa sponsorship";
    expect(withRelocationPlaces(flex, ["Berlin", "London"])).toBe(
      "Open to relocating to Berlin, London with visa sponsorship",
    );
    expect(
      withRelocationPlaces("Willing to relocate to Berlin with visa sponsorship. Prefers hybrid.", [
        "Munich",
      ]),
    ).toBe("Open to relocating to Munich with visa sponsorship; Prefers hybrid.");
    // With no places left, the condition goes with its clause.
    expect(withRelocationPlaces(flex, [])).toBe("");
  });

  it("makes relocation places scan locations, so re-deriving after an edit keeps them", () => {
    const profile = {
      target_roles: { primary: ["Backend Engineer"] },
      location: { city: "Bengaluru", country: "India" },
      compensation: {
        location_flexibility: "Open to relocating to Berlin, Amsterdam; needs visa sponsorship",
      },
    };
    expect(deriveMatchingDefaults(profile).preferred_locations).toEqual([
      "bengaluru",
      "india",
      "berlin",
      "amsterdam",
    ]);
  });
});

describe("places filled from a résumé", () => {
  function fill(location: string, country?: string, flexibility?: string) {
    return deriveMatchingDefaults({
      candidate: { location },
      location: { country },
      compensation: { location_flexibility: flexibility },
    }).preferred_locations;
  }

  it.each([
    ["Austin, TX", "United States", ["austin", "texas", "united states"]],
    ["Austin, TX 78701", "United States", ["austin", "texas", "united states"]],
    ["austin, tx", undefined, ["austin", "texas"]],
    ["Toronto, ON", "Canada", ["toronto", "ontario", "canada"]],
    ["Toronto, CA", "Canada", ["toronto", "canada"]],
    ["Munich, DE", undefined, ["munich", "germany"]],
    ["Munich, DE", "Germany", ["munich", "germany"]],
    ["Milano, IT", "Italy", ["milano", "italy"]],
    ["Indianapolis, IN", "United States", ["indianapolis", "indiana", "united states"]],
    ["Bengaluru, IN", "IN", ["bengaluru", "india"]],
    ["London, UK", undefined, ["london", "uk"]],
  ])("stores what a code stands for: %s (%s)", (location, country, expected) => {
    expect(fill(location, country)).toEqual(expected);
  });

  it.each([
    // Each of these names is also a city's or a country's.
    ["New York, NY", "United States", ["new york", "new york state", "united states"]],
    ["Seattle, WA", "United States", ["seattle", "washington state", "united states"]],
    ["Atlanta, GA", "United States", ["atlanta", "georgia, united states", "united states"]],
    ["Campinas, SP", "Brazil", ["campinas", "state of são paulo", "brazil"]],
    ["LA, CA", "United States", ["los angeles", "california", "united states"]],
    // The code stays where job boards write a place the tables can't read from it.
    ["New Orleans, LA", "United States", ["new orleans", "louisiana", "la", "united states"]],
    ["San Juan, PR", "United States", ["san juan", "puerto rico", "pr", "united states"]],
  ])("stores a name that reads as the state: %s", (location, country, expected) => {
    expect(fill(location, country)).toEqual(expected);
  });

  it("lets the country settle a code that may be several places", () => {
    expect(fill("Ontario, CA", "United States")).toEqual([
      "ontario",
      "california",
      "united states",
    ]);
    expect(fill("Ontario, CA", "Canada")).toEqual(["ontario", "canada"]);
    // With no country it stays a code, which matches in capitals only.
    expect(fill("Ontario, CA")).toEqual(["ontario", "ca"]);
  });

  // Each code is a country's and a US state's, and no table knows the town.
  it.each([
    ["Ulm, DE", ["ulm", "de"], "Ulm, Germany"],
    ["Nashik, IN", ["nashik", "in"], "Nashik, Maharashtra"],
    ["Cartagena, CO", ["cartagena", "co"], "Cartagena, Colombia"],
    ["Ashdod, IL", ["ashdod", "il"], "Ashdod, Israel"],
    ["Fes, MA", ["fes", "ma"], "Fes, Morocco"],
    ["Malang, ID", ["malang", "id"], "Malang, Indonesia"],
    ["Gary, IN", ["gary", "in"], "Gary, IN"],
  ])("leaves the code of %s open when no country is given", (location, stored, job) => {
    expect(fill(location)).toEqual(stored);
    const prefs = normalizeMatchingPrefs({
      preferred_locations: stored,
      work_setups: ["remote", "hybrid", "on_site"],
    });
    expect(locationMatch(job, prefs).eligible).toBe(true);
    expect(locationMatch("Remote - US", prefs).eligible).toBe(false);
    expect(locationMatch("Wilmington, Delaware", prefs).eligible).toBe(false);
  });

  it("still reads such a code when the text or the profile decides it", () => {
    expect(fill("Ulm, DE", "Germany")).toEqual(["ulm, germany", "germany"]);
    expect(fill("Nashik, IN, India")).toEqual(["nashik, india", "india"]);
    expect(fill("Gary, IN", "United States")).toEqual(["gary", "indiana", "united states"]);
    expect(fill("Berlin, DE")).toEqual(["berlin", "germany"]);
    expect(fill("Boston, MA")).toEqual(["boston", "massachusetts"]);
    // No country has these codes.
    expect(fill("Round Rock, TX")).toEqual(["round rock", "texas"]);
  });

  it("drops a code that means nothing there", () => {
    expect(fill("Zürich, ZH", "Switzerland")).toEqual(["zürich", "switzerland"]);
    expect(fill("Milano, MI", "Italy")).toEqual(["milano", "italy"]);
  });

  it("writes a town no table knows with its country, so the country isn't searched whole", () => {
    expect(fill("Ulm, Germany")).toEqual(["ulm, germany", "germany"]);
    expect(fill("Nashik, Maharashtra", "India")).toEqual(["nashik", "maharashtra", "india"]);
    expect(fill("Remote, India", "India")).toEqual(["remote", "india"]);
    expect(fill("Germany")).toEqual(["germany"]);
  });

  it("reads a code among the relocation places with the place before it", () => {
    expect(
      fill("Boston, MA", "United States", "Open to relocating to Austin, TX, Toronto, ON or UK"),
    ).toEqual([
      "boston",
      "massachusetts",
      "united states",
      "austin",
      "texas",
      "toronto",
      "ontario",
      "uk",
    ]);
  });
});

describe("relocating within one's own country", () => {
  function fill(location: string, country: string | undefined, places: string) {
    return deriveMatchingDefaults({
      target_roles: { primary: ["Backend Engineer"] },
      candidate: { location },
      location: { country },
      compensation: { location_flexibility: `Open to relocating to ${places}` },
    });
  }

  it.each([
    ["Austin, TX", "United States", "United States", "New York, NY"],
    ["Austin, TX", "United States", "USA", "Austin, TX"],
    ["Austin, TX", undefined, "United States", "New York, NY"],
    ["Bengaluru, Karnataka", "India", "India", "Pune"],
    ["Berlin", "Germany", "Deutschland", "München"],
    ["Ulm, Germany", undefined, "Germany", "Berlin"],
    ["Austin, TX", "United States", "United States, Berlin", "Berlin"],
    // The code leaves the country open, so it can't narrow the one the clause names.
    ["Gary, IN", undefined, "United States", "New York, NY"],
    ["Gary, IN", undefined, "United States", "Gary, IN"],
    ["Ulm, DE", undefined, "United States", "New York, NY"],
    ["Ulm, DE", undefined, "United States", "Ulm"],
    ["Ulm, DE", undefined, "Germany", "Berlin"],
  ])("opens the whole country: %s (%s) to %s takes %s", (location, country, places, job) => {
    expect(locationMatch(job, fill(location, country, places)).preferred).toBe(true);
  });

  it("keeps the home city for a move to another country or city", () => {
    const canada = fill("Austin, TX", "United States", "Canada");
    expect(canada.preferred_locations).toEqual(["austin", "texas", "united states", "canada"]);
    expect(locationMatch("Austin, TX", canada).preferred).toBe(true);
    expect(locationMatch("Toronto, ON", canada).preferred).toBe(true);
    expect(locationMatch("New York, NY", canada).preferred).toBe(false);
  });

  it("looks in the places when a place in the country is named too", () => {
    const both = fill("Austin, TX", "United States", "Seattle, United States");
    expect(locationMatch("Austin, TX", both).preferred).toBe(true);
    expect(locationMatch("Seattle, WA", both).preferred).toBe(true);
    expect(locationMatch("Boston, MA", both).preferred).toBe(false);
  });
});

describe("titles in any language", () => {
  it("keeps accented letters in a title's domain", () => {
    const m = buildMatchingPrefs({
      titles: ["Sécurité Engineer"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.role_domains).toEqual(["sécurité"]);
  });

  it("noun-first and compound titles match through the whole-title phrase", () => {
    const pairs = [
      ["Ingeniero de Software", "Ingeniero de Software Senior"],
      ["Développeur Backend", "Developpeur Backend (H/F)"],
      ["Softwareentwickler", "Senior Softwareentwickler (m/w/d)"],
      ["ソフトウェアエンジニア", "シニアソフトウェアエンジニア"],
    ] as const;
    for (const [target, job] of pairs) {
      const prefs = buildMatchingPrefs({
        titles: [target],
        locations: [],
        setups: ["remote", "hybrid", "on_site"],
      });
      expect(engineeringMatch(job, prefs).engineering, `${target} → ${job}`).toBe(true);
    }
  });

  it("drops an avoid word that collides with a title after folding", () => {
    const m = buildMatchingPrefs({
      titles: ["Developpeur Backend"],
      avoid: ["développeur", "intern"],
      locations: [],
      setups: ["remote", "hybrid", "on_site"],
    });
    expect(m.exclude_titles).toEqual(["intern"]);
  });
});
