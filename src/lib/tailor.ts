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
import { COMMON_TERMS, KNOWN_SKILLS } from "./skill-lexicon.js";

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

/** Every string in the CV, lower-cased and joined with "\n": what a term must appear in. */
export function cvSearchText(cv: CV): string {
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
  return parts
    .filter((part) => typeof part === "string")
    .join("\n")
    .toLowerCase();
}

// ─── Detectors ────────────────────────────────────────────────────────────────

const NUMBER_RE = /(?<![A-Za-z])\d+(?:[.,]\d+)*/g; // "EC2", "Q3", "b2b" are not numbers
const numbersIn = (s: string) =>
  new Set((s.match(NUMBER_RE) ?? []).map((n) => n.replace(/,/g, "")));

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
const numberWordsIn = (s: string) =>
  new Set((s.match(NUMBER_WORD_RE) ?? []).map((w) => w.toLowerCase()));

/**
 * Numbers in `text` that `sourceText` doesn't have, in order of appearance: digits (without
 * thousands separators) and lower-cased number words. A digit number is known if the source has
 * it as digits or as a number word; a number word is known if the source has the same word or
 * its digits.
 */
export function findNewNumbers(text: string, sourceText: string): string[] {
  const sourceDigits = numbersIn(sourceText);
  const sourceWords = numberWordsIn(sourceText);
  const sourceNumbers = new Set(sourceDigits);
  for (const word of sourceWords) {
    const digits = NUMBER_WORD_DIGITS.get(word);
    if (digits !== undefined) sourceNumbers.add(digits);
  }

  const found: { at: number; value: string }[] = [];
  for (const match of text.matchAll(NUMBER_RE)) {
    const value = match[0].replace(/,/g, "");
    if (!sourceNumbers.has(value)) found.push({ at: match.index, value });
  }
  for (const match of text.matchAll(NUMBER_WORD_RE)) {
    const value = match[0].toLowerCase();
    const digits = NUMBER_WORD_DIGITS.get(value);
    const known = sourceWords.has(value) || (digits !== undefined && sourceDigits.has(digits));
    if (!known) found.push({ at: match.index, value });
  }
  return [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.value))];
}

const LEAD = /^[("'“‘[]+/;
const TRAIL = /[)"'”’\],.;:!?]+$/;
const SENTENCE_END = /[.!?:;]$/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether a word names something (a tool, a product, a company) rather than being plain English. */
function isTerm(word: string, sentenceStart: boolean): boolean {
  if (word.length < 2 || /^[\d$€£]/.test(word)) return false;
  const lower = word.toLowerCase();
  if (COMMON_TERMS.has(lower)) return false;
  if (KNOWN_SKILLS.has(lower)) return true;
  if (/[A-Z]/.test(word.slice(1))) return true; // PostgreSQL, AWS, iOS
  if (/\d/.test(word) || /[+#]/.test(word) || /[a-z]\.[a-z]{2,}/i.test(word)) return true; // EC2, C++, Node.js
  return !sentenceStart && /^[A-Z]/.test(word); // "Kafka" mid-sentence; not "Led" first
}

/** Whole word, case-insensitive, give or take a plural "s". */
function cvHas(cvText: string, word: string): boolean {
  const w = word.toLowerCase();
  const forms = [w, w + "s", ...(w.length > 3 && w.endsWith("s") ? [w.slice(0, -1)] : [])];
  return forms.some((f) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(f)}($|[^a-z0-9])`).test(cvText));
}

/** Names and known skills in `text` that appear nowhere in the CV, de-duplicated, in order. */
export function findUnknownTerms(text: string, cvText: string): string[] {
  const unknown: string[] = [];
  const chunks = text.trim().split(/\s+/);
  chunks.forEach((chunk, c) => {
    const bare = chunk
      .replace(LEAD, "")
      .replace(TRAIL, "")
      .replace(/['’]s$/, "");
    const words = KNOWN_SKILLS.has(bare.toLowerCase()) ? [bare] : bare.split(/[/\u2013\u2014-]/);
    const startsSentence = c === 0 || SENTENCE_END.test(chunks[c - 1]);
    words.forEach((word, i) => {
      if (unknown.includes(word)) return;
      if (isTerm(word, i === 0 && startsSentence) && !cvHas(cvText, word)) unknown.push(word);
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

/** Rules 3–6 for a line whose source resolved to `sourceText`. */
function checkText(text: string, source: string, sourceText: string, cvText: string): Line {
  if (text.trim() === "") return { text: sourceText, source, flags: [] };
  const newNumber = findNewNumbers(text, sourceText)[0];
  if (newNumber !== undefined) {
    return { text: sourceText, source, flags: [`reverted:number:${newNumber}`] };
  }
  const unknownTerm = findUnknownTerms(text, cvText)[0];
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

function verifySummary(summary: Line, cv: CV, cvText: string): Line {
  if (isYours(summary)) return copyLine(summary);
  const sourceText = resolveSource(cv, "summary");
  if (sourceText === null) return { text: "", source: "summary", flags: [] };
  if (summary.source !== "summary") {
    return { text: sourceText, source: "summary", flags: ["reverted:source"] };
  }
  return checkText(summary.text, "summary", sourceText, cvText);
}

/** A highlight checked against its entry's CV job, or null to drop it. */
function verifyHighlight(line: Line, entry: number, cv: CV, cvText: string): Line | null {
  if (isYours(line)) return copyLine(line);
  const at = parseHighlightPath(line.source);
  const sourceText = resolveSource(cv, line.source);
  if (!at || at.entry !== entry || sourceText === null) return null;
  return checkText(line.text, line.source, sourceText, cvText);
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
  const cvText = cvSearchText(cv);

  const linesByJob = new Map<number, Line[]>();
  for (const entry of draft.experience) {
    if (cv.experience[entry.source] === undefined || linesByJob.has(entry.source)) continue;
    const seen = new Set<string>();
    const lines: Line[] = [];
    for (const line of entry.highlights) {
      if (seen.has(line.source)) continue;
      seen.add(line.source);
      const checked = verifyHighlight(line, entry.source, cv, cvText);
      if (checked) lines.push(checked);
    }
    linesByJob.set(entry.source, lines);
  }

  return {
    summary: verifySummary(draft.summary, cv, cvText),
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
