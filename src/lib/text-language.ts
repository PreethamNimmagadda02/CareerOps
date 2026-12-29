/**
 * Whether a short text is English or another language, told by the words and accents in it.
 *
 * On its own, away from `quote-evidence.ts`: the dashboard's page code takes this in through
 * `tailor.ts`, and must not take in the country tables with it.
 */
import { foldText } from "./geo/fold.js";
import { ENGLISH_SENTENCE_WORDS, OTHER_LANGUAGE_WORDS } from "./world-words.js";

/** Quote-insensitive folding: Unicode form, quote and dash variants, invisible marks, case. */
export function fold(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .replace(/[\u200B-\u200D\uFEFF\u00AD*]/g, "")
    .toLowerCase();
}

const LETTER = /\p{L}/gu;
const LATIN_LETTER = /\p{scx=Latin}/gu;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
/**
 * An accent inside a word that isn't a name. Names keep theirs in English ("San José", "Nestlé"),
 * and so do a few words.
 */
const ACCENTED_WORD =
  /(?<![\p{L}\p{N}])(?!(?:résumés?|cafés?|naïve)(?![\p{L}\p{N}]))[a-z]*(?=[^a-z])\p{Ll}/u;

/** Most of the letters aren't Latin, or there is a word of another language and none of English. */
export function usesOtherLanguageWords(quote: string): boolean {
  const letters = quote.match(LETTER) ?? [];
  const latin = quote.match(LATIN_LETTER) ?? [];
  if (letters.length - latin.length > latin.length) return true;
  const words = foldText(quote).match(WORD) ?? [];
  return !hasEnglishWords(quote) && words.some((word) => OTHER_LANGUAGE_WORDS.includes(word));
}

/**
 * True when the quote holds a word only English sentences use ("must", "with", "only"). Accents are
 * kept, so French "expérience" isn't English "experience".
 */
export function hasEnglishWords(quote: string): boolean {
  const words = fold(quote).match(WORD) ?? [];
  return words.some((word) => ENGLISH_SENTENCE_WORDS.includes(word));
}

/**
 * True when the quote shows it isn't English: it uses another language's words, or accents on
 * words that aren't names, and none of English's.
 */
export function isInAnotherLanguage(quote: string): boolean {
  if (usesOtherLanguageWords(quote)) return true;
  return ACCENTED_WORD.test(quote.normalize("NFC")) && !hasEnglishWords(quote);
}
