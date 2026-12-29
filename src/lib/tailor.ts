/**
 * Truth rules for the tailored résumé.
 *
 * The model may select, reorder, shorten and reword the user's CV lines, but never add a fact.
 * `verifyTailoredCv` enforces that before a draft is shown or rendered: every line must cite a
 * real CV line, and may not add a number, a tool or a name the CV doesn't have, nor a claim about
 * the person (willing to relocate, allowed to work) the cited line doesn't make. A line that fails
 * goes back to its CV text with a `reverted:<reason>` flag. Lines the user typed (flag `yours`)
 * are theirs and pass untouched.
 *
 * Pure: client components import this module, so it may import stores, the database and SDKs
 * as types only.
 */
import type { CV, ExperienceEntry } from "./cv-store.js";
import {
  AMBIGUOUS_SKILLS,
  COMMON_TERMS,
  FUNCTION_WORDS,
  HYPHEN_PREFIXES,
  KNOWN_SKILLS,
  RESUME_VERBS,
} from "./skill-lexicon.js";
import { claimSentences, findNewClaim } from "./tailor-claims.js";
import { hasEnglishWords, isInAnotherLanguage } from "./text-language.js";
import { ISE_ENDINGS, IZE_ENDINGS, IZE_ISE_STEMS, US_UK_SPELLINGS } from "./world-words.js";

// ─── Types and constants ──────────────────────────────────────────────────────

/** One résumé line and the CV line it came from, e.g. `experience[2].highlights[1]` or `summary`. */
export interface Line {
  text: string;
  source: string;
  flags: string[];
}

/** One CV job, cited by its index in `cv.experience`. Company, role and dates come from the CV. */
export interface TailoredExperience {
  source: number;
  highlights: Line[];
}

export interface TailoredCv {
  summary: Line;
  experience: TailoredExperience[];
  skills: string[];
}

export const TAILOR_STATUSES = ["drafting", "draft", "rendering", "ready", "failed"] as const;
export type TailorStatus = (typeof TAILOR_STATUSES)[number];

export const TAILOR_MAX_HIGHLIGHTS = 8;
export const TAILOR_MAX_SKILLS = 15;
export const TAILOR_LINE_MAX_CHARS = 500;

export const TAILOR_ERRORS = {
  noApplication: "This job is no longer in your list.",
  notScored: "Score this job first, then tailor your résumé.",
  noCv: "Add your CV on your profile page first.",
  noExperience: "Add at least one job to your CV first.",
  noJobDescription:
    "We couldn't read this job's description. Paste it on the job's row, then try again.",
  aiFailed: "The AI service didn't answer. Try again in a few minutes.",
  unreadable: "The AI's answer couldn't be read. Try again.",
  noDraft: "There's no approved draft to turn into a PDF.",
  noProfile: "Add your name and email on your profile page first.",
  cvChanged:
    "You've changed your CV since this draft was made. Tailor again to use your latest CV.",
  pdfFailed: "We couldn't make the PDF. Try again.",
  saveFailed: "We couldn't save the PDF. Try again.",
  stuck: "This stopped before it finished. Try again.",
  busy: "Your résumé for this job is already being made.",
  cantEdit: "This draft can't be changed right now.",
  startFailed: "We couldn't start this. Try again.",
  draftMismatch: "This draft changed. Reload it and try again.",
  lineTooLong: "Keep each line under 500 characters.",
  unknown: "Something went wrong. Try again.",
} as const;

// ─── Sources ──────────────────────────────────────────────────────────────────

const HIGHLIGHT_PATH = /^experience\[(\d+)\]\.highlights\[(\d+)\]$/;

const highlightPath = (entry: number, index: number) => `experience[${entry}].highlights[${index}]`;

/** The CV position a highlight path names. Only the plain spelling counts, so two different
 *  strings can never cite the same CV line ("highlights[01]" is not "highlights[1]"). */
function parseHighlightPath(path: string): { entry: number; index: number } | null {
  const match = HIGHLIGHT_PATH.exec(path);
  if (!match) return null;
  const entry = Number(match[1]);
  const index = Number(match[2]);
  return highlightPath(entry, index) === path ? { entry, index } : null;
}

/** The CV text a `source` path cites, or null when it cites nothing (or a blank line). */
export function resolveSource(cv: CV, path: string): string | null {
  if (path === "summary") return cv.summary.trim() ? cv.summary : null;
  const at = parseHighlightPath(path);
  if (!at) return null;
  const text = cv.experience[at.entry]?.highlights[at.index];
  return typeof text === "string" && text.trim() ? text : null;
}

/** Every string in the CV, in its own case, joined with "\n". */
function cvCasedText(cv: CV): string {
  const parts: string[] = [cv.summary];
  for (const group of cv.skills) parts.push(group.category, ...group.items);
  for (const job of cv.experience) {
    parts.push(job.company, job.role, job.location, job.period, ...job.highlights);
  }
  for (const project of cv.projects ?? []) {
    parts.push(project.name, project.description, project.url, ...(project.highlights ?? []));
  }
  for (const school of cv.education ?? []) {
    parts.push(school.institution, school.degree, school.field, school.period, school.details);
  }
  for (const cert of cv.certifications ?? []) parts.push(cert.name, cert.issuer, cert.year);
  for (const language of cv.languages ?? []) parts.push(language.language, language.proficiency);
  return parts.filter((part) => typeof part === "string").join("\n");
}

/** Every string in the CV, lower-cased and joined with "\n": what a term must appear in. */
export function cvSearchText(cv: CV): string {
  return cvCasedText(cv).toLowerCase();
}

// ─── Detectors ────────────────────────────────────────────────────────────────

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const NON_ASCII_DIGIT = /(?![0-9])\p{Nd}/gu;

/** A decimal digit from any script as an ASCII digit ("٤" → "4"). Unicode keeps every script's
 *  digits in runs of ten code points, from 0 to 9. */
function asciiDigit(digit: string): string {
  const code = digit.codePointAt(0) as number;
  let zero = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
  return String((code - zero) % 10);
}

/**
 * Text as the detectors read it: NFKC-normalised (full-width "４５" → "45", "½" → "1⁄2", "…" →
 * "..."), without zero-width characters, and with every decimal digit in ASCII. For matching
 * only: a line keeps its text as written.
 */
function fold(s: string): string {
  return s.normalize("NFKC").replace(ZERO_WIDTH, "").replace(NON_ASCII_DIGIT, asciiDigit);
}

/**
 * `fold` for the number check. Between two digits, an apostrophe (' or ’) or a no-break, narrow
 * no-break or thin space is a grouping mark ("CHF 120'000", or "kr 600 000" written with a
 * no-break space). Each becomes "'" before NFKC runs, since NFKC would turn those spaces into
 * plain ones, and a plain space never joins digits. The name check calls `fold` instead.
 */
function numberText(s: string): string {
  return fold(s.replace(/(?<=\p{Nd})[\u00a0\u202f\u2009\u2019'](?=\p{Nd})/gu, "'"));
}

/** Digits with the marks between them: "10,000", "1.200.000", "2,5", "120'000". */
const NUMBER_RE = /(?<![A-Za-z])\d+(?:[.,']\d+)*/g; // "EC2", "Q3", "b2b" are not numbers

/**
 * How a number reads, as one value or as two when it could be either. "'" is grouping. With "."
 * and "," both, the last one is the decimal mark ("1.234,5", "1,234.5"). Commas only: two or more,
 * or one followed by exactly three digits, are grouping ("1,20,000", "10,000"); otherwise it is
 * the decimal mark ("2,5" is 2.5). Dots only: two or more with three-digit groups are grouping
 * ("1.200.000"); one followed by exactly three digits reads both ways ("70.000" is 70.000 and
 * 70000), unless a scale or unit follows, which numberTokens checks: then it is a decimal point
 * ("$1.250M" is 1.25 million). Numbers are compared as written, never by value across scales.
 */
function numberReadings(raw: string): [string] | [string, string] {
  const s = raw.replace(/'/g, "");
  const commas = s.split(",").length - 1;
  const dots = s.split(".").length - 1;
  if (commas > 0 && dots > 0) {
    const decimalAt = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
    return [`${s.slice(0, decimalAt).replace(/[.,]/g, "")}.${s.slice(decimalAt + 1)}`];
  }
  if (commas > 0) {
    return [commas >= 2 || /,\d{3}$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".")];
  }
  if (dots >= 2) return [/^\d+(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s];
  if (/^\d+\.\d{3}$/.test(s)) return [s, s.replace(".", "")];
  return [s];
}

// Number words are numbers too: "a team of five" against "a team of 4" is an invented number.
const UNITS = (
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen " +
  "fifteen sixteen seventeen eighteen nineteen twenty"
).split(" ");
const TENS = "thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER_WORDS = [
  ...UNITS,
  ...TENS,
  ..."hundred thousand million billion dozen half double triple twice third quarter".split(" "),
  // Plurals claim a number too ("thousands of users"); with no digit form, only the same word
  // in the source line backs them.
  ..."hundreds thousands millions billions dozens".split(" "),
  // So do multipliers in any form ("Halved payment failures"), also with no digit form.
  ..."halve halved halves halving doubled doubles doubling tripled triples tripling".split(" "),
  ..."quadruple quadrupled quadruples quadrupling".split(" "),
  ...[...UNITS.slice(2, 11), "hundred", "thousand"].map((n) => `${n}fold`), // twofold…tenfold
];
/** The digit form of the number words that have one; "half", "third", "millions"… have none. */
const NUMBER_WORD_DIGITS: ReadonlyMap<string, string> = new Map([
  ...UNITS.map((word, value): [string, string] => [word, String(value)]),
  ...TENS.map((word, i): [string, string] => [word, String(30 + 10 * i)]),
  ["hundred", "100"],
  ["thousand", "1000"],
  ["dozen", "12"],
]);
/** A number word between letter and digit boundaries: "_Ten_" holds "ten", "often" doesn't. */
const NUMBER_WORD_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${NUMBER_WORDS.join("|")})(?![\\p{L}\\p{N}])`,
  "giu",
);

const NUMBER_WORD_SET: ReadonlySet<string> = new Set(NUMBER_WORDS);

/** A scale or unit right after a number: glued ("10k", "30x", "30×", "$1.2M", "5bn", "$10MM"),
 *  one space away ("10 M", "5 bn"), "%", or a word ("10 thousand", "30 percent"). A spaced scale
 *  counts only before the end, a space, `, ; : ! ? ) ] + /` or a "." that ends it, so "10 M+"
 *  and "$10 M/yr" carry one and "5 M&A", "5 K-12", "3 M.S." and "2 B.A." don't. The last
 *  alternative is the lakh, crore, Mio and Mrd scales, glued or spaced, with an optional "."
 *  ("₹5Cr", "30 LPA", "€2 Mio."). Sticky: it is matched where the number ends. */
const NUMBER_UNIT_RE =
  /\s?(%)|(bn|mm|mn|[kmb])(?![\p{L}\p{N}])|\s(bn|mm|mn|[kmb])(?=$|\s|[,;:!?)\]+/]|\.(?![\p{L}\p{N}]))|([x×])(?![\p{L}\p{N}])|\s+(thousand|million|billion|percent|per\s+cent|times)(?![\p{L}\p{N}])|\s?(lakhs?|lacs?|lpa|crores?|cr|mio|mrd)\.?(?![\p{L}\p{N}])/iuy;
/** Scales and units that mean the same thing: "10k" and "10 thousand", "30%" and "30 percent",
 *  "5 lakh" and "5 LPA", "2 Mio" and "2M". */
const UNIT_OF: Readonly<Record<string, string>> = {
  k: "k",
  thousand: "k",
  m: "m",
  mm: "m",
  mn: "m",
  million: "m",
  mio: "m",
  b: "b",
  bn: "b",
  billion: "b",
  mrd: "b",
  lakh: "lakh",
  lakhs: "lakh",
  lac: "lakh",
  lacs: "lakh",
  lpa: "lakh",
  crore: "crore",
  crores: "crore",
  cr: "crore",
  "%": "%",
  percent: "%",
  "per cent": "%",
  x: "x",
  "×": "x",
  times: "x",
};
/** "-fold" right after a number: "30-fold" and "ten-fold" are multipliers, like "tenfold". */
const FOLD_RE = /-?fold(?![\p{L}\p{N}])/iuy;

/** Lower case, on one line: "10\nthousand" → "10 thousand". A flag is one line of text. */
const oneLine = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

interface NumberToken {
  at: number;
  /** Digits without grouping marks and with "." for a decimal ("10,000" → "10000", "2,5" →
   *  "2.5"), or a number word's digit form, or "" for a word that has none ("half", "tenfold"). */
  digits: string;
  /** The other way to read digits that could be either ("70.000" is "70.000" or "70000"), or "". */
  alt: string;
  /** The number word or multiplier, lower case and without a hyphen ("five", "tenfold",
   *  "30fold"), or "" for digits. */
  word: string;
  /** The scale or unit it carries ("k", "m", "b", "%", "x"), or "" for none. */
  unit: string;
  /** What a flag shows when the number itself is new: the digits ("45"), the number word
   *  ("five") or the multiplier as written ("30-fold"). */
  name: string;
  /** What a flag shows when only its scale or unit is new: the number as written, with its scale
   *  or unit ("10m", "30 percent"). */
  written: string;
}

/** Every number in `s`, in digits or words, with the scale or unit each carries. A scale word
 *  that belongs to a number ("10 thousand") is part of that number, not a number of its own. */
function numberTokens(s: string): NumberToken[] {
  const tokens: NumberToken[] = [];
  const unitWordsAt = new Set<number>();
  const matchAt = (re: RegExp, at: number) => {
    re.lastIndex = at;
    return re.exec(s);
  };
  const add = (at: number, text: string, digits: string, word: string, alt = "") => {
    const end = at + text.length;
    const fold = digits === "" ? null : matchAt(FOLD_RE, end);
    if (fold) {
      const written = oneLine(text + fold[0]);
      tokens.push({
        at,
        digits: "",
        alt: "",
        word: `${word || digits}fold`,
        unit: "",
        name: written,
        written,
      });
      return;
    }
    const unit = digits === "" ? null : matchAt(NUMBER_UNIT_RE, end);
    const unitWord = unit?.[5];
    if (unit && unitWord !== undefined) unitWordsAt.add(end + unit[0].length - unitWord.length);
    const unitName = oneLine(
      unit?.[1] ?? unit?.[2] ?? unit?.[3] ?? unit?.[4] ?? unitWord ?? unit?.[6] ?? "",
    );
    const written = oneLine(text + (unit?.[0] ?? ""));
    const unitOf = UNIT_OF[unitName] ?? "";
    tokens.push({
      at,
      digits,
      // With a scale or unit, "1.250" is only the decimal: "$1.250M" isn't $1,250M.
      alt: unitOf ? "" : alt,
      word,
      unit: unitOf,
      name: word || digits,
      written,
    });
  };
  for (const match of s.matchAll(NUMBER_RE)) {
    const [digits, alt] = numberReadings(match[0]);
    add(match.index, match[0], digits, "", alt);
  }
  for (const match of s.matchAll(NUMBER_WORD_RE)) {
    const word = match[0].toLowerCase();
    add(match.index, match[0], NUMBER_WORD_DIGITS.get(word) ?? "", word);
  }
  return tokens.filter((t) => !(t.word && unitWordsAt.has(t.at))).sort((a, b) => a.at - b.at);
}

/**
 * Numbers in `text` that `sourceText` doesn't have, in order of appearance, de-duplicated, each
 * on one line.
 * - Digits are new when the source has them neither as digits nor as a number word; the flag is
 *   the digits ("45", "1.2").
 * - A number word is new unless the source has the same word, or its digit form as digits; the
 *   flag is the word, lower-cased ("five", "thousands", "halved"). A multiplier ("tenfold",
 *   "ten-fold", "30-fold") is new unless the source has the same one; the flag is as written.
 * - A number the source has, but with a scale or unit that none of the source's copies of it
 *   carries ("10M" against "10k", "30x" against "30%"), is new too; the flag is the number as
 *   written, lower-cased ("10m"). A number with no scale or unit needs only the digits.
 * - Numbers are read the way the writer's country writes them: "2,5" is 2.5, "1.200.000",
 *   "1,20,000" and "CHF 120'000" are grouped, and "70.000" is 70.000 or 70000, but "1.250M" is
 *   only 1.25 million. They are compared as written, never converted: "€2M" against "€2,000,000"
 *   is new.
 */
export function findNewNumbers(text: string, sourceText: string): string[] {
  const source = numberTokens(numberText(sourceText));
  const readings = (t: NumberToken) => (t.alt ? [t.digits, t.alt] : [t.digits]);
  const sourceDigits = new Set(source.filter((t) => !t.word).flatMap(readings));
  const sourceWords = new Set(source.filter((t) => t.word).map((t) => t.word));
  const sourceUnits = new Map<string, Set<string>>(); // digits, written either way → units
  for (const t of source) {
    for (const digits of t.digits ? readings(t) : []) {
      sourceUnits.set(digits, (sourceUnits.get(digits) ?? new Set()).add(t.unit));
    }
  }

  const newValue = (t: NumberToken): string | null => {
    const known = t.word
      ? sourceWords.has(t.word) || sourceDigits.has(t.digits)
      : readings(t).some((digits) => sourceUnits.has(digits));
    if (!known) return t.name;
    return t.unit && !readings(t).some((digits) => sourceUnits.get(digits)?.has(t.unit))
      ? t.written
      : null;
  };
  const found = numberTokens(numberText(text))
    .map(newValue)
    .filter((v): v is string => v !== null);
  return [...new Set(found)];
}

const SENTENCE_END = /[.!?]$/;
/** Abbreviations that end in "." without ending the sentence. */
const NOT_SENTENCE_ENDS: ReadonlySet<string> = new Set(["e.g.", "i.e.", "etc.", "vs.", "cf."]);
/** Hyphens, dashes and slashes join the words of a chunk. */
const JOINERS = /[/\u2013\u2014-]/;
/** List marks separate them ("kafka,redis") but also glue names ("P&G", "AT&T"). */
const LIST_MARKS = /[,&;|]/;
/** Where a word breaks inside a chunk, besides spaces. Lexicon entries stay whole ("r&d"). */
const WORD_BREAK = /[/\u2013\u2014\-,&;|]/;

const isLexiconEntry = (word: string) => {
  const lower = word.toLowerCase();
  return (
    KNOWN_SKILLS.has(lower) ||
    COMMON_TERMS.has(lower) ||
    RESUME_VERBS.has(lower) ||
    FUNCTION_WORDS.has(lower) // "end-to-end" stays one word
  );
};

const WORD_CHAR = /^[\p{L}\p{N}]$/u;
const isWordChar = (char: string) => WORD_CHAR.test(char);
/** How many symbols `chars` starts with. */
const symbolRun = (chars: string[]) => {
  let n = 0;
  while (n < chars.length && !isWordChar(chars[n])) n++;
  return n;
};
const LEXICON_ENTRIES = [...KNOWN_SKILLS, ...COMMON_TERMS, ...RESUME_VERBS, ...FUNCTION_WORDS];
/** The most symbols a lexicon entry starts with (".net": 1) or ends with ("c++": 2). */
const MAX_LEAD = Math.max(0, ...LEXICON_ENTRIES.map((e) => symbolRun(Array.from(e))));
const MAX_TRAIL = Math.max(0, ...LEXICON_ENTRIES.map((e) => symbolRun(Array.from(e).reverse())));

/**
 * A word without the punctuation around it or a trailing "'s". A trailing "+" or "#" stays: it
 * is part of names such as "C++", "Q#" and "Disney+". A lexicon entry keeps its own symbols:
 * "(.NET)," → ".NET". One pass over the characters, so a long run of punctuation costs little.
 */
function trimWord(piece: string): string {
  const chars = Array.from(piece);
  let start = 0;
  while (start < chars.length && !isWordChar(chars[start])) start++;
  let end = chars.length;
  while (end > start && !isWordChar(chars[end - 1])) end--;
  if (start === end) return "";
  while (end < chars.length && (chars[end] === "+" || chars[end] === "#")) end++;
  const span = (from: number, to: number) => chars.slice(from, to).join("");
  let from = start;
  for (let i = Math.max(0, start - MAX_LEAD); i < start; i++) {
    if (isLexiconEntry(span(i, end))) {
      from = i;
      break;
    }
  }
  let to = end;
  for (let j = Math.min(chars.length, end + MAX_TRAIL); j > end; j--) {
    if (isLexiconEntry(span(from, j))) {
      to = j;
      break;
    }
  }
  return span(from, to).replace(/['’]s$/, "");
}

/** Whether the chunk before a word ends a sentence: "dashboards." does; "team:", "e.g." don't. */
function endsSentence(chunk: string): boolean {
  if (!SENTENCE_END.test(chunk)) return false;
  return !NOT_SENTENCE_ENDS.has(chunk.replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase());
}

/**
 * "Re-architected", "Hands-on", "Data-driven": a hyphenated word whose first piece is ordinary on
 * its own (a hyphen prefix, an opening word, a résumé verb or a number word) and whose later
 * pieces are all lower case. Its first piece may open a highlight without counting as a name.
 * "Stripe-powered" isn't one: "Stripe" is a name before the hyphen as well as without it.
 */
function isOrdinaryCompound(word: string): boolean {
  const [first, ...rest] = word.split(LIST_MARKS)[0].split("-");
  if (rest.length === 0 || !rest.every((p) => p !== "" && !/\p{Lu}/u.test(p))) return false;
  const lower = first.toLowerCase();
  return (
    HYPHEN_PREFIXES.has(lower) ||
    FUNCTION_WORDS.has(lower) ||
    isResumeVerb(lower) ||
    NUMBER_WORD_SET.has(lower)
  );
}

/** "Go", "React": a skill that is also an English word, capitalised. */
const isAmbiguousSkill = (word: string) =>
  AMBIGUOUS_SKILLS.has(word.toLowerCase()) && /^\p{Lu}/u.test(word);

/**
 * A résumé verb, as is or inflected: "leads", "pushes" (push), "leading", "managing" (manage),
 * "running" (run). A lookup of the stem in RESUME_VERBS, not a rule about endings, so a name
 * such as "Beijing" or "Atlas" never passes as a verb.
 */
function isResumeVerb(lower: string): boolean {
  const stems = [lower];
  if (lower.endsWith("s")) stems.push(lower.slice(0, -1));
  if (lower.endsWith("es")) stems.push(lower.slice(0, -2));
  if (lower.endsWith("ing")) {
    const stem = lower.slice(0, -3);
    stems.push(stem, stem + "e");
    if (stem.length > 2 && stem.at(-1) === stem.at(-2)) stems.push(stem.slice(0, -1));
  }
  return stems.some((stem) => RESUME_VERBS.has(stem));
}

/**
 * Where a word stands: inside a sentence; starting one where any word may stand (the summary's
 * sentences, or the first piece of "Re-architected"); or starting a highlight's sentence.
 */
type WordPosition = "inside" | "free-start" | "highlight-start";

/** Whether a word names something (a tool, a product, a company) rather than being plain English. */
function isTerm(word: string, position: WordPosition): boolean {
  if (word.length < 2 || /^[\d$€£]/.test(word)) return false;
  const lower = word.toLowerCase();
  // A number word opening a sentence is the number check's to judge: "Four engineers…".
  if (position !== "inside" && NUMBER_WORD_SET.has(lower)) return false;
  if (COMMON_TERMS.has(lower)) return false;
  if (KNOWN_SKILLS.has(lower)) return true;
  if (isAmbiguousSkill(word)) return true; // "Go", "React", wherever it stands
  if (/\p{Lu}/u.test(word.slice(1))) return true; // PostgreSQL, AWS, iOS, P&G
  if (/\d/.test(word) || /[+#]/.test(word) || /[a-z]\.[a-z]{2,}/i.test(word)) return true; // EC2, C++, Node.js
  if (!/^\p{Lu}/u.test(word)) return false;
  if (position === "inside") return true; // "Kafka" mid-sentence
  if (position === "free-start") return false;
  // A highlight's sentence may open with a verb or an ordinary word: "Led", "Managing", "This".
  // Anything else capitalised there is a name: "Stripe dashboards…".
  return !lower.endsWith("ed") && !isResumeVerb(lower) && !FUNCTION_WORDS.has(lower);
}

/** A chunk that ends in a number as the number check reads one: "10", "$1.2", not "EC2". One
 *  digit is enough to test, so a long chunk costs one scan. */
const NUMBER_AT_END = /(?<![A-Za-z])\d$/;
/** A scale on its own, with any "+" after it: "M", "M+", "BN", "mm", "Mio.", "Cr", "lakh". */
const BARE_SCALE = /^(?:bn|mm|mn|[kmb]|lakhs?|lacs?|lpa|crores?|cr|mio|mrd)\.?\+*$/i;

/**
 * Whether `chunk` is the spaced scale of a number that ends the chunk before it, `gap` apart:
 * "10 M+ users", "£5 BN". The number check judges that scale, so it isn't a name.
 */
function isSpacedScale(before: string, gap: string, chunk: string): boolean {
  if (gap.length !== 1 || !NUMBER_AT_END.test(before)) return false;
  NUMBER_UNIT_RE.lastIndex = 0;
  const unit = NUMBER_UNIT_RE.exec(` ${chunk}`);
  return unit?.[3] !== undefined || unit?.[6] !== undefined;
}

/** Whether `word` stands in `text` as a whole word: not touching a letter or a digit (or, with
 *  `hyphenJoins`, a hyphen). A plain search, not a regular expression built from the word. */
function hasWholeWord(text: string, word: string, hyphenJoins: boolean): boolean {
  if (word === "") return false;
  const joinsBefore = hyphenJoins ? /[\p{L}\p{N}-]$/u : /[\p{L}\p{N}]$/u;
  const joinsAfter = hyphenJoins ? /^[\p{L}\p{N}-]/u : /^[\p{L}\p{N}]/u;
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    const end = at + word.length;
    if (
      !joinsBefore.test(text.slice(Math.max(0, at - 2), at)) &&
      !joinsAfter.test(text.slice(end, end + 2))
    ) {
      return true;
    }
  }
  return false;
}

/** Whole word, case-insensitive, give or take a plural "s". */
function cvHas(cvText: string, word: string): boolean {
  const w = word.toLowerCase();
  const forms = [w, w + "s", ...(w.length > 3 && w.endsWith("s") ? [w.slice(0, -1)] : [])];
  return forms.some((f) => hasWholeWord(cvText, f, false));
}

/** [US, UK] spelling pairs, both ways round, built on first use. */
let pairedSpellings: Map<string, string> | undefined;

/**
 * The lower-case word in the other English spelling when the spelling tables know it, else null:
 * "organisation" → "organization", "behaviour" → "behavior". Prompt rule 15 respells the CV to
 * match the job description, so a respelled name is still the CV's.
 */
function otherSpelling(lower: string): string | null {
  if (!pairedSpellings) {
    pairedSpellings = new Map();
    for (const [us, uk] of US_UK_SPELLINGS) {
      pairedSpellings.set(us, uk);
      pairedSpellings.set(uk, us);
    }
  }
  const paired = pairedSpellings.get(lower);
  if (paired !== undefined) return paired;
  for (const [from, to] of [
    [IZE_ENDINGS, ISE_ENDINGS],
    [ISE_ENDINGS, IZE_ENDINGS],
  ] as const) {
    const index = from.findIndex((ending) => lower.endsWith(ending));
    if (index === -1) continue;
    const stem = lower.slice(0, lower.length - (from[index] ?? "").length);
    if (IZE_ISE_STEMS.includes(stem)) return stem + (to[index] ?? "");
  }
  return null;
}

/** The same spelling, case-sensitive, as a whole word: "go-to-market" has no "Go". */
function cvHasExactly(cvCasedText: string, word: string): boolean {
  return hasWholeWord(cvCasedText, word, true);
}

export interface TermOptions {
  /** Every CV string in its own case, joined. A skill that is also an English word ("Go",
   *  "React") is in the CV only if the CV has the same capitalised spelling. Defaults to
   *  `cvText`, which is lower-cased, so then such a skill is never found. */
  cvCasedText?: string;
  /** Check the summary, which may start a sentence with any capitalised word. By default the text
   *  is checked as a highlight: a capitalised word that starts a sentence is a name unless it is
   *  in the CV, ends in "ed", is a résumé verb ("Led", "Managing"), is an ordinary opening word
   *  ("This", "Across"), is a number word ("Four"), or is the ordinary first piece of a
   *  hyphenated word whose other pieces are lower case ("Re-architected", not "Stripe-powered"). */
  summary?: boolean;
}

/** Names and known skills in `text` that appear nowhere in the CV, de-duplicated, in order.
 *  `cvText` is `cvSearchText(cv)`. */
export function findUnknownTerms(
  text: string,
  cvText: string,
  options: TermOptions = {},
): string[] {
  const cvLower = fold(cvText).toLowerCase();
  const cvCased = fold(options.cvCasedText ?? cvText);
  const inCv = new Map<string, boolean>();
  const isInCv = (word: string) => {
    let found = inCv.get(word);
    if (found === undefined) {
      if (isAmbiguousSkill(word)) {
        found = cvHasExactly(cvCased, word);
      } else {
        // "Organisation" mid-sentence is the CV's "Organization", respelled under rule 15.
        const respelled = otherSpelling(word.toLowerCase());
        found = cvHas(cvLower, word) || (respelled !== null && cvHas(cvLower, respelled));
      }
      inCv.set(word, found);
    }
    return found;
  };
  const unknown = new Set<string>();
  const folded = fold(text).trim();
  const chunks = folded.split(/\s+/);
  const gaps = folded.match(/\s+/g) ?? []; // gaps[c - 1] comes before chunks[c]
  chunks.forEach((chunk, c) => {
    const scaled = c > 0 && isSpacedScale(chunks[c - 1], gaps[c - 1], chunk);
    const whole = trimWord(chunk);
    const startsSentence = c === 0 || endsSentence(chunks[c - 1]);
    const opening: WordPosition = !startsSentence
      ? "inside"
      : options.summary || isOrdinaryCompound(whole)
        ? "free-start"
        : "highlight-start";
    const pieces = (breaks: RegExp) => chunk.split(breaks).map(trimWord);
    // A chunk with list marks is also checked as it reads without them, so "P&G" and "AT&T"
    // are names, not "P", "G" and "AT".
    const groups = isLexiconEntry(whole)
      ? [[whole]]
      : LIST_MARKS.test(chunk)
        ? [pieces(JOINERS), pieces(WORD_BREAK)]
        : [pieces(WORD_BREAK)];
    for (const words of groups) {
      words.forEach((word, i) => {
        if (word === "" || unknown.has(word)) return;
        if (i === 0 && scaled && BARE_SCALE.test(word)) return; // "10 M+ users"
        if (isTerm(word, i === 0 ? opening : "inside") && !isInCv(word)) unknown.add(word);
      });
    }
  });
  return [...unknown];
}

// ─── Reading drafts ───────────────────────────────────────────────────────────

type Shape = Record<string, unknown>;

function isPlainObject(value: unknown): value is Shape {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** The shape rules shared by model replies and stored drafts; only the flags differ. */
function readDraft(value: unknown, readFlags: (flags: unknown) => string[]): TailoredCv | null {
  if (!isPlainObject(value) || !Array.isArray(value.experience)) return null;

  const readLine = (raw: unknown): Line | null =>
    isPlainObject(raw) && typeof raw.text === "string" && typeof raw.source === "string"
      ? { text: raw.text.trim(), source: raw.source, flags: readFlags(raw.flags) }
      : null;

  const rawSummary = value.summary;
  const summary: Line =
    isPlainObject(rawSummary) && typeof rawSummary.text === "string"
      ? {
          text: rawSummary.text.trim(),
          source: typeof rawSummary.source === "string" ? rawSummary.source : "summary",
          flags: readFlags(rawSummary.flags),
        }
      : { text: "", source: "summary", flags: [] };

  const experience: TailoredExperience[] = [];
  for (const raw of value.experience) {
    if (!isPlainObject(raw)) continue;
    const source = raw.source;
    if (typeof source !== "number" || !Number.isInteger(source) || source < 0) continue;
    const highlights = Array.isArray(raw.highlights)
      ? raw.highlights
          .map(readLine)
          .filter((l): l is Line => l !== null)
          .slice(0, TAILOR_MAX_HIGHLIGHTS)
      : [];
    experience.push({ source, highlights });
  }

  const skills = Array.isArray(value.skills)
    ? value.skills
        .filter((s): s is string => typeof s === "string")
        .map((s) => s.trim())
        .filter((s) => s !== "")
    : [];

  return { summary, experience, skills };
}

/** A model reply as a draft. The model can't set flags: every `flags` becomes `[]`. */
export function coerceTailoredCv(value: unknown): TailoredCv | null {
  return readDraft(value, () => []);
}

const STORED_FLAG = /^(rewritten|yours|reverted:source|reverted:(number|term|claim):.+)$/;

/** A draft read back from the database. It keeps the flags the server computed (and no others),
 *  so the review screen keeps its badges and the user's own lines stay theirs. */
export function readStoredDraft(value: unknown): TailoredCv | null {
  return readDraft(value, (flags) =>
    Array.isArray(flags)
      ? flags.filter((f): f is string => typeof f === "string" && STORED_FLAG.test(f))
      : [],
  );
}

// ─── Claims about the person ──────────────────────────────────────────────────

/**
 * What a line says about the person that its CV line doesn't, or null: a claim it doesn't make, or
 * a name in such a claim it doesn't have ("Open to relocating to Chennai" from "Open to relocating
 * to Berlin"), even when another line of the CV has it. A skill beside the claim is checked against
 * the whole CV like any other.
 */
function newClaim(text: string, sourceText: string, summary: boolean): string | null {
  const claim = findNewClaim(text, sourceText);
  if (claim !== null) return claim;
  for (const sentence of claimSentences(text)) {
    const options = { cvCasedText: sourceText, summary };
    const added = findUnknownTerms(sentence, sourceText.toLowerCase(), options).find(
      (name) => !KNOWN_SKILLS.has(name.toLowerCase()),
    );
    if (added !== undefined) return added;
  }
  return null;
}

// ─── Verification ─────────────────────────────────────────────────────────────

const normaliseSpace = (s: string) => s.replace(/\s+/g, " ").trim();

/** What a line's terms are checked against: `cvSearchText(cv)`, and the CV in its own case. */
interface CvTexts {
  lower: string;
  cased: string;
}

/**
 * True when a line was translated into or out of English. The other rules compare words, so they
 * can't check a translation, and a résumé half in one language can't be sent.
 */
const isTranslated = (text: string, sourceText: string): boolean =>
  (hasEnglishWords(text) && isInAnotherLanguage(sourceText)) ||
  (hasEnglishWords(sourceText) && isInAnotherLanguage(text));

/** Rules 3–8 for a line whose source resolved to `sourceText`. */
function checkText(
  text: string,
  source: string,
  sourceText: string,
  cvTexts: CvTexts,
  summary: boolean,
): Line {
  if (text.trim() === "") return { text: sourceText, source, flags: [] };
  if (isTranslated(text, sourceText)) {
    return { text: sourceText, source, flags: ["reverted:language"] };
  }
  const newNumber = findNewNumbers(text, sourceText)[0];
  if (newNumber !== undefined) {
    return { text: sourceText, source, flags: [`reverted:number:${newNumber}`] };
  }
  const unknownTerm = findUnknownTerms(text, cvTexts.lower, {
    cvCasedText: cvTexts.cased,
    summary,
  })[0];
  if (unknownTerm !== undefined) {
    return { text: sourceText, source, flags: [`reverted:term:${unknownTerm}`] };
  }
  const claim = newClaim(text, sourceText, summary);
  if (claim !== null) return { text: sourceText, source, flags: [`reverted:claim:${claim}`] };
  const flags = normaliseSpace(text) === normaliseSpace(sourceText) ? [] : ["rewritten"];
  return { text, source, flags };
}

const isYours = (line: Line) => line.flags.includes("yours");
const copyLine = (line: Line): Line => ({
  text: line.text,
  source: line.source,
  flags: [...line.flags],
});

function verifySummary(summary: Line, cv: CV, cvTexts: CvTexts): Line {
  if (isYours(summary)) return copyLine(summary);
  const sourceText = resolveSource(cv, "summary");
  if (sourceText === null) return { text: "", source: "summary", flags: [] };
  if (summary.source !== "summary") {
    return { text: sourceText, source: "summary", flags: ["reverted:source"] };
  }
  return checkText(summary.text, "summary", sourceText, cvTexts, true);
}

/** A highlight checked against its entry's CV job, or null to drop it. */
function verifyHighlight(line: Line, entry: number, cv: CV, cvTexts: CvTexts): Line | null {
  if (isYours(line)) return copyLine(line);
  const at = parseHighlightPath(line.source);
  const sourceText = resolveSource(cv, line.source);
  if (!at || at.entry !== entry || sourceText === null) return null;
  return checkText(line.text, line.source, sourceText, cvTexts, false);
}

/** A CV job's own highlights, unchanged: for jobs the draft left out or left empty. */
const cvHighlights = (job: ExperienceEntry, entry: number): Line[] =>
  job.highlights.flatMap((text, index) =>
    typeof text === "string" && text.trim()
      ? [{ text, source: highlightPath(entry, index), flags: [] }]
      : [],
  );

function verifySkills(skills: string[], cv: CV): string[] {
  const cvSpelling = new Map<string, string>();
  for (const item of cv.skills.flatMap((group) => group.items)) {
    const skill = typeof item === "string" ? item.trim() : "";
    if (skill && !cvSpelling.has(skill.toLowerCase())) cvSpelling.set(skill.toLowerCase(), skill);
  }
  const kept: string[] = [];
  for (const skill of skills) {
    const own = cvSpelling.get(skill.trim().toLowerCase());
    if (own !== undefined && !kept.includes(own)) kept.push(own);
  }
  return (kept.length > 0 ? kept : [...cvSpelling.values()]).slice(0, TAILOR_MAX_SKILLS);
}

/**
 * The draft with every line checked against the CV. Each line, first rule wins:
 * 1. `yours` → unchanged; 2. source doesn't resolve (or cites another job) → dropped, or the CV
 * summary flagged `reverted:source`; 3. empty → the CV text; 4. translated → the CV text,
 * `reverted:language`; 5. a new number → the CV text, `reverted:number:<n>`; 6. an unknown term →
 * the CV text, `reverted:term:<t>`; 7. a claim about the person the cited line doesn't make → the
 * CV text, `reverted:claim:<c>`; 8. kept, flagged `rewritten` if it differs from the CV text. The result has one entry per CV job, in CV order.
 */
export function verifyTailoredCv(draft: TailoredCv, cv: CV): TailoredCv {
  const cased = cvCasedText(cv);
  const cvTexts: CvTexts = { lower: cased.toLowerCase(), cased }; // lower is cvSearchText(cv)

  const linesByJob = new Map<number, Line[]>();
  for (const entry of draft.experience) {
    if (cv.experience[entry.source] === undefined || linesByJob.has(entry.source)) continue;
    const seen = new Set<string>();
    const lines: Line[] = [];
    for (const line of entry.highlights) {
      if (seen.has(line.source)) continue;
      seen.add(line.source);
      const checked = verifyHighlight(line, entry.source, cv, cvTexts);
      if (checked) lines.push(checked);
    }
    linesByJob.set(entry.source, lines);
  }

  return {
    summary: verifySummary(draft.summary, cv, cvTexts),
    experience: cv.experience.map((job, entry) => {
      const lines = linesByJob.get(entry);
      return {
        source: entry,
        highlights: lines && lines.length > 0 ? lines : cvHighlights(job, entry),
      };
    }),
    skills: verifySkills(draft.skills, cv),
  };
}

// ─── User edits ───────────────────────────────────────────────────────────────

export type MergeResult = { ok: true; draft: TailoredCv } | { ok: false; error: string };

/** The submitted line's text, if `raw` is a line citing the same source as `saved`. */
function submittedText(saved: Line, raw: unknown): string | null {
  if (!isPlainObject(raw) || raw.source !== saved.source || typeof raw.text !== "string") {
    return null;
  }
  return raw.text.replaceAll("\u0000", "").trim();
}

/** The submitted text of every saved line, in the saved draft's shape, or null when the
 *  submitted draft has a different shape (entries, entry sources, line counts, line sources). */
function submittedTexts(
  saved: TailoredCv,
  submitted: unknown,
): { summary: string; highlights: string[][] } | null {
  if (!isPlainObject(submitted) || !Array.isArray(submitted.experience)) return null;
  const entries: unknown[] = submitted.experience;
  if (entries.length !== saved.experience.length) return null;
  const summary = submittedText(saved.summary, submitted.summary);
  if (summary === null) return null;
  const highlights: string[][] = [];
  for (const [e, savedEntry] of saved.experience.entries()) {
    const raw = entries[e];
    if (!isPlainObject(raw) || raw.source !== savedEntry.source) return null;
    const rawLines = raw.highlights;
    if (!Array.isArray(rawLines) || rawLines.length !== savedEntry.highlights.length) return null;
    const texts: string[] = [];
    for (const [j, savedLine] of savedEntry.highlights.entries()) {
      const text = submittedText(savedLine, rawLines[j]);
      if (text === null) return null;
      texts.push(text);
    }
    highlights.push(texts);
  }
  return { summary, highlights };
}

/**
 * The saved draft with the user's text applied. Structure, sources, skills and unchanged lines'
 * flags come from `saved`; only `text` comes from `submitted`, and client-sent flags are never
 * read. A changed line is the user's own (`yours`); text set back to the CV line, or emptied,
 * is the CV line again.
 */
export function mergeUserEdits(saved: TailoredCv, submitted: unknown, cv: CV): MergeResult {
  const texts = submittedTexts(saved, submitted);
  if (texts === null) return { ok: false, error: TAILOR_ERRORS.draftMismatch };

  const edits: [Line, string][] = [
    [saved.summary, texts.summary],
    ...saved.experience.flatMap((entry, e) =>
      entry.highlights.map((line, j): [Line, string] => [line, texts.highlights[e][j]]),
    ),
  ];
  // Submitted text is trimmed, so compare it with the trimmed CV line.
  const cvLine = (line: Line) => resolveSource(cv, line.source)?.trim() ?? null;
  // Only the user's own words are capped: an unchanged line or a CV line may be longer.
  const ownWords = (line: Line, text: string) =>
    text !== line.text && text !== "" && text !== cvLine(line);
  if (edits.some(([line, text]) => ownWords(line, text) && text.length > TAILOR_LINE_MAX_CHARS)) {
    return { ok: false, error: TAILOR_ERRORS.lineTooLong };
  }

  const merge = (line: Line, text: string): Line => {
    const source = line.source;
    if (text === line.text) return { text, source, flags: [...line.flags] };
    const sourceText = cvLine(line);
    if (text === "") return { text: sourceText ?? "", source, flags: [] };
    if (text === sourceText) return { text, source, flags: [] };
    return { text, source, flags: ["yours"] };
  };
  return {
    ok: true,
    draft: {
      summary: merge(saved.summary, texts.summary),
      experience: saved.experience.map((entry, e) => ({
        source: entry.source,
        highlights: entry.highlights.map((line, j) => merge(line, texts.highlights[e][j])),
      })),
      skills: [...saved.skills],
    },
  };
}

// ─── Copy ─────────────────────────────────────────────────────────────────────

/** A flag in plain words for the review screen, or null for a flag it doesn't know. */
export function describeFlag(flag: string): string | null {
  if (flag === "rewritten") return "Reworded";
  if (flag === "yours") return "Your words";
  if (flag === "reverted:source") {
    return "Put back: the suggested line didn't match any line in your CV";
  }
  if (flag === "reverted:language") return "Put back: the suggested line changed the language";
  const added = /^reverted:(?:number|claim):(.+)$/.exec(flag);
  if (added) return `Put back: "${added[1]}" isn't in your original line`;
  const term = /^reverted:term:(.+)$/.exec(flag);
  if (term) return `Put back: "${term[1]}" isn't in your CV`;
  return null;
}

/** Whether the user saved their CV after this draft was started. Experience is cited by index,
 *  so an edited CV could put lines under the wrong employer. */
export function isDraftStale(cvUpdatedAt: string | undefined, draftStartedAt: Date): boolean {
  if (!cvUpdatedAt) return false;
  return Date.parse(cvUpdatedAt) > draftStartedAt.getTime();
}
