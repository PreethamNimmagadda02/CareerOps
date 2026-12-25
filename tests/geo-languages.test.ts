import { afterEach, describe, expect, it, vi } from "vitest";

import { foldText, nameKey } from "../src/lib/geo/fold.js";
import {
  LANGUAGE_ALIASES,
  LANGUAGE_LEVEL_WORDS,
  languageCode,
  languageItems,
  languageKey,
  languageName,
  languageOptions,
  orList,
} from "../src/lib/geo/languages.js";
import { growth, LINEAR } from "./helpers/growth.js";

describe("languageCode", () => {
  it.each([
    ["German", "de"],
    ["Deutsch", "de"],
    ["deutsch", "de"],
    ["Allemand", "de"],
    ["Spanish", "es"],
    ["Español", "es"],
    ["Français", "fr"],
    ["中文", "zh"],
    ["日本語", "ja"],
    ["हिन्दी", "hi"],
    ["Hindi", "hi"],
    ["Русский", "ru"],
    ["العربية", "ar"],
    ["తెలుగు", "te"],
    ["தமிழ்", "ta"],
    ["Persian", "fa"],
    ["Norwegian", "no"],
    ["Bangla", "bn"],
    ["de", "de"],
    ["EN", "en"],
  ])("reads a language name in English, in its own language, or as a code: %j", (text, code) => {
    expect(languageCode(text)).toBe(code);
  });

  it.each([
    ["Business English", "en"],
    ["Fluent English", "en"],
    ["English (C1)", "en"],
    ["Native Telugu", "te"],
    ["Brazilian Portuguese", "pt"],
    ["Swiss German", "de"],
    ["Chinese (Mandarin)", "zh"],
  ])("reads a name with a level or a variety around it: %j", (text, code) => {
    expect(languageCode(text)).toBe(code);
  });

  it.each([
    ["Mandarin", "zh"],
    ["Cantonese", "zh"],
    ["Farsi", "fa"],
    ["Tagalog", "tl"],
    ["Filipino", "tl"],
    ["Bengali", "bn"],
    ["Castilian", "es"],
    ["Flemish", "nl"],
    ["Bahasa Indonesia", "id"],
    ["Bahasa Malaysia", "ms"],
    ["Kiswahili", "sw"],
    ["Twi", "ak"],
    ["普通话", "zh"],
    ["国语", "zh"],
    ["國語", "zh"],
    ["华语", "zh"],
    ["粤语", "zh"],
    ["廣東話", "zh"],
    ["ภาษาไทย", "th"],
    ["Valenciano", "ca"],
    ["Frisian", "fy"],
    ["Greenlandic", "kl"],
    ["Dari", "fa"],
  ])("reads other names people use: %j", (text, code) => {
    expect(languageCode(text)).toBe(code);
  });

  it.each([
    ["Spanish (Latin America)", "es"],
    ["Spanish – Latin America", "es"],
    ["Serbian (Latin)", "sr"],
    ["English (Ireland)", "en"],
    ["English (Malta)", "en"],
    ["Swedish (Finland)", "sv"],
    ["Russian (Ukraine)", "ru"],
    ["French (Luxembourg)", "fr"],
    ["Croatian (Bosnia & Herzegovina)", "hr"],
    ["Spanish - Latin America", "es"],
    ["Spanish — Latin America", "es"],
    ["Brazilian Portuguese (Brazil)", "pt"],
    ["Swiss German (Switzerland)", "de"],
    ["Spanish (Latin America) - fluent", "es"],
    ["中文（普通话）", "zh"],
    ["Fluent (English)", "en"],
    ["(Spanish)", "es"],
  ])("reads the language, not a region after it: %j", (text, code) => {
    expect(languageCode(text)).toBe(code);
  });

  it.each(["( )", " - ", "Fluent (Native)"])(
    "reads nothing from only a bracket or a dash: %j",
    (text) => {
      expect(languageCode(text)).toBeNull();
    },
  );

  it("reads a Serbo-Croatian name as its last word: Croatian", () => {
    // Suffix runs come first, so "serbo croatian" finds "croatian" before it looks at "serbo".
    expect(languageCode("Serbo-Croatian")).toBe("hr");
  });

  it.each(["", " ", "Klingon", "Python", "C++", "Fluent", "N/A"])(
    "reads nothing it doesn't know: %j",
    (text) => {
      expect(languageCode(text)).toBeNull();
    },
  );

  it("reads a code in any case, and a code for a language only the aliases name", () => {
    expect(languageCode(" De ")).toBe("de");
    expect(languageCode("TL")).toBe("tl");
  });

  it("looks for a name's last words first, then its first", () => {
    expect(languageCode("Modern Standard Arabic")).toBe("ar");
    expect(languageCode("Spanish speaking")).toBe("es");
    expect(languageCode("Native or bilingual German")).toBe("de");
  });
});

describe("languageName", () => {
  it("names a code in English", () => {
    expect(languageName("de")).toBe("German");
    expect(languageName("zh")).toBe("Chinese");
    expect(languageName("xx")).toBe("xx");
  });

  it("names a code in any case, and every code the aliases give", () => {
    expect(languageName("DE")).toBe("German");
    expect(languageName("tl")).toBe("Filipino");
    for (const code of Object.values(LANGUAGE_ALIASES)) {
      expect(languageName(code), code).not.toBe(code);
    }
  });
});

describe("languageOptions", () => {
  it("lists every language once, A–Z by English name", () => {
    const options = languageOptions();
    expect(options.length).toBeGreaterThanOrEqual(150);
    const codes = options.map((option) => option.code);
    expect(new Set(codes).size).toBe(codes.length);
    const names = options.map((option) => option.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(options).toContainEqual({ code: "ta", name: "Tamil" });
    expect(languageOptions()).not.toBe(options);
  });

  it("names every option the way languageName does, and reads the code and the name back", () => {
    for (const { code, name } of languageOptions()) {
      expect(languageName(code)).toBe(name);
      expect(languageCode(code)).toBe(code);
      expect(languageCode(name), name).toBe(code);
    }
  });

  it("hands out copies, so changing one result changes nothing else", () => {
    const first = languageOptions();
    first[0]!.name = "Changed";
    first.pop();
    expect(languageOptions()[0]!.name).not.toBe("Changed");
    expect(languageOptions().length).toBe(first.length + 1);
  });
});

describe("the word lists", () => {
  it("keeps the aliases under their nameKey, pointing at a two-letter code", () => {
    for (const [alias, code] of Object.entries(LANGUAGE_ALIASES)) {
      expect(alias, alias).toBe(nameKey(alias));
      expect(code, alias).toMatch(/^[a-z]{2}$/);
    }
  });

  it("keeps the level words folded, one word each", () => {
    expect(LANGUAGE_LEVEL_WORDS.length).toBeGreaterThan(0);
    for (const word of LANGUAGE_LEVEL_WORDS) {
      expect(word, word).toBe(foldText(word));
      expect(word, word).toBe(nameKey(word));
      expect(word, word).not.toContain(" ");
    }
    expect(LANGUAGE_LEVEL_WORDS).toEqual(
      expect.arrayContaining(["native", "fluent", "business", "c1"]),
    );
  });

  it("never lets a level word be part of a language name, so dropping it can't lose one", () => {
    const nameWords = new Set(
      languageOptions().flatMap((option) => nameKey(option.name).split(" ")),
    );
    for (const word of LANGUAGE_LEVEL_WORDS) {
      expect(nameWords.has(word), word).toBe(false);
      expect(
        Object.keys(LANGUAGE_ALIASES).flatMap((alias) => alias.split(" ")),
        word,
      ).not.toContain(word);
    }
  });
});

describe("loading the module", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds nothing at import", async () => {
    vi.resetModules();
    const names = vi.spyOn(Intl, "DisplayNames");
    await import("../src/lib/geo/languages.js");
    expect(names).toHaveBeenCalledTimes(0);
  });
});

describe("languageKey (final review Minor 1)", () => {
  it("gives two names of one language the same key: its code", () => {
    expect(languageKey("German")).toBe("de");
    expect(languageKey("Deutsch")).toBe("de");
    expect(languageKey("  german (C1) ")).toBe("de");
  });

  it("keys a name no language has by its folded name", () => {
    expect(languageKey("Klingon")).toBe("name:klingon");
    expect(languageKey(" KLINGON! ")).toBe("name:klingon");
    expect(languageKey("Klingon")).not.toBe(languageKey("Elvish"));
  });
});

describe("languageItems (moved from the judge; final review '&' and '+')", () => {
  it.each<[string, string[]]>([
    ["English, Spanish", ["English", "Spanish"]],
    ["English; Spanish / French", ["English", "Spanish", "French"]],
    ["English and German or French", ["English", "German", "French"]],
    ["English & Spanish", ["English", "Spanish"]],
    ["English + Spanish", ["English", "Spanish"]],
    ["English+Spanish", ["English", "Spanish"]],
    ["German (B2 or above), English", ["German (B2 or above)", "English"]],
    ["German (B2+ & fluent)", ["German (B2+ & fluent)"]],
    ["Japanese [JLPT N2 & above] + English", ["Japanese [JLPT N2 & above]", "English"]],
    ["German B2+", ["German B2+"]],
    ["German B2+, English", ["German B2+", "English"]],
    ["none", []],
    ["N/A", []],
    ["", []],
  ])("splits %j outside brackets", (value, items) => {
    expect(languageItems(value)).toEqual(items);
  });
});

describe("a CV entry that is no language name at all", () => {
  // A CV's languages reach `languageCode` when the profile lists none, however long they are.
  it.each([
    ["words", "x y "],
    ["words in another script", "बेंगलुरु "],
    ["brackets that never close", "(x "],
    ["brackets that close once", "(x ", ")"],
    ["spaces", " ", "x"],
    ["dashes", "x - "],
  ])("is read in linear time: %s", (_what, unit, end = "") => {
    languageCode("English");
    const read = (size: number) => languageCode(`x${unit.repeat(size)}${end}`);
    expect(growth(read, 400)).toBeLessThan(LINEAR);
  });
});

describe("orList", () => {
  it.each<[string[], string]>([
    [[], ""],
    [["US"], "US"],
    [["US", "Canada"], "US or Canada"],
    [["US", "Canada", "Mexico"], "US, Canada or Mexico"],
  ])("joins %j", (items, text) => {
    expect(orList(items)).toBe(text);
  });
});
