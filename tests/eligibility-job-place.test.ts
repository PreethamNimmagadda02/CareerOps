import { describe, expect, it } from "vitest";

import {
  jobNeed,
  jobPlaces,
  type EligibilityFacts,
  type RemoteScope,
  type SponsorshipNeed,
} from "../src/lib/eligibility.js";
import { freeMovementCountries } from "../src/lib/geo/free-movement.js";
import type { WorkRights } from "../src/lib/work-rights.js";

/** Facts that say nothing: no sponsorship answer, no limits, not remote. */
function facts(over: Partial<EligibilityFacts> = {}): EligibilityFacts {
  return {
    sponsorship: { value: "unknown", quote: null },
    workAuthorization: { value: [], quote: null },
    minYears: { value: null, quote: null },
    clearance: { value: false, quote: null },
    remoteScope: { value: "not_remote", quote: null },
    languages: { value: [], quote: null },
    ...over,
  };
}

function scoped(value: RemoteScope): EligibilityFacts {
  return facts({ remoteScope: { value, quote: null } });
}

const IN: WorkRights = { countries: ["IN"], known: true };
const NONE: WorkRights = { countries: [], known: true };
const UNKNOWN: WorkRights = { countries: [], known: false };
const EU: WorkRights = { countries: freeMovementCountries("DE"), known: true };
const USC: WorkRights = { countries: ["US"], known: true };
const FR: WorkRights = { countries: freeMovementCountries("FR"), known: true };
const DE: WorkRights = { countries: freeMovementCountries("DE"), known: true };

describe("jobPlaces", () => {
  it.each<[string, string[], string[]]>([
    ["Bengaluru, Karnataka, India", ["IN"], ["IN"]],
    ["Austin, TX", ["US"], ["US"]],
    ["London | Berlin", ["GB", "DE"], ["GB", "DE"]],
    ["Cape Town, South Africa", ["ZA"], ["ZA"]],
    ["Remote - Germany", ["DE"], ["DE"]],
    ["Wilmington, DE", ["US"], ["US"]],
    // P2-B1: a town and its state code keep each other: never India or Germany.
    ["Indianapolis, IN", ["US"], ["US"]],
    // A city named beside a region pins the city's country only.
    ["Singapore (APAC)", expect.arrayContaining(["SG", "IN"]) as unknown as string[], ["SG"]],
    // Part 1 NB-3 and the Hong Kong rule, through placeInfo.
    ["Remote (IN, US)", ["IN", "US"], ["IN", "US"]],
    ["Hong Kong, China", ["HK"], ["HK"]],
    // Part 1 NB-5: a country beside codes that could each be a US state never pins.
    ["Remote in GA, AL, or Canada", ["CA"], []],
  ])(
    "reads countries and pinned countries from the job's location: %j",
    (location, countries, pinned) => {
      const places = jobPlaces(facts(), location);
      expect(places.countries).toEqual(countries);
      expect(places.pinned).toEqual(pinned);
    },
  );

  it("a region alone never pins a job", () => {
    const places = jobPlaces(facts(), "Remote (EMEA)");
    expect(places.countries).toContain("DE");
    expect(places.countries).toContain("GB");
    expect(places.countries).not.toContain("IN");
    expect(places.pinned).toEqual([]);
  });

  it.each(["Remote - NA", "North America", "Remote - Europe", "EMEA"])(
    "a whole or named region never pins: %j",
    (location) => {
      const places = jobPlaces(facts(), location);
      expect(places.countries.length).toBeGreaterThan(1);
      expect(places.pinned).toEqual([]);
    },
  );

  it.each([null, "", "TBD", "Multiple Locations", "Remote - Bay Area", "Remote (PT)"])(
    "reads nothing from a location it can't place: %j",
    (location) => {
      const places = jobPlaces(facts(), location);
      expect(places.countries).toEqual([]);
      expect(places.pinned).toEqual([]);
    },
  );

  it("adds the remote limit's countries", () => {
    expect(jobPlaces(scoped(["US", "Canada"]), null)).toEqual({
      countries: ["US", "CA"],
      pinned: ["US", "CA"],
      anywhere: false,
    });
    const emea = jobPlaces(scoped(["EMEA"]), null);
    expect(emea.countries).toContain("DE");
    expect(emea.pinned).toEqual([]);
    for (const zone of [["US time zones"], ["EST"], ["Remote (PT)"], ["Pacific Time"], ["ET"]]) {
      expect(jobPlaces(scoped(zone), null), zone[0]).toEqual({
        countries: [],
        pinned: [],
        anywhere: false,
      });
    }
  });

  it("reads a remote limit in order: region, time zone, country, place", () => {
    // P2-B2: a region mentioned in the entry is read as a region, never as Namibia.
    const na = jobPlaces(scoped(["Remote - NA"]), null);
    expect(na.countries).toContain("US");
    expect(na.pinned).toEqual([]);
    expect(jobPlaces(scoped(["India"]), null).pinned).toEqual(["IN"]);
    expect(jobPlaces(scoped(["Bengaluru, India"]), null).pinned).toEqual(["IN"]);
    expect(jobPlaces(scoped(["Lisbon, PT"]), null).pinned).toEqual(["PT"]);
    // The location and the limit are unioned, in order.
    expect(jobPlaces(scoped(["Canada"]), "Austin, TX").pinned).toEqual(["US", "CA"]);
  });

  it("knows a remote role with no limit", () => {
    expect(jobPlaces(scoped("anywhere"), null).anywhere).toBe(true);
    expect(jobPlaces(null, "Remote").anywhere).toBe(true);
    expect(jobPlaces(null, "Remote (US)").anywhere).toBe(false);
    expect(jobPlaces(null, "Remote - Worldwide").anywhere).toBe(true);
    expect(jobPlaces(null, null).anywhere).toBe(false);
  });
});

describe("jobNeed", () => {
  it.each<
    [string, WorkRights, string[], string | null, RemoteScope, SponsorshipNeed, string | null]
  >([
    ["unknown rights", UNKNOWN, ["IN"], "Austin, TX", "not_remote", "unknown", null],
    ["Indian citizen, Bengaluru job", IN, ["IN"], "Bengaluru", "not_remote", "no_need", null],
    ["Indian citizen, Austin job", IN, ["IN"], "Austin, TX", "not_remote", "needs", "US"],
    ["Indian citizen, Remote (EMEA)", IN, ["IN"], "Remote (EMEA)", "not_remote", "unknown", null],
    ["Indian citizen, no location", IN, ["IN"], null, "not_remote", "unknown", null],
    ["Indian citizen at home, remote anywhere", IN, ["IN"], null, "anywhere", "no_need", null],
    ["Indian citizen, no home, remote anywhere", IN, [], null, "anywhere", "no_need", null],
    [
      "Indian citizen living in the US, remote anywhere",
      IN,
      ["US"],
      null,
      "anywhere",
      "needs",
      "US",
    ],
    ["H-1B holder, Seattle job", NONE, ["US"], "Seattle, WA", "not_remote", "needs", "US"],
    ["H-1B holder, no location", NONE, ["US"], null, "not_remote", "needs", "US"],
    ["can work nowhere, no home, no location", NONE, [], null, "not_remote", "needs", null],
    ["EU citizen, Remote (EMEA)", EU, ["DE"], "Remote (EMEA)", "not_remote", "no_need", null],
    ["US citizen, Toronto job", USC, ["US"], "Toronto, ON", "not_remote", "needs", "CA"],
    [
      "US citizen, London or New York",
      USC,
      ["US"],
      "London | New York, NY",
      "not_remote",
      "no_need",
      null,
    ],
    ["US citizen, limit to US or Canada", USC, ["US"], null, ["US", "Canada"], "no_need", null],
    // P2-B2: a time zone or a region acronym is never a country to need a sponsor for.
    ["US citizen, Remote (PT)", USC, ["US"], "Remote (PT)", "not_remote", "unknown", null],
    ["US citizen, Remote - NA", USC, ["US"], "Remote - NA", "not_remote", "no_need", null],
    ["US citizen, limit Remote (PT)", USC, ["US"], null, ["Remote (PT)"], "unknown", null],
    ["US citizen, limit Remote - NA", USC, ["US"], null, ["Remote - NA"], "no_need", null],
    // A territory is workable for its sovereign's citizens.
    [
      "US citizen, San Juan job",
      USC,
      ["US"],
      "San Juan, Puerto Rico",
      "not_remote",
      "no_need",
      null,
    ],
    [
      "French citizen, Saint-Denis job",
      FR,
      ["FR"],
      "Saint-Denis, Réunion",
      "not_remote",
      "no_need",
      null,
    ],
    [
      "Indian citizen, San Juan job",
      IN,
      ["IN"],
      "San Juan, Puerto Rico",
      "not_remote",
      "needs",
      "PR",
    ],
    // Part 1 NB-5: codes that could each be a US state never pin the country beside them.
    [
      "Indian citizen, Remote in GA, AL, or Canada",
      IN,
      ["IN"],
      "Remote in GA, AL, or Canada",
      "not_remote",
      "unknown",
      null,
    ],
    // P2-B1: a town and its state code never pin India or Germany.
    [
      "Indian citizen, Indianapolis job",
      IN,
      ["IN"],
      "Indianapolis, IN",
      "not_remote",
      "needs",
      "US",
    ],
    ["German citizen, Wilmington job", DE, ["DE"], "Wilmington, DE", "not_remote", "needs", "US"],
    [
      "Indian citizen, Remote (IN, US)",
      IN,
      ["IN"],
      "Remote (IN, US)",
      "not_remote",
      "no_need",
      null,
    ],
    ["Indian citizen, Hong Kong job", IN, ["IN"], "Hong Kong, China", "not_remote", "needs", "HK"],
  ])(
    "works out the need per job: %s",
    (_label, rights, home, location, remoteScope, need, country) => {
      expect(jobNeed(scoped(remoteScope), { rights, home }, location)).toEqual({ need, country });
    },
  );

  it("never says needs for a US citizen on a time zone or a region acronym", () => {
    for (const location of ["Remote (PT)", "Remote - NA", "Remote (ET)", "Remote - NAMER"]) {
      expect(jobNeed(facts(), { rights: USC, home: ["US"] }, location).need, location).not.toBe(
        "needs",
      );
    }
  });

  it("reads facts that are missing as saying nothing", () => {
    expect(jobNeed(null, { rights: IN, home: ["IN"] }, "Bengaluru")).toEqual({
      need: "no_need",
      country: null,
    });
    expect(jobNeed(null, { rights: IN, home: ["IN"] }, "Remote")).toEqual({
      need: "no_need",
      country: null,
    });
  });
});

describe("fix round 1", () => {
  const citizen = (code: string): { rights: WorkRights; home: string[] } => ({
    rights: { countries: freeMovementCountries(code), known: true },
    home: [code],
  });

  it("Important 1: a Chinese citizen can take a job in mainland China listed beside Hong Kong", () => {
    expect(jobNeed(facts(), citizen("CN"), "Shanghai, China, Hong Kong")).toEqual({
      need: "no_need",
      country: null,
    });
    expect(jobNeed(facts(), citizen("CN"), "Beijing, China, Macau").need).toBe("no_need");
  });

  // Important 2: a city or state that a following code contradicts never pins the code's country.
  it.each<[string, string]>([
    ["Milano (MI)", "IT"],
    ["20121 Milano MI", "IT"],
    ["Cagliari (CA)", "IT"],
    ["Palermo (PA)", "IT"],
    ["Como (CO)", "IT"],
    ["Catania (CT)", "IT"],
    ["Messina (ME)", "IT"],
    ["Trento (TN)", "IT"],
    ["Varese (VA)", "IT"],
    ["Modena (MO)", "IT"],
    ["Bologna (BO)", "IT"],
    ["Genova (GE)", "IT"],
    ["Brescia (BS)", "IT"],
    ["Cuneo (CN)", "IT"],
    ["Pisa (PI)", "IT"],
    ["Genève (GE)", "CH"],
    ["Geneva, GE", "CH"],
    ["Basel, BS", "CH"],
    ["Johannesburg, GP", "ZA"],
    ["Pretoria, GP", "ZA"],
    ["Beijing, BJ", "CN"],
    ["Shenzhen, GD", "CN"],
    ["Kuala Lumpur, KL", "MY"],
    ["Jakarta, JK", "ID"],
    ["Bogota, DC", "CO"],
    ["Barcelona, CT", "ES"],
    ["Valencia, VC", "ES"],
  ])("Important 2: a citizen at home on %j (%s) never needs a sponsor", (location, code) => {
    expect(jobNeed(facts(), citizen(code), location).need).not.toBe("needs");
  });

  it.each(["Ontario, CA", "Ontario, CA 91761"])(
    "Important 2: a US citizen on %j never needs a sponsor",
    (location) => {
      expect(jobNeed(facts(), { rights: USC, home: ["US"] }, location).need).not.toBe("needs");
    },
  );

  it("Important 2: Paris, TX is still the US for a US citizen and an H-1B holder", () => {
    expect(jobNeed(facts(), { rights: USC, home: ["US"] }, "Paris, TX")).toEqual({
      need: "no_need",
      country: null,
    });
    expect(jobNeed(facts(), { rights: NONE, home: ["US"] }, "Paris, TX")).toEqual({
      need: "needs",
      country: "US",
    });
  });

  it("Minor 1: pinned countries follow the order they are written in", () => {
    expect(jobPlaces(facts(), "Remote, LATAM (Brazil, Mexico, Argentina)").pinned).toEqual([
      "BR",
      "MX",
      "AR",
    ]);
    expect(jobPlaces(facts(), "Remote - EMEA (UK, Germany)").pinned).toEqual(["GB", "DE"]);
    expect(jobNeed(facts(), { rights: IN, home: ["IN"] }, "Remote - EMEA (UK, Germany)")).toEqual({
      need: "needs",
      country: "GB",
    });
  });

  it.each(["Remote (CA, US)", "Remote (MA, US)"])(
    "Minor 2: the sponsor country for a US-resident H-1B holder on %j is the US",
    (location) => {
      expect(jobNeed(facts(), { rights: NONE, home: ["US"] }, location)).toEqual({
        need: "needs",
        country: "US",
      });
    },
  );

  it.each<[string, string, WorkRights, string[]]>([
    ["German citizen", "Remote - North America", DE, ["DE"]],
    ["German citizen", "Remote - LATAM", DE, ["DE"]],
    ["German citizen", "Remote - Caribbean", DE, ["DE"]],
    ["US citizen", "Remote - APAC", USC, ["US"]],
    ["US citizen", "Remote - LATAM", USC, ["US"]],
  ])(
    "Minor 3: a %s on %j isn't cleared through a territory in the region",
    (_label, location, rights, home) => {
      expect(jobNeed(facts(), { rights, home }, location)).toEqual({
        need: "unknown",
        country: null,
      });
    },
  );
});

describe("fix round 2", () => {
  const citizen = (code: string): { rights: WorkRights; home: string[] } => ({
    rights: { countries: freeMovementCountries(code), known: true },
    home: [code],
  });

  // N2: a territory read only as a guess still counts toward its sovereign.
  it.each<[string, string]>([
    ["Tamuning (GU)", "US"],
    ["Saint-Denis (RE)", "FR"],
  ])("N2: a citizen of the sovereign on %j needs no sponsor", (location, code) => {
    expect(jobNeed(facts(), citizen(code), location)).toEqual({ need: "no_need", country: null });
  });

  it("N2: anyone else on a guessed territory stays unknown", () => {
    expect(jobNeed(facts(), { rights: IN, home: ["IN"] }, "Tamuning (GU)")).toEqual({
      need: "unknown",
      country: null,
    });
  });

  it.each(["Remote - APAC", "Remote - Oceania", "Remote - LATAM"])(
    "N2: a US citizen on %j still isn't cleared through a territory in the region",
    (location) => {
      expect(jobNeed(facts(), citizen("US"), location)).toEqual({
        need: "unknown",
        country: null,
      });
    },
  );

  // N3: "Ontario, CA" is the province or Ontario, California; neither is pinned.
  it.each(["Ontario, CA", "Ontario, CA 91761"])(
    "N3: %j is Canada or the US, pinned to neither",
    (location) => {
      expect(jobPlaces(facts(), location)).toEqual({
        countries: ["CA", "US"],
        pinned: [],
        anywhere: false,
      });
      expect(jobNeed(facts(), citizen("US"), location)).toEqual({ need: "no_need", country: null });
      expect(jobNeed(facts(), citizen("CA"), location)).toEqual({ need: "no_need", country: null });
      expect(jobNeed(facts(), { rights: IN, home: ["IN"] }, location)).toEqual({
        need: "unknown",
        country: null,
      });
    },
  );

  it.each<[string, string]>([
    ["Toronto, Ontario, CA", "CA"],
    ["Karnataka, IN", "IN"],
    ["Bavaria, DE", "DE"],
    ["British Columbia, CA", "CA"],
  ])("N3: %j is still only %s, so a US citizen isn't cleared there", (location, code) => {
    expect(jobPlaces(facts(), location).countries).toEqual([code]);
    expect(jobNeed(facts(), citizen("US"), location).need).not.toBe("no_need");
  });
});
