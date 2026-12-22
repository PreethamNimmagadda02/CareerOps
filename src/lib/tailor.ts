/**
 * Truth rules for the tailored résumé.
 *
 * The model may select, reorder, shorten and reword the user's CV lines, but never add a fact.
 * `verifyTailoredCv` enforces that before a draft is shown or rendered: every line must cite a
 * real CV line, and may not add a number, a tool or a name the CV doesn't have. A line that fails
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
  KNOWN_SKILLS,
  RESUME_VERBS,
} from "./skill-lexicon.js";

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

const NUMBER_RE = /(?<![A-Za-z])\d+(?:[.,]\d+)*/g; // "EC2", "Q3", "b2b" are not numbers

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
const NUMBER_WORD_RE = new RegExp(`\\b(?:${NUMBER_WORDS.join("|")})\\b`, "gi");

/** A scale or unit right after a number: glued ("10k", "30x", "$1.2M", "5bn"), "%", or a word. */
const NUMBER_UNIT_RE =
  /^(?:\s?(%)|(bn|[kmbx])(?![\p{L}\p{N}])|\s+(thousand|million|billion|percent|per\s+cent|times)(?![\p{L}\p{N}]))/iu;
/** Scales and units that mean the same thing: "10k" and "10 thousand", "30%" and "30 percent". */
const UNIT_OF: Readonly<Record<string, string>> = {
  k: "k",
  thousand: "k",
  m: "m",
  million: "m",
  b: "b",
  bn: "b",
  billion: "b",
  "%": "%",
  percent: "%",
  "per cent": "%",
  x: "x",
  times: "x",
};

interface NumberToken {
  at: number;
  /** Digits without thousands separators ("10,000" → "10000"), or a number word's digit form,
   *  or "" for a word that has none ("half"). */
  digits: string;
  /** The number word, lower-cased, or "" for digits. */
  word: string;
  /** The scale or unit it carries ("k", "m", "b", "%", "x"), or "" for none. */
  unit: string;
  /** As written, with its scale or unit, lower-cased: "10m", "30 percent". */
  written: string;
}

/** Every number in `s`, in digits or words, with the scale or unit each carries. A scale word
 *  that belongs to a number ("10 thousand") is part of that number, not a number of its own. */
function numberTokens(s: string): NumberToken[] {
  const tokens: NumberToken[] = [];
  const unitWordsAt = new Set<number>();
  const add = (at: number, text: string, digits: string, word: string) => {
    const end = at + text.length;
    const unit = digits === "" ? null : NUMBER_UNIT_RE.exec(s.slice(end));
    const name = (unit?.[1] ?? unit?.[2] ?? unit?.[3] ?? "").toLowerCase().replace(/\s+/g, " ");
    if (unit?.[3] !== undefined) unitWordsAt.add(end + unit[0].length - unit[3].length);
    const written = (text + (unit?.[0] ?? "")).toLowerCase();
    tokens.push({ at, digits, word, unit: UNIT_OF[name] ?? "", written });
  };
  for (const match of s.matchAll(NUMBER_RE)) {
    add(match.index, match[0], match[0].replace(/,/g, ""), "");
  }
  for (const match of s.matchAll(NUMBER_WORD_RE)) {
    const word = match[0].toLowerCase();
    add(match.index, match[0], NUMBER_WORD_DIGITS.get(word) ?? "", word);
  }
  return tokens.filter((t) => !(t.word && unitWordsAt.has(t.at))).sort((a, b) => a.at - b.at);
}

/**
 * Numbers in `text` that `sourceText` doesn't have, in order of appearance, de-duplicated.
 * - Digits are new when the source has them neither as digits nor as a number word; the flag is
 *   the digits ("45", "1.2").
 * - A number word is new unless the source has the same word, or its digit form as digits; the
 *   flag is the word, lower-cased ("five", "thousands", "halved").
 * - A number the source has, but with a scale or unit that none of the source's copies of it
 *   carries ("10M" against "10k", "30x" against "30%"), is new too; the flag is the number as
 *   written, lower-cased ("10m"). A number with no scale or unit needs only the digits.
 */
export function findNewNumbers(text: string, sourceText: string): string[] {
  const source = numberTokens(fold(sourceText));
  const sourceDigits = new Set(source.filter((t) => !t.word).map((t) => t.digits));
  const sourceWords = new Set(source.filter((t) => t.word).map((t) => t.word));
  const sourceUnits = new Map<string, Set<string>>(); // digits, written either way → units
  for (const t of source) {
    if (t.digits) sourceUnits.set(t.digits, (sourceUnits.get(t.digits) ?? new Set()).add(t.unit));
  }

  const newValue = (t: NumberToken): string | null => {
    if (t.word) {
      if (!sourceWords.has(t.word) && !sourceDigits.has(t.digits)) return t.word;
    } else if (!sourceUnits.has(t.digits)) {
      return t.digits;
    }
    return t.unit && !sourceUnits.get(t.digits)?.has(t.unit) ? t.written : null;
  };
  const found = numberTokens(fold(text))
    .map(newValue)
    .filter((v): v is string => v !== null);
  return [...new Set(found)];
}

const SENTENCE_END = /[.!?]$/;
/** Abbreviations that end in "." without ending the sentence. */
const NOT_SENTENCE_ENDS: ReadonlySet<string> = new Set(["e.g.", "i.e.", "etc.", "vs.", "cf."]);
/** Where a word breaks inside a chunk, besides spaces. Lexicon entries stay whole ("r&d"). */
const WORD_BREAK = /[/\u2013\u2014\-,&;|]/;
const EDGES = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const isLexiconEntry = (word: string) => {
  const lower = word.toLowerCase();
  return (
    KNOWN_SKILLS.has(lower) ||
    COMMON_TERMS.has(lower) ||
    RESUME_VERBS.has(lower) ||
    FUNCTION_WORDS.has(lower) // "end-to-end" stays one word
  );
};

/** A word without the punctuation around it or a trailing "'s". A lexicon entry keeps its own
 *  symbols: "(.NET)," → ".NET", "C++," → "C++". */
function trimWord(piece: string): string {
  const [, lead, core, trail] = EDGES.exec(piece) as RegExpExecArray;
  let word = core;
  for (let i = 0; i < lead.length; i++) {
    if (isLexiconEntry(lead.slice(i) + word)) {
      word = lead.slice(i) + word;
      break;
    }
  }
  for (let j = trail.length; j > 0; j--) {
    if (isLexiconEntry(word + trail.slice(0, j))) {
      word += trail.slice(0, j);
      break;
    }
  }
  return word.replace(/['’]s$/, "");
}

/** Whether the chunk before a word ends a sentence: "dashboards." does; "team:", "e.g." don't. */
function endsSentence(chunk: string): boolean {
  if (!SENTENCE_END.test(chunk)) return false;
  return !NOT_SENTENCE_ENDS.has(chunk.replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase());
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

/** Where a word stands: inside a sentence, or starting one in the summary or in a highlight. */
type WordPosition = "inside" | "summary-start" | "highlight-start";

/** Whether a word names something (a tool, a product, a company) rather than being plain English. */
function isTerm(word: string, position: WordPosition): boolean {
  if (word.length < 2 || /^[\d$€£]/.test(word)) return false;
  const lower = word.toLowerCase();
  if (COMMON_TERMS.has(lower)) return false;
  if (KNOWN_SKILLS.has(lower)) return true;
  if (isAmbiguousSkill(word)) return true; // "Go", "React", wherever it stands
  if (/\p{Lu}/u.test(word.slice(1))) return true; // PostgreSQL, AWS, iOS
  if (/\d/.test(word) || /[+#]/.test(word) || /[a-z]\.[a-z]{2,}/i.test(word)) return true; // EC2, C++, Node.js
  if (!/^\p{Lu}/u.test(word)) return false;
  if (position === "inside") return true; // "Kafka" mid-sentence
  if (position === "summary-start") return false; // the summary may start a sentence with any word
  // A highlight's sentence may open with a verb or an ordinary word: "Led", "Managing", "This".
  // Anything else capitalised there is a name: "Stripe dashboards…".
  return !lower.endsWith("ed") && !isResumeVerb(lower) && !FUNCTION_WORDS.has(lower);
}

/** Whole word, case-insensitive, give or take a plural "s". */
function cvHas(cvText: string, word: string): boolean {
  const w = word.toLowerCase();
  const forms = [w, w + "s", ...(w.length > 3 && w.endsWith("s") ? [w.slice(0, -1)] : [])];
  return forms.some((f) =>
    new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(f)}($|[^\\p{L}\\p{N}])`, "u").test(cvText),
  );
}

/** The same spelling, case-sensitive, as a whole word: "go-to-market" has no "Go". */
function cvHasExactly(cvCasedText: string, word: string): boolean {
  const pattern = `(^|[^\\p{L}\\p{N}-])${escapeRegExp(word)}($|[^\\p{L}\\p{N}-])`;
  return new RegExp(pattern, "u").test(cvCasedText);
}

export interface TermOptions {
  /** Every CV string in its own case, joined. A skill that is also an English word ("Go",
   *  "React") is in the CV only if the CV has the same capitalised spelling. Defaults to
   *  `cvText`, which is lower-cased, so then such a skill is never found. */
  cvCasedText?: string;
  /** Check the summary, which may start a sentence with any capitalised word. By default the text
   *  is checked as a highlight: a capitalised word that starts a sentence is a name unless it is
   *  in the CV, ends in "ed", is a résumé verb ("Led", "Managing") or is an ordinary opening
   *  word ("This", "Across"). */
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
  const sentenceStart: WordPosition = options.summary ? "summary-start" : "highlight-start";
  const unknown: string[] = [];
  const chunks = fold(text).trim().split(/\s+/);
  chunks.forEach((chunk, c) => {
    const whole = trimWord(chunk);
    const words = isLexiconEntry(whole) ? [whole] : chunk.split(WORD_BREAK).map(trimWord);
    const startsSentence = c === 0 || endsSentence(chunks[c - 1]);
    words.forEach((word, i) => {
      if (word === "" || unknown.includes(word)) return;
      if (!isTerm(word, i === 0 && startsSentence ? sentenceStart : "inside")) return;
      const known = isAmbiguousSkill(word) ? cvHasExactly(cvCased, word) : cvHas(cvLower, word);
      if (!known) unknown.push(word);
    });
  });
  return unknown;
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

const STORED_FLAG = /^(rewritten|yours|reverted:source|reverted:(number|term):.+)$/;

/** A draft read back from the database. It keeps the flags the server computed (and no others),
 *  so the review screen keeps its badges and the user's own lines stay theirs. */
export function readStoredDraft(value: unknown): TailoredCv | null {
  return readDraft(value, (flags) =>
    Array.isArray(flags)
      ? flags.filter((f): f is string => typeof f === "string" && STORED_FLAG.test(f))
      : [],
  );
}

// ─── Verification ─────────────────────────────────────────────────────────────

const normaliseSpace = (s: string) => s.replace(/\s+/g, " ").trim();

/** What a line's terms are checked against: `cvSearchText(cv)`, and the CV in its own case. */
interface CvTexts {
  lower: string;
  cased: string;
}

/** Rules 3–6 for a line whose source resolved to `sourceText`. */
function checkText(
  text: string,
  source: string,
  sourceText: string,
  cvTexts: CvTexts,
  summary: boolean,
): Line {
  if (text.trim() === "") return { text: sourceText, source, flags: [] };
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
 * summary flagged `reverted:source`; 3. empty → the CV text; 4. a new number → the CV text,
 * `reverted:number:<n>`; 5. an unknown term → the CV text, `reverted:term:<t>`; 6. kept, flagged
 * `rewritten` if it differs from the CV text. The result has one entry per CV job, in CV order.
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
  const number = /^reverted:number:(.+)$/.exec(flag);
  if (number) return `Put back: "${number[1]}" isn't in your original line`;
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
