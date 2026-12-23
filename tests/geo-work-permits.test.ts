import { describe, expect, it } from "vitest";

import { COUNTRY_CODES } from "../src/lib/geo/countries.js";
import { foldText } from "../src/lib/geo/fold.js";
import { FREE_MOVEMENT_AREAS, freeMovementCountries } from "../src/lib/geo/free-movement.js";
import { regionMembers } from "../src/lib/geo/regions.js";
import { WORK_PERMITS, WORK_RIGHTS_WORDS, type WorkPermit } from "../src/lib/geo/work-permits.js";

/** Lower case, with dots, hyphens and spaces gone: "H-1B", "h1b" and "H 1B" are one name. */
function plain(name: string): string {
  return name.toLowerCase().replace(/[.\-\s]/g, "");
}

function permit(name: string): WorkPermit {
  const found = WORK_PERMITS.find((entry) =>
    entry.names.some((each) => plain(each) === plain(name)),
  );
  expect(found, name).toBeDefined();
  return found as WorkPermit;
}

describe("WORK_PERMITS", () => {
  it("every permit names a real country or none", () => {
    for (const entry of WORK_PERMITS) {
      expect(entry.names.length, entry.names.join()).toBeGreaterThan(0);
      if (entry.country !== null)
        expect(COUNTRY_CODES, entry.names.join()).toContain(entry.country);
      expect(["visa", "residence"], entry.names.join()).toContain(entry.kind);
    }
  });

  it("no permit name appears twice", () => {
    const names = WORK_PERMITS.flatMap((entry) => entry.names.map(plain));
    const twice = names.filter((name, index) => names.indexOf(name) !== index);
    expect(twice).toEqual([]);
  });

  it("writes every name without stray spaces or empty names", () => {
    for (const entry of WORK_PERMITS) {
      for (const name of entry.names) expect(name, name).toBe(name.trim().replace(/\s+/g, " "));
      expect(entry.names.every((name) => plain(name) !== "")).toBe(true);
    }
  });

  it.each([
    ["H-1B", "US", "visa"],
    ["OPT", "US", "visa"],
    ["CPT", "US", "visa"],
    ["F-1", "US", "visa"],
    ["J-1", "US", "visa"],
    ["L-1", "US", "visa"],
    ["O-1", "US", "visa"],
    ["E-3", "US", "visa"],
    ["TN", "US", "visa"],
    ["Green card", "US", "residence"],
    ["OCI", "IN", "residence"],
    ["Blue Card", null, "visa"],
    ["Skilled Worker", "GB", "visa"],
    ["Tier 2", "GB", "visa"],
    ["ICT", null, "visa"],
    ["TSS", "AU", "visa"],
    ["482", "AU", "visa"],
    ["Employment Pass", "SG", "visa"],
    ["S Pass", "SG", "visa"],
    ["work permit", null, "visa"],
    ["work visa", null, "visa"],
    ["iqama", "SA", "visa"],
  ] as const)("holds the permits the visa readers rely on: %s", (name, country, kind) => {
    const found = permit(name);
    expect(found.country).toBe(country);
    expect(found.kind).toBe(kind);
  });

  it("makes TN count only next to a visa word, since TN is also a US state", () => {
    expect(permit("TN").needsVisaWord).toBe(true);
    // Today's readers match these bare, so they must stay bare.
    for (const name of ["H-1B", "OPT", "CPT", "F-1", "J-1", "L-1"]) {
      expect(permit(name).needsVisaWord, name).toBeFalsy();
    }
  });

  it("calls a residence permit a right to work in a named country", () => {
    for (const entry of WORK_PERMITS.filter((each) => each.kind === "residence")) {
      expect(entry.country, entry.names.join()).not.toBeNull();
    }
  });
});

describe("WORK_RIGHTS_WORDS", () => {
  it("every status word list is folded and non-empty", () => {
    for (const [group, list] of Object.entries(WORK_RIGHTS_WORDS)) {
      expect(list.length, group).toBeGreaterThan(0);
      for (const entry of list) expect(entry, `${group}: ${entry}`).toBe(foldText(entry));
    }
  });

  it("has the six lists the visa readers use", () => {
    expect(Object.keys(WORK_RIGHTS_WORDS).sort()).toEqual([
      "abroad",
      "authorized",
      "citizenship",
      "needsSponsor",
      "notHeld",
      "residence",
    ]);
  });
});

describe("freeMovementCountries", () => {
  it("citizens of an EEA country or Switzerland work across the EEA and Switzerland", () => {
    const germany = freeMovementCountries("DE");
    expect(germany).toHaveLength(31);
    expect(germany).toEqual(expect.arrayContaining(["CH", "NO", "IS", "LI"]));
    expect(germany).not.toContain("GB");
    expect(freeMovementCountries("de")).toEqual(germany);
    expect(freeMovementCountries("CH")).toEqual(germany);
    expect(germany).toEqual([...germany].sort());
  });

  it("the UK and Ireland, and Australia and New Zealand, share their own areas", () => {
    expect(freeMovementCountries("GB")).toEqual(["GB", "IE"]);
    const ireland = freeMovementCountries("IE");
    expect(ireland).toHaveLength(32);
    expect(ireland).toContain("GB");
    expect(ireland).toEqual([...ireland].sort());
    expect(freeMovementCountries("AU")).toEqual(["AU", "NZ"]);
    expect(freeMovementCountries("nz")).toEqual(["AU", "NZ"]);
  });

  it("a country in no area is alone, an unknown code is nothing", () => {
    expect(freeMovementCountries("IN")).toEqual(["IN"]);
    expect(freeMovementCountries("XX")).toEqual([]);
    expect(freeMovementCountries("")).toEqual([]);
  });

  it("hands out a new array each call", () => {
    const first = freeMovementCountries("DE");
    first.pop();
    expect(freeMovementCountries("DE")).toHaveLength(31);
  });

  it("the EEA area is the EEA region plus Switzerland", () => {
    const area = FREE_MOVEMENT_AREAS.find((each) => each.members.includes("DE"));
    expect(area?.members).toEqual([...(regionMembers("EEA") ?? []), "CH"].sort());
  });

  it("lists every area A–Z, with real countries only", () => {
    for (const area of FREE_MOVEMENT_AREAS) {
      expect(area.members, area.name).toEqual([...area.members].sort());
      for (const code of area.members)
        expect(COUNTRY_CODES, `${area.name}: ${code}`).toContain(code);
    }
  });
});
