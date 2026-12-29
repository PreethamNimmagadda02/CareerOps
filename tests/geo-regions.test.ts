import { describe, expect, it } from "vitest";

import { COUNTRY_CODES } from "../src/lib/geo/countries.js";
import { nameKey } from "../src/lib/geo/fold.js";
import {
  mentionedRegions,
  mentionsRegion,
  REGION_NAMES,
  REGIONS,
  regionMembers,
} from "../src/lib/geo/regions.js";
import {
  SUBDIVISIONS,
  subdivisionCountriesForCode,
  subdivisionsNamed,
} from "../src/lib/geo/subdivisions.js";

function members(name: string): string[] {
  const codes = regionMembers(name);
  expect(codes, name).not.toBeNull();
  return codes ?? [];
}

function sorted(codes: readonly string[]): string[] {
  return [...new Set(codes)].sort();
}

function codes(spaced: string): string[] {
  return spaced.split(" ");
}

function union(...lists: ReadonlyArray<readonly string[]>): string[] {
  return sorted(lists.flat());
}

function expectSubset(name: string, subset: readonly string[]): void {
  const missing = subset.filter((code) => !members(name).includes(code));
  expect(missing, `${name} is missing`).toEqual([]);
}

const EU = codes(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE",
);

describe("regionMembers", () => {
  it("pins the small regions exactly", () => {
    expect(members("EU")).toEqual(sorted(EU));
    expect(members("EEA")).toEqual(union(EU, codes("IS LI NO")));
    expect(members("DACH")).toEqual(sorted(codes("AT CH DE")));
    expect(members("Benelux")).toEqual(sorted(codes("BE LU NL")));
    expect(members("Baltics")).toEqual(sorted(codes("EE LT LV")));
    expect(members("GCC")).toEqual(sorted(codes("AE BH KW OM QA SA")));
    expect(members("ANZ")).toEqual(sorted(codes("AU NZ")));
    expect(members("SEA")).toEqual(sorted(codes("BN KH ID LA MY MM PH SG TH TL VN")));
  });

  it("includes the core members of the large regions", () => {
    expectSubset("Europe", union(members("EEA"), codes("GB CH UA RS BA AL MK ME MD TR")));
    expectSubset("Nordics", codes("DK FI IS NO SE"));
    expectSubset("Scandinavia", codes("DK NO SE"));
    expectSubset("CEE", codes("PL CZ SK HU RO BG SI HR EE LV LT RS UA"));
    expectSubset("Middle East", codes("AE SA QA KW BH OM IL JO LB IQ IR YE PS EG TR"));
    expectSubset("MENA", union(members("Middle East"), codes("DZ LY MA TN")));

    expect(members("EMEA")).toEqual(
      union(members("Europe"), members("Middle East"), members("Africa")),
    );
    expect(members("Africa").length).toBeGreaterThanOrEqual(54);
    expectSubset("Africa", codes("NG KE ZA EG MA GH RW ET TZ UG SN CI TN DZ"));

    expectSubset("Asia", codes("IN CN JP KR SG ID MY PH TH VN PK BD LK NP HK TW AE IL"));
    const middleEast = members("Middle East");
    expect(members("APAC")).toEqual(
      union(
        members("Asia").filter((code) => !middleEast.includes(code)),
        members("Oceania"),
      ),
    );
    expectSubset("APAC", codes("IN SG JP AU NZ CN KR ID PH VN HK TW"));
    expect(members("APAC")).not.toContain("AE");

    // The UN geoscheme reading: Central America and the Caribbean are part of North America.
    expect(members("North America")).toEqual(
      union(codes("US CA MX BM GL PM"), members("Central America"), members("Caribbean")),
    );
    expectSubset("Central America", codes("BZ CR GT HN NI PA SV"));
    expectSubset("Caribbean", codes("JM TT BB BS DO HT CU PR"));
    expectSubset("South America", codes("AR BO BR CL CO EC GY PE PY SR UY VE"));
    expectSubset(
      "LATAM",
      union(codes("MX CU DO PR"), members("Central America"), members("South America")),
    );
    expect(members("LATAM")).not.toContain("US");
    expect(members("LATAM")).not.toContain("CA");
    expectSubset(
      "Americas",
      union(members("North America"), members("LATAM"), members("Caribbean")),
    );
    expectSubset("Oceania", codes("AU NZ FJ PG"));
  });

  it("keeps each small region inside the larger ones it belongs to", () => {
    expectSubset("Europe", members("EU"));
    expectSubset("Europe", members("Nordics"));
    expectSubset("Europe", members("CEE"));
    expectSubset("Europe", members("DACH"));
    expectSubset("EU", members("Benelux"));
    expectSubset("EU", members("Baltics"));
    expectSubset("Nordics", members("Scandinavia"));
    expectSubset("Middle East", members("GCC"));
    expectSubset("Asia", members("SEA"));
    expectSubset("Oceania", members("ANZ"));
  });

  it("reads every region name the spec and today's eligibility use", () => {
    const names = [
      "Europe",
      "EU",
      "EEA",
      "EMEA",
      "APAC",
      "Asia",
      "LATAM",
      "LatAm",
      "Latin America",
      "South America",
      "Central America",
      "Caribbean",
      "the Caribbean",
      "North America",
      "Americas",
      "the Americas",
      "Africa",
      "Middle East",
      "MENA",
      "GCC",
      "Oceania",
      "ANZ",
      "DACH",
      "Nordics",
      "Nordic",
      "Scandinavia",
      "Benelux",
      "CEE",
      "Baltics",
      "SEA",
      "Southeast Asia",
      "South East Asia",
      "Asia Pacific",
      "Asia-Pacific",
      "European Union",
      "sea",
      "dach",
    ];
    for (const name of names) expect(regionMembers(name), name).not.toBeNull();
    for (const name of ["Worldwide", "Global", "Germany", "Remote", ""]) {
      expect(regionMembers(name), name).toBeNull();
    }
  });

  it("reads a region name written with '&' or other spacing and case", () => {
    expect(regionMembers("Europe, Middle East & Africa")).toEqual(members("EMEA"));
    expect(regionMembers("  THE  MIDDLE-EAST ")).toEqual(members("Middle East"));
    expect(regionMembers("Latinoamerica")).toEqual(members("LATAM"));
  });

  it("keeps region data consistent", () => {
    const known = new Set(COUNTRY_CODES);
    const owner = new Map<string, number>();
    REGIONS.forEach((region, index) => {
      expect(region.members.filter((code) => !known.has(code))).toEqual([]);
      expect([...region.members]).toEqual(sorted(region.members));
      for (const acronym of region.capitalsOnly) expect(acronym).toMatch(/^[A-Z]+$/);
      for (const name of [...region.names, ...region.capitalsOnly]) {
        const key = nameKey(name);
        expect(owner.get(key) ?? index, `${name} names two regions`).toBe(index);
        owner.set(key, index);
        expect(REGION_NAMES).toContain(key);
      }
    });
    expect(REGION_NAMES.filter((key) => key.startsWith("the "))).toEqual([]);
    expect(sorted(REGION_NAMES)).toEqual(sorted([...owner.keys()]));

    const first = regionMembers("EU");
    first?.push("US");
    expect(regionMembers("EU")).toEqual(sorted(EU));
  });

  it("reads NA only in capitals, everywhere", () => {
    // "na" is a common word in Portuguese, Czech and Polish.
    expect(REGION_NAMES).not.toContain("na");
    expect(regionMembers("na")).toBeNull();
    expect(regionMembers("Na")).toBeNull();
    expect(regionMembers("NA")).toEqual(members("North America"));
    expect(regionMembers(" NA ")).toEqual(members("North America"));
    for (const region of REGIONS) {
      for (const acronym of region.capitalsEverywhere ?? []) {
        expect(acronym).toMatch(/^[A-Z]+$/);
        expect(REGION_NAMES).not.toContain(nameKey(acronym));
      }
    }
  });

  it("reads New England as a region of the US", () => {
    expect(regionMembers("New England")).toEqual(["US"]);
  });
});

const SUBDIVISION_TEXTS: Array<[string, string[]]> = [
  ["US", ["California", "TX", "Texas", "CA", "WA", "TN", "Georgia"]],
  ["CA", ["Ontario", "ON", "QC", "Québec", "British Columbia"]],
  ["AU", ["NSW", "New South Wales", "Victoria"]],
  ["IN", ["Karnataka", "KA", "Maharashtra", "Telangana", "Tamil Nadu"]],
  ["BR", ["São Paulo", "SP", "Minas Gerais"]],
  ["MX", ["Jalisco", "Nuevo León", "CDMX"]],
  ["DE", ["Bayern", "Bavaria", "Nordrhein-Westfalen", "NRW"]],
  ["GB", ["Scotland", "England", "Wales", "Northern Ireland"]],
];

/** The countries with a subdivision of this code or name. */
function countriesOf(text: string): string[] {
  const named = subdivisionsNamed(text).map((id) => id.slice(0, 2));
  return [...new Set([...subdivisionCountriesForCode(text), ...named])];
}

describe("subdivisions", () => {
  it.each(SUBDIVISION_TEXTS)("reads subdivisions by name and by code: %s", (country, texts) => {
    for (const text of texts) expect(countriesOf(text), text).toContain(country);
  });

  it("reads other spellings of a subdivision name", () => {
    expect(countriesOf("Sao Paulo")).toEqual(["BR"]);
    expect(countriesOf("Quebec")).toEqual(["CA"]);
    expect(countriesOf("Jammu & Kashmir")).toEqual(["IN"]);
    expect(countriesOf("  north rhine-westphalia ")).toEqual(["DE"]);
    expect(countriesOf("Ciudad de México")).toEqual(["MX"]);
  });

  it("reads a name in capitals when no subdivision uses it as a code", () => {
    expect(countriesOf("IOWA")).toEqual(["US"]);
    expect(countriesOf("GOA")).toEqual(["IN"]);
  });

  it("finds none for a code in small letters, or for anything else", () => {
    for (const text of [
      "ca",
      "tx",
      "Nowhere",
      "",
      "HQ",
      "NYC",
      "SF",
      "EMEA",
      "USA",
      "TBD",
      "ANY",
    ]) {
      expect(countriesOf(text), text).toEqual([]);
    }
  });

  it("reads BC as British Columbia only", () => {
    expect(countriesOf("BC")).toEqual(["CA"]);
    expect(subdivisionCountriesForCode("BC")).toEqual(["CA"]);
  });

  it("lists the countries that use a code", () => {
    expect(subdivisionCountriesForCode("CA")).toEqual(["US"]);
    expect(subdivisionCountriesForCode("WA")).toEqual(["US", "AU"]);
    expect(subdivisionCountriesForCode("NT")).toEqual(["AU", "CA"]);
    expect(subdivisionCountriesForCode("TN")).toEqual(["US", "IN"]);
    expect(subdivisionCountriesForCode("SP")).toEqual(["BR"]);
    expect(subdivisionCountriesForCode("BY")).toEqual(["DE"]);
    expect(subdivisionCountriesForCode("ca")).toEqual([]);

    const first = subdivisionCountriesForCode("WA");
    first.push("GB");
    expect(subdivisionCountriesForCode("WA")).toEqual(["US", "AU"]);
  });

  it("keeps subdivision data consistent", () => {
    const counts = new Map<string, number>();
    for (const { country } of SUBDIVISIONS) counts.set(country, (counts.get(country) ?? 0) + 1);
    expect(Object.fromEntries(counts)).toEqual({
      US: 51,
      CA: 13,
      AU: 8,
      IN: 36,
      BR: 27,
      MX: 32,
      DE: 16,
      PK: 2,
      GB: 4,
    });

    for (const country of counts.keys()) {
      const records = SUBDIVISIONS.filter((record) => record.country === country);
      const allCodes = records.flatMap((record) => record.codes);
      for (const code of allCodes) {
        expect(code).toMatch(/^[A-Z]{2,4}$/);
        expect(code).not.toBe("UK");
      }
      expect(allCodes, `${country} codes`).toEqual([...new Set(allCodes)]);
      // Two spellings of one name may share a key ("Quebec", "Québec"); two records may not.
      const keys = records.flatMap((record) => [...new Set(record.names.map(nameKey))]);
      expect(keys, `${country} name keys`).toEqual([...new Set(keys)]);
      for (const record of records) {
        expect(record.names.length, `${country} record without a name`).toBeGreaterThan(0);
        expect(record.names, `${record.names[0]} spellings`).toEqual([...new Set(record.names)]);
      }
    }
  });
});

describe("mentionsRegion", () => {
  it.each([
    "Remote (EMEA)",
    "EMEA",
    "Remote - Europe",
    "APAC only",
    "Latin America",
    "Middle East and Africa",
    "SEA",
    "Remote - NA",
    "emea",
    "Remote (Asia-Pacific)",
    "Remote - EU",
  ])("finds a region named inside a longer text: %j", (text) => {
    expect(mentionsRegion(text)).toBe(true);
  });

  it.each(["sea view", "Seattle", "Berlin", "", "Remote", "Remote - na", "European", "N/A"])(
    "finds none in %j",
    (text) => {
      expect(mentionsRegion(text)).toBe(false);
    },
  );

  it.each(["South Africa", "Cape Town, South Africa", "Caribbean Netherlands", "África do Sul"])(
    "doesn't take a region word inside a country's name for a region: %j",
    (text) => {
      expect(mentionsRegion(text)).toBe(false);
    },
  );

  it("still finds a region beside such a country", () => {
    expect(mentionsRegion("South Africa or anywhere in Africa")).toBe(true);
  });
});

describe("mentionedRegions", () => {
  it("lists the members of each region apart, once each", () => {
    expect(mentionedRegions("London (EMEA), emea or North America")).toEqual([
      regionMembers("EMEA"),
      regionMembers("North America"),
    ]);
  });

  it.each(["", "Berlin", "sea view", "Cape Town, South Africa"])("finds none in %j", (text) => {
    expect(mentionedRegions(text)).toEqual([]);
  });
});
