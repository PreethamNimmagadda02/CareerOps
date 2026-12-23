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
 * Accent marks only: the combining-diacritic blocks, plus zero-width and soft-hyphen characters.
 * Other marks (Indic and Thai vowel signs, tone marks, kana voicing marks) are part of the letter.
 */
const ACCENT_MARKS_AND_INVISIBLES =
  /[\u0300-\u036F]|[\u1AB0-\u1AFF]|[\u1DC0-\u1DFF]|[\u20D0-\u20FF]|[\uFE20-\uFE2F]|[\u200B-\u200D\uFEFF\u00AD]/g;
const DASHES = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;
const SINGLE_QUOTES = /[‘’‚‛′`´]/g;
const DOUBLE_QUOTES = /[“”„‟″«»]/g;

/** Scripts that put no spaces between words, so a word needs no boundary there. */
const UNSPACED_SCRIPT = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]/u;

/**
 * Fold text for matching: NFKD, extra letters and accent marks removed, lower case,
 * dashes and quotes made plain, spaces collapsed, then NFC so Hangul and kana recompose.
 * Folding twice changes nothing.
 */
export function foldText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(UNMAPPED_LETTERS, (letter) => LETTER_MAP[letter] ?? letter)
    .replace(ACCENT_MARKS_AND_INVISIBLES, "")
    .toLowerCase()
    .replace(DASHES, "-")
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");
}

/** foldText, then every run of characters that aren't letters or digits → one space, trimmed. The key every table and lookup uses. */
export function nameKey(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Matches folded text. No g/y flag, so test() holds no state. Never matches when no word is left. */
export function unicodeWordPattern(words: readonly string[]): RegExp {
  const folded = [...new Set(words.map(foldText).filter((word) => word !== ""))].sort(
    (a, b) => b.length - a.length,
  );
  if (folded.length === 0) return /(?!)/u;

  const alternatives = folded.map((word) => {
    const characters = Array.from(word);
    const first = characters[0] ?? "";
    const last = characters[characters.length - 1] ?? "";
    const before = UNSPACED_SCRIPT.test(first) ? "" : "(?<![\\p{L}\\p{M}\\p{N}])";
    const after = UNSPACED_SCRIPT.test(last) ? "" : "(?![\\p{L}\\p{M}\\p{N}])";
    return `${before}${escapeRegExp(word)}${after}`;
  });
  return new RegExp(alternatives.join("|"), "u");
}
