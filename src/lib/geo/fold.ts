/**
 * One way to fold text, used everywhere a place, remote word or country is matched.
 * Pure and synchronous: web client components import this file.
 */

/** Letters NFKD leaves alone, mapped to their plain-letter spelling. */
const LETTER_MAP: Readonly<Record<string, string>> = {
  ß: "ss",
  ẞ: "ss",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  ø: "o",
  Ø: "o",
  ł: "l",
  Ł: "l",
  đ: "d",
  Đ: "d",
  ð: "d",
  Ð: "d",
  þ: "th",
  Þ: "th",
  ħ: "h",
  Ħ: "h",
  ı: "i",
};

const UNMAPPED_LETTERS = /[ßẞæÆœŒøØłŁđĐðÐþÞħĦı]/g;
/**
 * Accent and optional vowel marks: the combining-diacritic blocks, Arabic harakat (U+064B-065F,
 * U+0670), Hebrew niqqud and cantillation marks, plus zero-width and soft-hyphen characters.
 * Other marks (Indic and Thai vowel signs, tone marks, kana voicing marks) are part of the letter.
 * The Hebrew range skips the punctuation inside U+0591-05C7: maqaf (U+05BE, a hyphen), paseq
 * (U+05C0), sof pasuq (U+05C3) and U+05C6.
 * One range per class, joined by `|`: ESLint's no-misleading-character-class rejects a single
 * class that lists combining characters.
 */
const ACCENT_MARKS_AND_INVISIBLES =
  /[\u0300-\u036F]|[\u1AB0-\u1AFF]|[\u1DC0-\u1DFF]|[\u20D0-\u20FF]|[\uFE20-\uFE2F]|[\u064B-\u065F]|[\u0670]|[\u0591-\u05BD]|[\u05BF]|[\u05C1-\u05C2]|[\u05C4-\u05C5]|[\u05C7]|[\u200B-\u200D\uFEFF\u00AD]/g;
const DASHES = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;
// NFKD runs first and already rewrites ´ (U+00B4) to a space and ″ (U+2033) to two ′,
// so neither is listed here.
const SINGLE_QUOTES = /[‘’‚‛′`]/g;
const DOUBLE_QUOTES = /[“”„‟«»]/g;
// Trade-mark and copyright signs: NFKD would spell ™ as "tm" and glue it to the word before it
// ("Engineer™" → "engineertm"). They are marks, not letters, so they separate like a space.
const TRADE_MARKS = /[™℠®©]/g;

/** Scripts that put no spaces between words, so a word needs no boundary there. */
const UNSPACED_SCRIPT = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]/u;

const NOT_ASCII = /[\u0080-\uFFFF]/;

function fold(text: string, lowerCase: boolean): string {
  // Nearly every text is plain ASCII, where most of the steps below have nothing to change.
  if (!NOT_ASCII.test(text)) {
    return (lowerCase ? text.toLowerCase() : text).replaceAll("`", "'").replace(/\s+/g, " ").trim();
  }
  const plain = text
    .replace(TRADE_MARKS, " ")
    .normalize("NFKD")
    .replace(UNMAPPED_LETTERS, (letter) => LETTER_MAP[letter] ?? letter)
    .replace(ACCENT_MARKS_AND_INVISIBLES, "");
  return (lowerCase ? plain.toLowerCase() : plain)
    .replace(DASHES, "-")
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");
}

/**
 * Fold text for matching: NFKD, extra letters and accent or optional vowel marks removed,
 * lower case, dashes and quotes made plain, spaces collapsed, then NFC so Hangul and kana
 * recompose. Folding twice changes nothing.
 */
export function foldText(text: string): string {
  return fold(text, true);
}

/**
 * foldText without the lower-casing, so the capitals the text was written in are still there.
 * Lower-casing doesn't change a folded text's length, so this and foldText line up character
 * by character.
 */
export function foldTextKeepingCase(text: string): string {
  return fold(text, false);
}

/**
 * foldText, then every run of characters that aren't letters, marks or digits → one space,
 * trimmed. Marks are kept because they belong to the letter before them. The key every table
 * and lookup uses.
 */
export function nameKey(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A letter, mark or digit: a word edge made of one needs a boundary. */
const WORD_CHARACTER = /^[\p{L}\p{M}\p{N}]$/u;

const HANGUL = /\p{scx=Hangul}/u;

/** Neighbours that end a word on their own: the unspaced scripts, which need no boundary. */
const UNSPACED_NEIGHBOUR = "[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}]";
/** The same, plus Hangul: Korean is spaced, but a Latin word glued to it ("Java개발자") still ends. */
const OTHER_SCRIPT_NEIGHBOUR =
  "[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Hangul}]";

/**
 * The fence on one side of a word whose edge character is `edge`, or "" when that side needs
 * none. A letter, mark or digit fences the word unless it is Han, kana, Thai or Hangul, which
 * mark a change of script; a Hangul neighbour still fences a word that ends in Hangul, since
 * Korean puts spaces between words ("서울" isn't inside "서울특별시"). Written as a lookahead
 * inside the lookaround rather than a `v`-flag class difference, so it runs wherever lookbehind
 * does; and as one lookaround, not a choice of two, so the engine can still skip ahead to a
 * word's first letter instead of trying every position.
 */
function fence(edge: string, side: "before" | "after"): string {
  if (!WORD_CHARACTER.test(edge) || UNSPACED_SCRIPT.test(edge)) return "";
  const passes = HANGUL.test(edge) ? UNSPACED_NEIGHBOUR : OTHER_SCRIPT_NEIGHBOUR;
  const fencing = `(?!${passes})[\\p{L}\\p{M}\\p{N}]`;
  return side === "before" ? `(?<!${fencing})` : `(?!${fencing})`;
}

/**
 * Matches folded text. No g/y flag, so test() holds no state. Never matches when no word is left.
 * A word is fenced at an end only when that end is a letter, mark or digit and not Han, kana or
 * Thai: so "ai" doesn't match inside "kaiserslautern", while ".net" matches in "asp.net" and
 * "c++" and "c#" match before a space. A neighbour in Han, kana, Thai or (beside a word that
 * isn't Hangul) Hangul doesn't fence it, so "java" matches "javaエンジニア" and "java개발자".
 *
 * Words are tried longest first, so a longer word wins over its own prefix. Each maximal run of
 * consecutive words that share the same two fences is written as one fence pair around a group,
 * `before(?:w1|w2|…)after`, not a copy of both fences on every word: the fences are large
 * Unicode classes, and a long list with one copy per word made V8 take about 15 s to compile
 * for a two-byte string (any text with an accent in it). Grouping only the neighbours keeps the
 * order the alternatives are tried in, so test(), the matched text and its index are the same
 * as with a fence per word.
 */
export function unicodeWordPattern(words: readonly string[]): RegExp {
  const folded = [...new Set(words.map(foldText).filter((word) => word !== ""))].sort(
    (a, b) => b.length - a.length,
  );
  if (folded.length === 0) return /(?!)/u;

  const alternatives: string[] = [];
  let run: string[] = [];
  let runBefore = "";
  let runAfter = "";
  const endRun = (): void => {
    if (run.length === 0) return;
    // A run with no fence at either end, or of one word, needs no group around it.
    alternatives.push(
      run.length === 1 || (runBefore === "" && runAfter === "")
        ? `${runBefore}${run.join("|")}${runAfter}`
        : `${runBefore}(?:${run.join("|")})${runAfter}`,
    );
    run = [];
  };
  for (const word of folded) {
    const characters = Array.from(word);
    const before = fence(characters[0] ?? "", "before");
    const after = fence(characters[characters.length - 1] ?? "", "after");
    if (run.length > 0 && (before !== runBefore || after !== runAfter)) endRun();
    runBefore = before;
    runAfter = after;
    run.push(escapeRegExp(word));
  }
  endRun();
  return new RegExp(alternatives.join("|"), "u");
}
