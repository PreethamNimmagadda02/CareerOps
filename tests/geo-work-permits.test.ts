import { describe, expect, it } from "vitest";

import { COUNTRY_CODES } from "../src/lib/geo/countries.js";
import { foldText } from "../src/lib/geo/fold.js";
import {
  FREE_MOVEMENT_AREAS,
  TERRITORY_SOVEREIGN,
  freeMovementCountries,
  sovereignOf,
} from "../src/lib/geo/free-movement.js";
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

  it.each([
    ["Open work permit", "CA"],
    ["Post-Graduation Work Permit", "CA"],
    ["PGWP", "CA"],
    ["Federal Skilled Worker", "CA"],
    ["Quebec Skilled Worker", "CA"],
    ["EAD", "US"],
    ["Employment Authorization Document", "US"],
    ["Personalised Employment Pass", "SG"],
    ["Post-study work visa", "NZ"],
    ["Partner work visa", "NZ"],
    ["Graduate visa", "GB"],
    ["Temporary Graduate", "AU"],
    ["485", "AU"],
  ] as const)("holds the open permits as the right to work: %s", (name, country) => {
    const found = permit(name);
    expect(found.country).toBe(country);
    expect(found.kind).toBe("residence");
  });

  it.each([
    ["Open work permit", "work permit"],
    ["Post-study work visa", "work visa"],
    ["Partner work visa", "work visa"],
    ["Accredited Employer Work Visa", "work visa"],
    ["Personalised Employment Pass", "Employment Pass"],
    ["Federal Skilled Worker", "Skilled Worker"],
    ["Quebec Skilled Worker", "Skilled Worker"],
  ])("lists both a longer name and the shorter one inside it: %s, %s", (longer, shorter) => {
    const long = permit(longer);
    const short = permit(shorter);
    expect(long).not.toBe(short);
    // Different in kind or in country: reading the shorter name out of the longer one would be wrong.
    expect([long.kind, long.country]).not.toEqual([short.kind, short.country]);
  });

  it("tells every name that holds another name apart from it", () => {
    const words = (name: string): string[] => name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const holds = (outer: string[], inner: string[]): boolean =>
      inner.length < outer.length &&
      outer.some((_, start) => inner.every((word, offset) => outer[start + offset] === word));
    let pairs = 0;
    for (const outer of WORK_PERMITS) {
      for (const inner of WORK_PERMITS) {
        if (outer === inner) continue;
        for (const outerName of outer.names) {
          for (const innerName of inner.names) {
            if (!holds(words(outerName), words(innerName))) continue;
            pairs += 1;
            expect([outer.kind, outer.country], `${outerName} holds ${innerName}`).not.toEqual([
              inner.kind,
              inner.country,
            ]);
          }
        }
      }
    }
    expect(pairs).toBeGreaterThanOrEqual(7);
  });

  it("makes TN count only next to a visa word, since TN is also a US state", () => {
    expect(permit("TN").needsVisaWord).toBe(true);
    // Today's readers match these bare, so they must stay bare.
    for (const name of ["H-1B", "OPT", "CPT", "F-1", "J-1", "L-1"]) {
      expect(permit(name).needsVisaWord, name).toBeFalsy();
    }
  });

  it("makes ICT, 485 and Skills in Demand count only next to a visa word, and leaves the rest bare", () => {
    for (const name of ["ICT", "485", "Skills in Demand"]) {
      expect(permit(name).needsVisaWord, name).toBe(true);
    }
    for (const name of ["Intra-Company Transfer", "Tier 2", "Blue Card", "482", "work permit"]) {
      expect(permit(name).needsVisaWord, name).toBeFalsy();
    }
  });

  it("marks only the visa types a bare No answer has always been read for", () => {
    const marked = WORK_PERMITS.filter((entry) => entry.answeredNo).flatMap((entry) => entry.names);
    expect(marked.sort()).toEqual(
      [
        "H-1B",
        "L-1",
        "L-1A",
        "L-1B",
        "F-1",
        "J-1",
        "OPT",
        "Optional Practical Training",
        "CPT",
        "Curricular Practical Training",
      ].sort(),
    );
    for (const entry of WORK_PERMITS.filter((each) => each.answeredNo)) {
      expect(entry.kind, entry.names.join()).toBe("visa");
    }
    for (const name of ["work permit", "Employment Pass", "Blue Card", "Skilled Worker"]) {
      expect(permit(name).answeredNo, name).toBeFalsy();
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

describe("sovereignOf", () => {
  it("names the sovereign of a territory with its own code, in any case", () => {
    expect(sovereignOf("PR")).toBe("US");
    expect(sovereignOf("re")).toBe("FR");
    expect(sovereignOf("Gl")).toBe("DK");
    expect(sovereignOf("AX")).toBe("FI");
  });

  it("reads a country, a left-out territory, an unknown code and nothing as no sovereign", () => {
    for (const code of [
      "US",
      "JE",
      "GG",
      "IM",
      "AS",
      "AW",
      "CW",
      "SX",
      "PF",
      "NC",
      "XX",
      "",
      "constructor",
    ]) {
      expect(sovereignOf(code), code).toBeNull();
    }
  });

  it("maps real codes to real codes, with a territory never its own sovereign", () => {
    expect(Object.keys(TERRITORY_SOVEREIGN)).toHaveLength(13);
    for (const [territory, sovereign] of Object.entries(TERRITORY_SOVEREIGN)) {
      expect(COUNTRY_CODES, territory).toContain(territory);
      expect(COUNTRY_CODES, sovereign).toContain(sovereign);
      expect(territory).not.toBe(sovereign);
      expect(sovereignOf(territory)).toBe(sovereign);
    }
  });

  it("leaves the free-movement areas as they were", () => {
    expect(FREE_MOVEMENT_AREAS.map((area) => area.members.length)).toEqual([31, 2, 2]);
    expect(freeMovementCountries("US")).toEqual(["US"]);
    expect(freeMovementCountries("PR")).toEqual(["PR"]);
  });
});
