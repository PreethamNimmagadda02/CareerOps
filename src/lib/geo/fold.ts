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

function fold(text: string, lowerCase: boolean): string {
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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A letter, mark or digit: a word edge made of one needs a boundary. */
const WORD_CHARACTER = /^[\p{L}\p{M}\p{N}]$/u;

/**
 * Matches folded text. No g/y flag, so test() holds no state. Never matches when no word is left.
 * A word is fenced at an end only when that end is a letter, mark or digit and not Han, kana or
 * Thai: so "ai" doesn't match inside "kaiserslautern", while ".net" matches in "asp.net" and
 * "c++" and "c#" match before a space.
 */
export function unicodeWordPattern(words: readonly string[]): RegExp {
  const folded = [...new Set(words.map(foldText).filter((word) => word !== ""))].sort(
    (a, b) => b.length - a.length,
  );
  if (folded.length === 0) return /(?!)/u;

  const alternatives = folded.map((word) => {
    const characters = Array.from(word);
    const first = characters[0] ?? "";
    const last = characters[characters.length - 1] ?? "";
    const before =
      WORD_CHARACTER.test(first) && !UNSPACED_SCRIPT.test(first) ? "(?<![\\p{L}\\p{M}\\p{N}])" : "";
    const after =
      WORD_CHARACTER.test(last) && !UNSPACED_SCRIPT.test(last) ? "(?![\\p{L}\\p{M}\\p{N}])" : "";
    return `${before}${escapeRegExp(word)}${after}`;
  });
  return new RegExp(alternatives.join("|"), "u");
}
