import { describe, expect, it } from "vitest";

import { foldText } from "../src/lib/geo/fold.js";
import {
  CTA_LABELS,
  JOB_GENDER_MARKERS,
  JOB_PATH_WORDS,
  JOB_TITLE_ENDINGS,
  JOB_TITLE_WORDS,
  NOT_A_JOB_PATH_WORDS,
  NOT_A_JOB_WORDS,
  OPEN_ENDED_JD_PHRASES,
  OPEN_ENDED_TITLE_PHRASES,
  SIGN_IN_WALL_WORDS,
  JOB_TEXT_WORDS,
  NON_LATIN_LEGAL_FORMS,
  type JobTextSignal,
} from "../src/lib/world-words.js";

describe("job page word lists", () => {
  it.each([
    ["JOB_TITLE_WORDS", JOB_TITLE_WORDS],
    ["JOB_TITLE_ENDINGS", JOB_TITLE_ENDINGS],
    ["JOB_GENDER_MARKERS", JOB_GENDER_MARKERS],
    ["JOB_PATH_WORDS", JOB_PATH_WORDS],
    ["NOT_A_JOB_WORDS", NOT_A_JOB_WORDS],
    ["NOT_A_JOB_PATH_WORDS", NOT_A_JOB_PATH_WORDS],
    ["CTA_LABELS", CTA_LABELS],
    ["SIGN_IN_WALL_WORDS", SIGN_IN_WALL_WORDS],
    ...Object.entries(JOB_TEXT_WORDS).map(
      ([signal, words]) => [`JOB_TEXT_WORDS.${signal}`, words] as const,
    ),
    ["OPEN_ENDED_TITLE_PHRASES", OPEN_ENDED_TITLE_PHRASES],
    ["OPEN_ENDED_JD_PHRASES", OPEN_ENDED_JD_PHRASES],
  ])("stores every word folded, once: %s", (_name, words) => {
    expect(words.length).toBeGreaterThan(0);
    for (const word of words) {
      expect(word).not.toBe("");
      expect(word).toBe(foldText(word));
    }
    expect(new Set(words).size).toBe(words.length);
  });

  it("open-ended phrases are plain ASCII", () => {
    for (const phrase of OPEN_ENDED_TITLE_PHRASES) expect(phrase).toMatch(/^[a-z0-9 ]+$/);
    // The description phrases are tied to the posting with a few groups, so they may also hold ( ) | and ?.
    for (const phrase of OPEN_ENDED_JD_PHRASES) expect(phrase).toMatch(/^[a-z0-9 ()|?]+$/);
  });
});

describe("job text signals", () => {
  it("has a word list for each of the nine signals", () => {
    const signals: JobTextSignal[] = [
      "responsibilities",
      "requirements",
      "qualifications",
      "experience",
      "skills",
      "whatYouWillDo",
      "aboutTheRole",
      "youWill",
      "benefits",
    ];
    expect(Object.keys(JOB_TEXT_WORDS).sort()).toEqual([...signals].sort());
  });
});

describe("non-Latin legal forms", () => {
  it("stores every form folded, once, with no Latin letters", () => {
    expect(NON_LATIN_LEGAL_FORMS.length).toBeGreaterThan(0);
    for (const form of NON_LATIN_LEGAL_FORMS) {
      expect(form).toBe(foldText(form));
      expect(form).not.toMatch(/[a-z0-9\s]/);
    }
    expect(new Set(NON_LATIN_LEGAL_FORMS).size).toBe(NON_LATIN_LEGAL_FORMS.length);
  });
});
