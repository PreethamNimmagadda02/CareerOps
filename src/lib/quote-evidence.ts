/**
 * What a quote from a job posting proves: whether it is in the posting at all, whether it refuses
 * to sponsor visas, and whether it is in a language other than English. `eligibility.ts` uses it
 * before it believes a fact.
 */
import { countryFromName } from "./geo/countries.js";
import { escapeRegExp, foldText, unicodeWordPattern } from "./geo/fold.js";
import {
  ENGLISH_SENTENCE_WORDS,
  EXCEPTION_WORDS,
  OTHER_LANGUAGE_WORDS,
  SPONSORSHIP_REFUSAL_WORDS,
  type SponsorshipRefusalWords,
} from "./world-words.js";

// --- finding a quote --------------------------------------------------------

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

/** `fold`, then one space around every dash and one space between words. */
function withPlainSpaces(text: string): string {
  return fold(text)
    .replace(/\s*-+\s*/g, " - ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Han, kana, Hangul and Thai: scripts whose words are short or written without spaces. */
const DENSE_SCRIPTS =
  "[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Hangul}\\p{scx=Thai}]";
/** A space beside such a letter, where a posting may break the line and a quote not. */
const DENSE_SPACE = new RegExp(
  ` (?=(?=[\\p{L}\\p{M}])${DENSE_SCRIPTS})|(?<=(?=[\\p{L}\\p{M}])${DENSE_SCRIPTS}) `,
  "gu",
);

/** A posting as quotes are looked for in it: `withPlainSpaces`, without `DENSE_SPACE`s. */
export function normaliseForQuote(text: string): string {
  return withPlainSpaces(text).replace(DENSE_SPACE, "");
}

const BROKEN_WORD =
  /(?<=(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])\s+(?=(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])/gu;

/** The text without the line breaks and spaces between two Han or kana letters, which mean nothing. */
export function joinBrokenWords(text: string): string {
  return text.replace(BROKEN_WORD, "");
}

/** Punctuation around a quote, which a model often adds or drops. */
const EDGE_PUNCTUATION = /^["'.,;:!? 。、「」『』・-]+|["'.,;:!? 。、「」『』・-]+$/gu;

/** Letters of those scripts, without Thai's vowel and tone marks. */
const DENSE_LETTER = new RegExp(`(?=\\p{L})${DENSE_SCRIPTS}`, "gu");
const THAI_LETTER = /(?=\p{L})\p{scx=Thai}/u;

/** The fewest letters, or characters over at least two words, that make a quote worth finding. */
const MIN_QUOTE_LENGTH = 8;
/** Thai spells a word with more letters: ประเทศไทย, "Thailand", has 9. */
const MIN_THAI_LETTERS = 10;
/** "Country", which Thai writes before a country's name. */
const THAI_COUNTRY = /^ประเทศ/u;

/**
 * Whether the text is long enough to prove something: 8 characters over 2 words, or 8 letters of a
 * script that needs no spaces (10 in Thai), where 日本国内在住の方のみ is a whole condition and a
 * country's name alone isn't.
 */
function isLongEnough(text: string): boolean {
  if (text.length < MIN_QUOTE_LENGTH) return false;
  if (text.includes(" ")) return true;
  const letters = (text.match(DENSE_LETTER) ?? []).length;
  if (letters < (THAI_LETTER.test(text) ? MIN_THAI_LETTERS : MIN_QUOTE_LENGTH)) return false;
  return countryFromName(text.replace(THAI_COUNTRY, "")) === null;
}

/** `quoteFound`, against a source already folded with `normaliseForQuote`. */
export function foundIn(quote: string, normalisedSource: string): boolean {
  const q = withPlainSpaces(quote).replace(EDGE_PUNCTUATION, "");
  return isLongEnough(q) && normalisedSource.includes(q.replace(DENSE_SPACE, ""));
}

/**
 * True when `quote` appears in `source`, ignoring case, spacing, smart quotes
 * and dashes. A quote of fewer than 2 words or 8 characters proves nothing and
 * is never found, except in Han, kana, Hangul or Thai, where 8 letters need no space.
 */
export function quoteFound(quote: string, source: string): boolean {
  return foundIn(quote, normaliseForQuote(source));
}

// --- refusing to sponsor, in English ----------------------------------------

/**
 * What a quote must be about to count as evidence for `SPONSORSHIP: NO`. Each
 * term starts a word and isn't glued to a hyphen on its left, so
 * "company-sponsored lunches" and "advisable" aren't about sponsorship.
 */
const SPONSORSHIP_TOPIC =
  /(?:^|[^\w-])(?:sponsor\w*|visas?|h-?1b|citizen\w*|permanent\s+resident\w*|green\s+card|authori[sz]ed\s+to\s+work|work\s+authori[sz]ation|eligible\s+to\s+work|right\s+to\s+work|work\s+permit|immigration)\b/;

/**
 * What a quote must also say to count as evidence for `SPONSORSHIP: NO`: a word
 * that restricts. "We offer visa sponsorship" is on topic and found in the
 * posting, but it says the opposite.
 */
const RESTRICTIVE_CUE =
  /\b(?:not|no|never|unable|unavailable|ineligible|cannot|can't|cant|won't|wont|don't|dont|doesn't|doesnt|isn't|isnt|aren't|arent|will\s+not|without|only|must|requires?|required|requirement)\b/;

/**
 * Equal-opportunity wording. It often mentions citizenship or visas ("does not
 * discriminate on the basis of ... citizenship status", "visa status will not
 * be a factor"), which is about hiring fairly, not about sponsoring visas.
 */
const EQUAL_OPPORTUNITY =
  /discriminat|equal opportunity|without regard|regardless of|\b(?:citizenship|immigration|visa)\s+status\b/;

/** A quote that names sponsorship itself; only this keeps an equal-opportunity sentence as evidence. */
const NAMES_SPONSORSHIP = /(?:^|[^\w-])sponsor\w*\b/;

/**
 * Work-authorization boilerplate: "must be authorized to work in the US",
 * "valid work authorization is required". Postings that do sponsor say it too.
 */
const WORK_AUTHORIZATION_WORDING =
  /authori[sz]ed\s+to\s+work|eligible\s+to\s+work|work\s+authori[sz]ation|right\s+to\s+work|work\s+permit/;

/** What makes that boilerplate a refusal: "without sponsorship", "US citizens", "green card holders". */
const BEYOND_WORK_AUTHORIZATION = /sponsor|without|citizen|permanent\s+resident|green\s+card/;

/** Where one statement ends and another may begin. Kept in the split, so each break is known. */
const CLAUSE_BREAK = /([.,;:!?]|\b(?:but|however|although|though|while|and)\b)/;
/** The breaks that may also stand inside one statement: "we do not, at this time, offer visas". */
const WEAK_BREAKS: readonly string[] = [",", "and"];
/** How a statement of its own begins after a weak break. */
const NEW_STATEMENT = /^\s*(?:we|our|the|full|visas?|work|h-?1b|sponsorship|immigration)\b/;

/** Wording that gives something: "we offer", "we can sponsor", "sponsorship is available". */
const OFFER =
  /\b(?:offers?|offering|offered|provides?|providing|provided|covers?|we\s+(?:(?:do|can|will|also)\s+)?sponsor|(?:happy|able)\s+to\s+sponsor|(?:sponsorship|support)\s+(?:is\s+)?(?:available|possible|included))\b/;

/** What else a posting refuses or requires next to an offer to sponsor. */
const OTHER_SUBJECT =
  /\b(?:relocat\w*|cars?|vehicles?|housing|accommodation|travel|remote\w*|hybrid|agenc\w+|recruiters?|part-time|freelanc\w*|overtime|degrees?|experience|english|fluen\w*)\b/;

/** A restriction that points back at the offer: "but not for this role", "is not eligible". */
const POINTS_BACK =
  /\b(?:(?:not|unavailable|only)\s+(?:currently\s+)?(?:available\s+|offered\s+|provided\s+)?(?:for|at|in|to)|eligible|ineligible|qualify)\b/;

/**
 * True when the sentence offers sponsorship and every restriction in it is about something else:
 * "We offer visa sponsorship but no relocation". Anything less clear is left as a refusal.
 */
function offersBesideRefusal(evidence: string): boolean {
  const parts = evidence.split(CLAUSE_BREAK);
  let offers = false;
  for (let at = 0; at < parts.length; at += 2) {
    const clause = parts[at] ?? "";
    const isRestricted = RESTRICTIVE_CUE.test(clause);
    if (SPONSORSHIP_TOPIC.test(clause)) {
      if (isRestricted) return false;
      const stands = !WEAK_BREAKS.includes(parts[at - 1] ?? "") || NEW_STATEMENT.test(clause);
      offers ||= stands && OFFER.test(clause);
    } else if (isRestricted && (!OTHER_SUBJECT.test(clause) || POINTS_BACK.test(clause))) {
      return false;
    }
  }
  return offers;
}

const EVERY_CUE = new RegExp(RESTRICTIVE_CUE.source, "g");
/** English cues that are also words of other languages: Spanish "no", French "dont" ("whose"). */
const SHARED_CUES: readonly string[] = ["no", "dont"];
/** "No" right before what it refuses, which is a refusal whatever else the sentence holds. */
const REFUSES_IT =
  /\bno\s+(?:(?:work|h-?1b|us|u\.s\.|employment|immigration|current|future|new)\s+){0,3}(?:visas?|sponsor\w*)\b/;
/**
 * "No" as the whole answer about sponsorship ("Sponsorship available: No. Contact: Tu Nguyen"),
 * which is one too. After anything else it may answer that: "Reubicación: no."
 */
const ANSWERS_NO =
  /\b(?:sponsor\w*|h-?1b)(?:\s+(?:available|offered|provided|possible|support|transfer))?\s*[:?|-]\s*no\s*(?:$|[.;|)])/;

/**
 * True when the only cue is a word another language shares ("Ofrecemos patrocinio de visa, no
 * importa tu país") and the sentence is in that other language, so it is no English refusal.
 */
function isForeignCue(evidence: string): boolean {
  const cues = evidence.match(EVERY_CUE) ?? [];
  return (
    cues.every((cue) => SHARED_CUES.includes(cue)) &&
    !REFUSES_IT.test(evidence) &&
    !ANSWERS_NO.test(evidence) &&
    usesOtherLanguageWords(evidence)
  );
}

/**
 * What holds a "no" that isn't English's: an e-mail or web address in Norway ("jobs@firma.no"),
 * Spanish "no hay", "no te preocupes", "no patrocinamos", and Portuguese "no Brasil" ("in").
 */
const FOREIGN_NO =
  /[\w.+-]{1,64}@[\w.-]{1,255}|\b(?:https?:\/\/|www\.)\S{1,255}|\bno\s+(?:hay|te|se|lo|me|nos|le|les|[a-z]{3,20}[aei]mos|brasil|canadá|méxico|reino)(?![\p{L}\p{N}])/gu;

function refusesInEnglish(quote: string): boolean {
  const evidence = quote.replace(FOREIGN_NO, " ");
  if (!SPONSORSHIP_TOPIC.test(evidence) || !RESTRICTIVE_CUE.test(evidence)) return false;
  if (EQUAL_OPPORTUNITY.test(evidence) && !NAMES_SPONSORSHIP.test(evidence)) return false;
  if (WORK_AUTHORIZATION_WORDING.test(evidence) && !BEYOND_WORK_AUTHORIZATION.test(evidence)) {
    return false;
  }
  return !isForeignCue(evidence) && !offersBesideRefusal(evidence);
}

// --- refusing to sponsor, in other languages --------------------------------

/** The most small words in a row in a refusal. */
const MAX_SMALL_WORDS = 8;
/** Where a sentence begins: at the start of the quote, or after another sentence or a bullet. */
const SENTENCE_START = "(?:^|[.!?;。•·|])[\\s\"'(*-]{0,4}";
/** Where one ends. A question mark isn't here ("Kein Visa-Sponsoring?"), nor is a comma. */
const SENTENCE_END = " ?(?:$|[.!;。•·|)\"']| - )";

let refusalPatterns: readonly RegExp[] | undefined;
let exceptionPattern: RegExp | undefined;

/**
 * The refusals of one language: a whole sentence made of a refusal, in two halves, and small words.
 * Any other word may turn it into an offer or a request ("无法提供工作签证者请勿投递" turns away
 * applicants without a visa), so then it is none. Every repeat is bounded, so matching is linear.
 */
function refusalPattern(words: SponsorshipRefusalWords): RegExp {
  const { gap, support, refusedBefore, refusedAfter, refusesToSponsor, visas, no, small } = words;
  const smallWord = `(?:${longestFirst(small).map(escapeRegExp).join("|")})`;
  const smallWords = (before: string, after: string): string =>
    `(?:${before}${smallWord}${after}){0,${MAX_SMALL_WORDS}}`;
  const links = `${smallWords(gap, "")}${gap}`;
  const anyOf = (list: readonly string[]): string => {
    const written = longestFirst(list).map((entry) =>
      entry
        .split(" * ")
        .map((part) =>
          part
            .split(" ")
            .map(escapeRegExp)
            .join(gap === " ?" ? " ?" : " "),
        )
        .join(links),
    );
    return `(?:${written.join("|")})`;
  };
  const joined = (first: readonly string[], second: readonly string[]): string[] =>
    first.length === 0 || second.length === 0 ? [] : [`${anyOf(first)}${links}${anyOf(second)}`];
  const refusals = [
    ...joined(refusedBefore, support),
    ...joined(refusesToSponsor, visas),
    ...joined(support, refusedAfter),
    `${anyOf(support)} ?[:-] ?${anyOf([...refusedAfter, ...no])}`,
  ];
  const and =
    words.and.length === 0 ? "" : `|${gap}${anyOf(words.and)}${gap === " " ? "(?= )" : ""}`;
  // "Actualmente, no ofrecemos …": a comma or space may follow a small word at the start.
  const opening = smallWords("", gap === " " ? ",? " : "[,、]? ?");
  return new RegExp(
    `${SENTENCE_START}${opening}(?:${refusals.join("|")})${smallWords(gap, "")}(?=${SENTENCE_END}${and})`,
    "u",
  );
}

function longestFirst(words: readonly string[]): string[] {
  return [...words].sort((a, b) => b.length - a.length);
}

function refusesInAnotherLanguage(quote: string): boolean {
  const text = foldText(joinBrokenWords(quote));
  exceptionPattern ??= unicodeWordPattern(EXCEPTION_WORDS);
  if (exceptionPattern.test(text)) return false;
  refusalPatterns ??= SPONSORSHIP_REFUSAL_WORDS.map(refusalPattern);
  return refusalPatterns.some((pattern) => pattern.test(text));
}

/**
 * True when the quote says the employer won't sponsor a visa. An offer never does, nor does a
 * refusal of something else, such as relocation.
 */
export function refusesSponsorship(quote: string): boolean {
  return refusesInEnglish(fold(quote)) || refusesInAnotherLanguage(quote);
}

// --- the language of a quote ------------------------------------------------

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
function usesOtherLanguageWords(quote: string): boolean {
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
