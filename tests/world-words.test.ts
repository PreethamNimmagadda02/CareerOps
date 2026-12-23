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
  ])("stores every word folded, once: %s", (_name, words) => {
    expect(words.length).toBeGreaterThan(0);
    for (const word of words) {
      expect(word).not.toBe("");
      expect(word).toBe(foldText(word));
    }
    expect(new Set(words).size).toBe(words.length);
  });
});
