import { describe, expect, it } from "vitest";

import type { Profile } from "../src/lib/profile-store.js";
import {
  addAllEea,
  addCountry,
  addLanguage,
  countryOptions,
  EEA_SHORTCUT_LABEL,
  knownWorkCountries,
  prefillLanguages,
  prefillWorkCountries,
  removeChip,
  workCountryChips,
  workPrefsPatch,
  type WorkLanguage,
} from "../web/lib/work-rights-options.ts";

const COUNTRY_ERROR = "We don't know that country. Pick one from the list.";
const LANGUAGE_ERROR = "We don't know that language. Try its English name.";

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

  it("the EU/EEA shortcut adds every EEA country and shows as one chip", () => {
    expect(EEA_SHORTCUT_LABEL).toBe("All EU/EEA countries");
    const codes = addAllEea(["IN"]);
    expect(codes).toHaveLength(31);

    const chips = workCountryChips(codes);
    expect(chips).toHaveLength(2);
    expect(chips[0]).toMatchObject({ key: "EEA", label: "All EU/EEA countries" });
    expect(chips[0]?.codes).toHaveLength(30);
    expect(chips[1]).toMatchObject({ key: "IN", label: "India", codes: ["IN"] });

    const eeaChip = chips[0];
    if (eeaChip === undefined) throw new Error("no EEA chip");
    expect(removeChip(codes, eeaChip)).toEqual(["IN"]);

    const oneMissing = codes.filter((code) => code !== "NO");
    const split = workCountryChips(oneMissing);
    expect(split.some((chip) => chip.key === "EEA")).toBe(false);
    expect(split).toHaveLength(30);
  });

  it("shows one chip per country, A–Z by English name", () => {
    expect(workCountryChips(["US", "DE", "IN"]).map((chip) => chip.label)).toEqual([
      "Germany",
      "India",
      "United States",
    ]);
  });

  it("lists countries by English name", () => {
    const options = countryOptions();
    expect(options).toHaveLength(249);
    const names = options.map((option) => option.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(options).toContainEqual({ code: "CI", name: "Côte d’Ivoire" });
  });

  it.each<[string, Parameters<typeof profileWith>[0], string[]]>([
    ["a saved list", { location: { work_countries: ["GB"] } }, ["GB"]],
    [
      "a citizen who needs sponsorship abroad",
      { location: { visa_status: "Indian citizen; need sponsorship abroad", country: "India" } },
      ["IN"],
    ],
    ["an H-1B holder", { location: { visa_status: "H-1B", country: "United States" } }, []],
    ["no visa status", { location: { country: "Brazil" } }, ["BR"]],
  ])("pre-fills work countries without guessing for visa holders: %s", (_, parts, expected) => {
    expect(prefillWorkCountries(profileWith(parts))).toEqual(expected);
  });

  it("pre-fills nothing without a profile", () => {
    expect(prefillWorkCountries(null)).toEqual([]);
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

describe("the profile page's work countries", () => {
  const usCitizen = profileWith({
    location: { visa_status: "US citizen", country: "United States" },
  });

  it("shows the countries the visa status already gives", () => {
    expect(knownWorkCountries(usCitizen)).toEqual(["US"]);
    expect(workCountryChips(knownWorkCountries(usCitizen))).toEqual([
      { key: "US", label: "United States", codes: ["US"] },
    ]);
  });

  it("keeps them when the user adds a country", () => {
    const { codes, error } = addCountry(knownWorkCountries(usCitizen), "Canada");
    expect(error).toBeNull();
    expect([...codes].sort()).toEqual(["CA", "US"]);
  });

  it("never shows the home guess: no visa status and a country is not set", () => {
    const german = profileWith({ location: { visa_status: "", country: "Germany" } });
    expect(knownWorkCountries(german)).toEqual([]);
    expect(prefillWorkCountries(german)).toEqual(["DE"]);
  });
});

describe("workPrefsPatch", () => {
  const countries = { value: ["DE"], changed: false };
  const languages = { value: [{ name: "German" }], changed: false };

  it("leaves out a field the user never changed, so a prefill is never saved", () => {
    expect(workPrefsPatch(countries, languages)).toEqual({});
  });

  it("sends a field the user changed", () => {
    expect(workPrefsPatch({ ...countries, changed: true }, languages)).toEqual({
      work_countries: ["DE"],
    });
    expect(workPrefsPatch(countries, { ...languages, changed: true })).toEqual({
      languages: [{ name: "German" }],
    });
  });

  it("sends a list the user emptied", () => {
    expect(workPrefsPatch({ value: [], changed: true }, { value: [], changed: true })).toEqual({
      work_countries: [],
      languages: [],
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
