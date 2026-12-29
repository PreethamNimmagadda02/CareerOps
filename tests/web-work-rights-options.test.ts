import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { freeMovementCountries } from "../src/lib/geo/free-movement.js";
import type { Profile } from "../src/lib/profile-store.js";
import {
  addCountry,
  addLanguage,
  countryOptions,
  EEA_SHORTCUT_LABEL,
  prefillLanguages,
  withCodes,
  type WorkLanguage,
} from "../web/lib/work-rights-options.ts";

const COUNTRY_ERROR = "We don't know that country. Pick one from the list.";
const LANGUAGE_ERROR = "We don't know that language. Try its English name.";

const EEA_AND_CH = freeMovementCountries("DE");

/** A profile with only the fields the form reads. */
function profileWith(parts: {
  location?: Partial<Profile["location"]>;
  candidate?: Partial<Profile["candidate"]>;
}): Profile {
  return parts as unknown as Profile;
}

describe("work countries", () => {
  it("adds a country written any way, once", () => {
    const first = addCountry([], "Deutschland");
    expect(first).toEqual({ codes: ["DE"], error: null });
    expect(addCountry(first.codes, "germany")).toEqual({ codes: ["DE"], error: null });
    expect(addCountry(first.codes, "Narnia")).toEqual({ codes: ["DE"], error: COUNTRY_ERROR });
  });

  it("ignores a blank entry without an error", () => {
    expect(addCountry(["DE"], "   ")).toEqual({ codes: ["DE"], error: null });
  });

  it("adds each country once, after the list", () => {
    expect(withCodes(["GB"], ["GB", "IE", "IE"])).toEqual(["GB", "IE"]);
  });

  it("names the shortcut after the 31 countries it adds", () => {
    expect(EEA_SHORTCUT_LABEL).toBe("All EU/EEA countries and Switzerland");
    expect(EEA_AND_CH).toHaveLength(31);
  });

  it("lists countries by English name", () => {
    const options = countryOptions();
    expect(options).toHaveLength(249);
    const names = options.map((option) => option.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(options).toContainEqual({ code: "CI", name: "Côte d’Ivoire" });
  });
});

describe("work languages", () => {
  const cv = [
    { language: "French", proficiency: "Native" },
    { language: "English", proficiency: "" },
  ];

  it("pre-fills languages from the profile, else the CV", () => {
    const saved = profileWith({ candidate: { languages: [{ name: "Deutsch", level: "C1" }] } });
    expect(prefillLanguages(saved, cv)).toEqual([{ name: "Deutsch", level: "C1" }]);

    const fromCv: WorkLanguage[] = [{ name: "French", level: "Native" }, { name: "English" }];
    expect(prefillLanguages(profileWith({ candidate: {} }), cv)).toEqual(fromCv);
    expect(prefillLanguages(profileWith({ candidate: { languages: [] } }), cv)).toEqual(fromCv);
    expect(prefillLanguages(null, cv)).toEqual(fromCv);
    expect(prefillLanguages(null, [])).toEqual([]);
  });

  it("adds a language by any name, keeping it as typed, once", () => {
    const first = addLanguage([], "Deutsch");
    expect(first).toEqual({ languages: [{ name: "Deutsch" }], error: null });
    expect(addLanguage(first.languages, "Klingon")).toEqual({
      languages: [{ name: "Deutsch" }],
      error: LANGUAGE_ERROR,
    });
    expect(addLanguage(first.languages, "German")).toEqual({
      languages: [{ name: "Deutsch" }],
      error: null,
    });
  });
});

describe("adding several languages at once", () => {
  it.each<[string, WorkLanguage[]]>([
    ["English, Spanish", [{ name: "English" }, { name: "Spanish" }]],
    ["Hindi/Urdu", [{ name: "Hindi" }, { name: "Urdu" }]],
    ["English and German", [{ name: "English" }, { name: "German" }]],
    ["English (C1 or higher)", [{ name: "English (C1 or higher)" }]],
    ["German (B2 or above), English", [{ name: "German (B2 or above)" }, { name: "English" }]],
    ["English, english", [{ name: "English" }]],
  ])("%s", (input, expected) => {
    expect(addLanguage([], input)).toEqual({ languages: expected, error: null });
  });

  it("adds the known parts and names the unknown one", () => {
    expect(addLanguage([], "English, Klingon")).toEqual({
      languages: [{ name: "English" }],
      error: "We don't know Klingon. Try its English name.",
    });
  });

  it("names every unknown part", () => {
    expect(addLanguage([], "Klingon, Elvish, French")).toEqual({
      languages: [{ name: "French" }],
      error: "We don't know Klingon or Elvish. Try their English names.",
    });
  });

  it("skips a part already listed under another name", () => {
    expect(addLanguage([{ name: "Deutsch" }], "German, French")).toEqual({
      languages: [{ name: "Deutsch" }, { name: "French" }],
      error: null,
    });
  });

  it("splits a CV entry that lists several languages", () => {
    expect(
      prefillLanguages(null, [{ language: "English, Spanish", proficiency: "Fluent" }]),
    ).toEqual([
      { name: "English", level: "Fluent" },
      { name: "Spanish", level: "Fluent" },
    ]);
  });
});

describe("final review: the options module stays out of the judge", () => {
  it("never imports eligibility.ts, so the judge isn't in the onboarding and profile bundles", () => {
    const source = readFileSync(
      new URL("../web/lib/work-rights-options.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/src\/lib\/eligibility/);
  });

  it("splits typed languages on '&' and '+' as the judge does", () => {
    expect(addLanguage([], "English & Spanish")).toEqual({
      languages: [{ name: "English" }, { name: "Spanish" }],
      error: null,
    });
    expect(addLanguage([], "Hindi + Urdu")).toEqual({
      languages: [{ name: "Hindi" }, { name: "Urdu" }],
      error: null,
    });
  });
});

describe("final review I5: free-movement partners", () => {
  it.each(["EU", "eu", "EEA", "European Union", "European Economic Area", "Schengen", "EU/EEA"])(
    "typing %j adds the shortcut's countries",
    (typed) => {
      expect(addCountry(["IN"], typed)).toEqual({ codes: ["IN", ...EEA_AND_CH], error: null });
    },
  );

  it("still refuses a region that isn't one free-movement area", () => {
    expect(addCountry([], "Europe")).toEqual({ codes: [], error: COUNTRY_ERROR });
    expect(addCountry([], "APAC")).toEqual({ codes: [], error: COUNTRY_ERROR });
  });

  it.each(["Benelux", "DACH", "Baltics", "Nordics", "Scandinavia"])(
    "refuses %j: only the EU, the EEA and Schengen use the shortcut (re-review minor 4)",
    (typed) => {
      expect(addCountry(["IN"], typed)).toEqual({ codes: ["IN"], error: COUNTRY_ERROR });
    },
  );

  it.each(["E.U.", "the European Union", "schengen area", "EEA "])(
    "takes the spelling %j",
    (typed) => {
      expect(addCountry([], typed)).toEqual({ codes: EEA_AND_CH, error: null });
    },
  );
});
