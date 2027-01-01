import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import { candidateFrom, yearsWorked } from "../src/lib/job-fit.js";
import type { Profile } from "../src/lib/profile-store.js";
import {
  validateCandidateReadiness,
  validateMatchingReadiness,
  wantedTitles,
} from "../src/lib/profile-validation.js";
import { buildMatchingPrefs } from "../web/lib/matching-defaults.js";

// The made-up people the chooser check scores lists for (scripts/check-people). The design says
// who they must be; a set that doesn't meet it would spend about 200 paid scores a person on a
// check that cannot count.

interface Person {
  name: string;
  software: boolean;
  profile: Profile;
  cv: CV;
}

const DIR = join(import.meta.dirname, "..", "scripts", "check-people");
const FILES = readdirSync(DIR).filter((file) => file.endsWith(".json"));
const PEOPLE = FILES.map(
  (file) => [file, JSON.parse(readFileSync(join(DIR, file), "utf8")) as Person] as const,
);
/** The day the years are counted up to, so the count doesn't move with the clock. */
const NOW = new Date("2027-01-01T00:00:00Z");
/** The fields of people who build software or work with its data. */
const TECH = ["software", "data-ai", "hardware"] as const;

describe("the check's people, as a set", () => {
  it("has ten or more, four or more of them outside software", () => {
    expect(PEOPLE.length).toBeGreaterThanOrEqual(10);
    expect(PEOPLE.filter(([, person]) => !person.software).length).toBeGreaterThanOrEqual(4);
  });

  it("gives each person their own name and email", () => {
    expect(new Set(PEOPLE.map(([, person]) => person.name)).size).toBe(PEOPLE.length);
    expect(new Set(PEOPLE.map(([, person]) => person.profile.candidate.email)).size).toBe(
      PEOPLE.length,
    );
  });

  it("has three or more people with the grade titles Indian firms use, in and outside software", () => {
    // "Assistant Manager", "Deputy Manager", "AVP": a grade, so the chooser must place them by
    // their years. A set without them could pass while these people's lists come out upside down.
    const graded = PEOPLE.filter(([, { cv }]) =>
      /\b(?:assistant|deputy|associate) (?:\w+ )?manager\b|\bavp\b|\bassistant vice president\b/i.test(
        cv.experience[0]?.role ?? "",
      ),
    );
    expect(graded.length).toBeGreaterThanOrEqual(3);
    expect(graded.some(([, person]) => person.software)).toBe(true);
    expect(graded.some(([, person]) => !person.software)).toBe(true);
    for (const [, { cv, profile }] of graded) {
      const years = yearsWorked(cv.experience, NOW) ?? 0;
      const level = candidateFrom(cv, NOW, wantedTitles(profile)).level;
      expect(level).toBe(years < 3 ? "junior" : years < 6 ? "mid" : years < 10 ? "senior" : "lead");
    }
  });

  it("covers marketing, finance, design, sales and operations", () => {
    const fields = new Set(
      PEOPLE.flatMap(([, { cv, profile }]) => [
        ...candidateFrom(cv, NOW, wantedTitles(profile)).fields,
      ]),
    );
    for (const field of ["marketing", "finance", "design", "sales", "operations"]) {
      expect(fields).toContain(field);
    }
  });
});

describe.each(PEOPLE)("%s", (_file, { name, software, profile, cv }) => {
  it("holds a name, whether they work in software, a profile and a CV", () => {
    expect(name).toBe(profile.candidate.full_name);
    expect(typeof software).toBe("boolean");
    // Nobody real: the address cannot receive mail.
    expect(profile.candidate.email).toMatch(/@example\.com$/);
  });

  it("is ready to be scored and to be matched", () => {
    expect(validateCandidateReadiness(profile, cv)).toEqual({ ok: true, missing: [] });
    expect(validateMatchingReadiness(profile)).toEqual({ ok: true, missing: [] });
  });

  it("has worked 2 to 12 years", () => {
    const years = yearsWorked(cv.experience, NOW);
    expect(years).toBeGreaterThanOrEqual(2);
    expect(years).toBeLessThanOrEqual(12);
  });

  it("lives in an Indian city, and is open to remote work", () => {
    expect(profile.location.country).toBe("India");
    expect(profile.location.city).not.toBe("");
    expect(profile.location.work_countries).toEqual(["IN"]);
    expect(profile.matching?.work_setups).toContain("remote");
    // Home first; any other country is there only so the list passes a hundred jobs.
    expect(profile.matching?.preferred_locations.slice(0, 2)).toEqual([
      profile.location.city.toLowerCase(),
      "india",
    ]);
  });

  it("needs a sponsor in every other country they are open to", () => {
    const abroad = (profile.matching?.preferred_locations ?? []).slice(2);
    expect(profile.location.sponsor_countries).toHaveLength(abroad.length);
  });

  it("has the job preferences the app's form would have saved", () => {
    const { matching, target_roles: wanted } = profile;
    expect(matching).toEqual(
      buildMatchingPrefs({
        titles: wanted.primary,
        avoid: wanted.avoid,
        locations: matching?.preferred_locations ?? [],
        setups: matching?.work_setups ?? [],
      }),
    );
  });

  it("is someone the chooser can place: a level, and fields that agree with the file", () => {
    const candidate = candidateFrom(cv, NOW, wantedTitles(profile));
    expect(candidate.level).not.toBeNull();
    expect(candidate.fields.size).toBeGreaterThan(0);
    expect(candidate.skills.size).toBeGreaterThanOrEqual(5);
    const inTech = TECH.some((field) => candidate.fields.has(field));
    expect(inTech).toBe(software);
  });
});
