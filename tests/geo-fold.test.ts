import { describe, expect, it } from "vitest";

import { foldText, foldTextKeepingCase, nameKey, unicodeWordPattern } from "../src/lib/geo/fold.js";
import {
  JOB_TITLE_WORDS,
  PLACE_FILLER_WORDS,
  REMOTE_WORDS,
  SIGN_IN_WALL_WORDS,
  WORLDWIDE_WORDS,
} from "../src/lib/world-words.js";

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
  ["Zürich", "zurich"],
  ["Ελλάδα", "ελλαδα"],
  // Vowel signs, tone marks and voicing marks are part of the letter, not accents.
  ["हिन्दी", "हिन्दी"],
  ["กรุงเทพ", "กรุงเทพ"],
  ["\u30AC", "\u30AC"],
  // Vowel marks are optional and usually left out of place names, so pointed and plain text match.
  ["مُحَمَّد", "محمد"],
  ["יְרוּשָׁלַיִם", "ירושלים"],
];

describe("foldText", () => {
  it.each(FOLD_CASES)("folds %j to %j", (input, folded) => {
    expect(foldText(input)).toBe(folded);
  });

  it("keeps the voicing mark on kana, however it was typed", () => {
    // カ + combining voicing mark must recompose to ガ, not fold to a bare カ.
    expect(foldText("\u30AB\u3099")).toBe("ガ".normalize("NFC"));
    expect(foldText("ガ")).toBe("ガ".normalize("NFC"));
    expect(foldText("ガ")).not.toBe(foldText("カ"));
  });

  it("removes the Arabic superscript alef along with the other Arabic vowel marks", () => {
    expect(foldText("\u0627\u0644\u0631\u062D\u0645\u0670\u0646")).toBe(
      "\u0627\u0644\u0631\u062D\u0645\u0646",
    );
  });

  it("keeps the Hebrew maqaf, which is punctuation and not a mark", () => {
    // בית־שמש (Beit Shemesh): stripping the maqaf would glue the two words together.
    const beitShemesh = "\u05D1\u05D9\u05EA\u05BE\u05E9\u05DE\u05E9";
    expect(foldText(beitShemesh)).toBe(beitShemesh);
    expect(nameKey(beitShemesh)).toBe("\u05D1\u05D9\u05EA \u05E9\u05DE\u05E9");
  });

  it("keeps Hindi words that differ only by a vowel sign apart", () => {
    // दिल (heart) and दल (party) differ only by the vowel sign ि.
    expect(foldText("दिल")).not.toBe(foldText("दल"));
    expect(nameKey("दिल")).not.toBe(nameKey("दल"));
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

describe("foldTextKeepingCase", () => {
  it("folds like foldText but leaves capitals, character for character", () => {
    expect(foldTextKeepingCase("  NO\u00a0 Remote – Zürich ")).toBe("NO Remote - Zurich");
    expect(foldTextKeepingCase("No remote")).toBe("No remote");
    for (const [input] of FOLD_CASES) {
      const kept = foldTextKeepingCase(input);
      expect(kept.toLowerCase(), input).toBe(foldText(input));
      expect(kept.length, input).toBe(foldText(input).length);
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

  it("keeps the marks inside a word", () => {
    expect(nameKey("हिन्दी भाषा")).toBe("हिन्दी भाषा");
    expect(nameKey("กรุงเทพ, ประเทศไทย")).toBe("กรุงเทพ ประเทศไทย");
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

  // Ruling final I4: a change to Han, kana, Thai or Hangul ends a word written in another script.
  it.each([
    [["java"], "Javaエンジニア", true],
    [["python"], "Pythonエンジニア（リモート可）", true],
    [["ai"], "AIエンジニア", true],
    [["ai"], "AI工程师", true],
    [["react"], "React開発者", true],
    [["ios"], "iOSエンジニア", true],
    [["java"], "Java개발자", true],
    [["java"], "วิศวกรJava", true],
    [["remote"], "東京remote勤務", true],
    [["remote"], "Remote勤務可", true],
    [["java"], "Javascript Developer", false],
    [["ai"], "Kaiエンジニア", false],
    // Hangul is spaced, so a Hangul word still needs its own end: a Latin neighbour fences it.
    [["개발자"], "Java개발자", false],
    [["서울"], "서울Office", false],
  ])("ends a word where another script starts: %j in %j", (words, text, expected) => {
    expect(unicodeWordPattern(words).test(foldText(text))).toBe(expected);
  });

  it("treats a vowel sign as part of the word it follows", () => {
    // "ह" alone must not match inside "हिन्दी", where a vowel sign follows it.
    expect(unicodeWordPattern(["ह"]).test(foldText("हिन्दी"))).toBe(false);
    expect(unicodeWordPattern(["हिन्दी"]).test(foldText("हिन्दी भाषा"))).toBe(true);
    expect(unicodeWordPattern(["दल"]).test(foldText("दिल"))).toBe(false);
    // Letters inside हिन्दी are fenced by marks on both sides, so neither guard alone is tested.
    expect(unicodeWordPattern(["न"]).test(foldText("हिन्दी"))).toBe(false);
    expect(unicodeWordPattern(["द"]).test(foldText("हिन्दी"))).toBe(false);
    // "दी" ends the text, so only the guard before it (a mark before the word) rejects it.
    expect(unicodeWordPattern(["दी"]).test(foldText("हिन्दी"))).toBe(false);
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
    for (const text of ["Remote, Worldwide", "Weltweit", "Global", "International", "Everywhere"]) {
      expect(re.test(foldText(text)), text).toBe(true);
    }
  });
});

describe("trade-mark signs", () => {
  it.each([
    ["Senior Engineer™", "senior engineer"],
    ["Engineer℠ II", "engineer ii"],
    ["Acme® Cloud©", "acme cloud"],
    ["Engineer™Lead", "engineer lead"],
  ])("separates %j like a space: %j", (input, folded) => {
    expect(foldText(input)).toBe(folded);
  });

  it("keeps foldTextKeepingCase lined up with foldText", () => {
    for (const input of ["Senior Engineer™", "ACME® Cloud©", "Engineer℠"]) {
      expect(foldTextKeepingCase(input).toLowerCase()).toBe(foldText(input));
      expect(foldTextKeepingCase(input).length).toBe(foldText(input).length);
    }
  });

  it("leaves text without them as it was", () => {
    // "tm" written out is still "tm"; only the sign itself is a separator.
    expect(foldText("Tm Engineer")).toBe("tm engineer");
    expect(foldText("ＴＭ")).toBe("tm");
  });
});

describe("unicodeWordPattern with punctuation at an edge", () => {
  it.each([
    [[".net"], "ASP.NET Developer", true],
    [[".net"], ".NET Developer", true],
    [[".net"], "C#/.NET Developer", true],
    [[".net"], "Senior Net Developer", false],
    [["c++"], "C++ Engineer", true],
    [["c#"], "C# Developer", true],
    [["c#"], "Abc# Developer", false],
    [["c++"], "ObjC++ Developer", false],
    [["node.js"], "Node.js Engineer", true],
    [["ai"], "Kai Engineer", false],
  ])("fences only a letter or digit edge: %j in %j", (words, text, expected) => {
    expect(unicodeWordPattern(words).test(foldText(text))).toBe(expected);
  });
});

describe("unicodeWordPattern compile time on a long word list", () => {
  // A fence on every word made V8 take about 15 s to compile the job-title pattern for a
  // two-byte subject (any folded text that kept an accent). V8 interprets a regex on its first
  // run and compiles it natively on its second, per string width, so the stall is on the second
  // test() and the first one alone looks fine. Timing a build and two test() calls on a fresh
  // two-byte string catches it; the test is synchronous, so only a number can.
  // The Han words at the end keep the string two-byte whatever foldText does to the accents before them.
  const TWO_BYTE_TEXT = foldText(
    "Ohjelmistokehittäjä Helsingissä – Senior Développeur Backend (H/F) à Zürich, München et São Paulo 東京",
  );
  const LIMIT_MS = 1000;

  function buildAndTestTwice(words: readonly string[]): number {
    const start = performance.now();
    const pattern = unicodeWordPattern(words);
    pattern.test(TWO_BYTE_TEXT);
    pattern.test(TWO_BYTE_TEXT);
    return performance.now() - start;
  }

  it("builds the job-title pattern (browser-links titleWord) in under a second", () => {
    expect(buildAndTestTwice(JOB_TITLE_WORDS)).toBeLessThan(LIMIT_MS);
  });

  it("builds the sign-in wall pattern (jd wall), the next longest word list, in under a second", () => {
    expect(buildAndTestTwice(SIGN_IN_WALL_WORDS)).toBeLessThan(LIMIT_MS);
  });

  it("builds a user keyword list at its 200-entry cap (matching.ts) in under a second", () => {
    const keywords = Array.from(
      { length: 200 },
      (_, index) => `keyword${index} développeur ${index}`,
    );
    expect(buildAndTestTwice(keywords)).toBeLessThan(LIMIT_MS);
  });
});

// Plain ASCII takes a shorter way through the folding. An accented letter at the end sends the same
// text the long way, so the two must agree.
describe("folding plain ASCII", () => {
  const ASCII = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code));

  it("gives what the long way gives, for every character", () => {
    for (const char of ASCII) {
      for (const text of [char, `a${char}B`, `${char}${char} x`, ` A${char} `]) {
        expect(foldText(`${text}|e`), JSON.stringify(text)).toBe(foldText(`${text}|é`));
        expect(foldTextKeepingCase(`${text}|e`)).toBe(foldTextKeepingCase(`${text}|é`));
      }
    }
  });

  it("still trims, collapses spaces, lowers case and makes quotes plain", () => {
    expect(foldText("  O`Reilly \t\r\n  MEDIA ")).toBe("o'reilly media");
    expect(foldTextKeepingCase("  O`Reilly \t MEDIA ")).toBe("O'Reilly MEDIA");
    expect(foldText("")).toBe("");
  });
});
