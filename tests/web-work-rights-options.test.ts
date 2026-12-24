import { describe, expect, it } from "vitest";

import type { Profile } from "../src/lib/profile-store.js";
import {
  addAllEea,
  addCountry,
  addLanguage,
  countryOptions,
  EEA_SHORTCUT_LABEL,
  prefillLanguages,
  prefillWorkCountries,
  removeChip,
  workCountryChips,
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
