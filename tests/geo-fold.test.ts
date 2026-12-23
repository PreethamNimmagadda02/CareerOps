import { describe, expect, it } from "vitest";

import { foldText, nameKey, unicodeWordPattern } from "../src/lib/geo/fold.js";
import { PLACE_FILLER_WORDS, REMOTE_WORDS, WORLDWIDE_WORDS } from "../src/lib/world-words.js";

const FOLD_CASES: ReadonlyArray<readonly [string, string]> = [
  ["München", "munchen"],
  ["MALMÖ", "malmo"],
  ["Łódź", "lodz"],
  ["Straße", "strasse"],
  ["København", "kobenhavn"],
  ["Đà Nẵng", "da nang"],
  ["İstanbul", "istanbul"],
  ["Ærøskøbing", "aeroskobing"],
  ["São  Paulo\u00a0", "sao paulo"],
  ["Full–Stack — Remote", "full-stack - remote"],
  ["Don’t “quote”", `don't "quote"`],
  ["ＴＯＫＹＯ", "tokyo"],
  ["ﬁnance", "finance"],
  ["soft\u00adware", "software"],
  ["東京都", "東京都"],
  ["서울", "서울"],
];

describe("foldText", () => {
  it.each(FOLD_CASES)("folds %j to %j", (input, folded) => {
    expect(foldText(input)).toBe(folded);
  });

  it.each([
    ["ß", "ss"],
    ["ẞ", "ss"],
    ["æ", "ae"],
    ["Æ", "ae"],
    ["œ", "oe"],
    ["Œ", "oe"],
    ["ø", "o"],
    ["Ø", "o"],
    ["ł", "l"],
    ["Ł", "l"],
    ["đ", "d"],
    ["Đ", "d"],
    ["ð", "d"],
    ["Ð", "d"],
    ["þ", "th"],
    ["Þ", "th"],
    ["ħ", "h"],
    ["Ħ", "h"],
    ["ı", "i"],
  ])("maps the letter NFKD leaves alone: %j to %j", (letter, plain) => {
    expect(foldText(letter)).toBe(plain);
  });

  it("folding twice changes nothing", () => {
    for (const [input] of FOLD_CASES) {
      expect(foldText(foldText(input))).toBe(foldText(input));
    }
  });
});

describe("nameKey", () => {
  it("builds name keys", () => {
    expect(nameKey("U.S.A.")).toBe("u s a");
    expect(nameKey("Côte d’Ivoire")).toBe("cote d ivoire");
    expect(nameKey("  St. Kitts & Nevis ")).toBe("st kitts nevis");
    expect(nameKey("東京都")).toBe("東京都");
    expect(nameKey("—")).toBe("");
  });
});

describe("unicodeWordPattern", () => {
  it("matches accented and plain spellings alike", () => {
    const p = unicodeWordPattern(["Malmö", "São Paulo"]);
    expect(p.test(foldText("Malmo, Sweden"))).toBe(true);
    expect(p.test(foldText("SAO PAULO"))).toBe(true);
    expect(p.test(foldText("Malmoe"))).toBe(false);
  });

  it.each([
    [["engine"], "Software Engineer", false],
    [["ai"], "AI/ML Engineer", true],
    [["ai"], "Kaiserslautern", false],
    [["c++"], "Senior C++ Developer", true],
    [["malm"], "Malmö", false],
    // Hangul is spaced, so a word has to end where the text does.
    [["서울"], "서울특별시", false],
  ])("needs a whole word in spaced scripts: %j in %j", (words, text, expected) => {
    expect(unicodeWordPattern(words).test(foldText(text))).toBe(expected);
  });

  it.each([
    [["東京"], "東京都港区"],
    [["リモート"], "フルリモート可"],
    [["กรุงเทพ"], "ทำงานที่กรุงเทพมหานคร"],
  ])("needs no boundary in Han, Kana and Thai: %j in %j", (words, text) => {
    expect(unicodeWordPattern(words).test(foldText(text))).toBe(true);
  });

  it("tries the longest alternative first", () => {
    expect(unicodeWordPattern(["new", "new york"]).exec(foldText("New York, NY"))?.[0]).toBe(
      "new york",
    );
  });

  it("escapes special characters and never matches an empty list", () => {
    expect(unicodeWordPattern([]).test("anything")).toBe(false);
    expect(unicodeWordPattern(["", "  "]).test("")).toBe(false);
    expect(unicodeWordPattern(["node.js"]).test("nodexjs")).toBe(false);
    expect(unicodeWordPattern(["(remote)"]).test("(remote) job")).toBe(true);
  });

  it("holds no state between calls", () => {
    const p = unicodeWordPattern(["remote"]);
    expect(p.test("remote")).toBe(true);
    expect(p.test("remote")).toBe(true);
    expect(p.flags).not.toContain("g");
    expect(p.flags).not.toContain("y");
  });
});

describe("world word lists", () => {
  it.each([
    ["REMOTE_WORDS", REMOTE_WORDS],
    ["WORLDWIDE_WORDS", WORLDWIDE_WORDS],
    ["PLACE_FILLER_WORDS", PLACE_FILLER_WORDS],
  ])("stores every word folded, once: %s", (_name, words) => {
    for (const word of words) {
      expect(word).not.toBe("");
      expect(word).toBe(foldText(word));
    }
    expect(new Set(words).size).toBe(words.length);
  });

  it("knows the spec's remote words", () => {
    for (const word of [
      "remote",
      "remoto",
      "remota",
      "a distance",
      "teletravail",
      "teletrabajo",
      "teletrabalho",
      "telelavoro",
      "home office",
      "homeoffice",
      "mobiles arbeiten",
      "telewerk",
      "zdalnie",
      "zdalna",
      "distans",
      "etatyo",
      "uzaktan",
      "удаленно",
      "リモート",
      "远程",
      "원격",
      "wfh",
      "work from home",
      "distributed",
      "anywhere",
    ]) {
      expect(REMOTE_WORDS).toContain(word);
    }
  });

  it("reads remote in many languages", () => {
    const re = unicodeWordPattern(REMOTE_WORDS);
    for (const text of [
      "Remoto - México",
      "Télétravail (France)",
      "Homeoffice, Deutschland",
      "Mobiles Arbeiten",
      "Praca zdalna, Polska",
      "Uzaktan",
      "Удалённо",
      "リモート（東京）",
      "远程",
      "원격 근무",
      "100% Remote",
      "Remote-first",
      "WFH",
    ]) {
      expect(re.test(foldText(text)), text).toBe(true);
    }
    for (const text of ["Remotely Inc HQ", "Berlin", "Distributors Ltd, Leeds"]) {
      expect(re.test(foldText(text)), text).toBe(false);
    }
  });

  it("reads worldwide words", () => {
    const re = unicodeWordPattern(WORLDWIDE_WORDS);
    for (const text of ["Remote, Worldwide", "Weltweit", "Global", "International"]) {
      expect(re.test(foldText(text)), text).toBe(true);
    }
  });
});
