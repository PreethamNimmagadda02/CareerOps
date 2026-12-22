/**
 * Eligibility facts: the scoring report's `## ELIGIBILITY` section, parsed into
 * six facts, each with the quote that backs it. A quote the job description
 * doesn't contain is dropped, and a `SPONSORSHIP: NO` that loses its evidence
 * falls back to UNKNOWN, so nothing downstream rests on an invented sentence.
 *
 * Pure and dependency-free (apart from the report-section helper): the web
 * dashboard imports this module too.
 */
import { section } from "./evaluation.js";

export interface Fact<T> {
  value: T;
  quote: string | null;
}

export type SponsorshipValue = "yes" | "no" | "unknown";
/** "anywhere", "not_remote", or the countries a remote role is limited to, as written. */
export type RemoteScope = "anywhere" | "not_remote" | string[];

export interface EligibilityFacts {
  sponsorship: Fact<SponsorshipValue>;
  /** [] = NONE */
  workAuthorization: Fact<string[]>;
  /** null = NONE */
  minYears: Fact<number | null>;
  clearance: Fact<boolean>;
  remoteScope: Fact<RemoteScope>;
  /** [] = NONE. Never contains English. */
  languages: Fact<string[]>;
}

type FactKey = keyof EligibilityFacts;

/** The facts as the prompt lists them. This is also the order they're written back in. */
const FACT_ORDER: ReadonlyArray<{ key: FactKey; label: string }> = [
  { key: "sponsorship", label: "SPONSORSHIP" },
  { key: "workAuthorization", label: "WORK_AUTHORIZATION" },
  { key: "minYears", label: "MIN_YEARS" },
  { key: "clearance", label: "CLEARANCE" },
  { key: "remoteScope", label: "REMOTE_SCOPE" },
  { key: "languages", label: "LANGUAGES" },
];

/** One fact line, tolerating bullets, bold keys and a space for the underscore. */
const FACT_LINE =
  /^[\s>*_-]*(SPONSORSHIP|WORK[_ ]AUTHORI[SZ]ATION|MIN[_ ]YEARS|CLEARANCE|REMOTE[_ ]SCOPE|LANGUAGES)[\s*_]*:[\s*_]*(.*)$/i;

/**
 * Where a line's value ends and its quote begins: an em dash, en dash or spaced
 * hyphen that is followed by an opening quote mark or "none". A dash inside the
 * value ("3–5") is followed by neither, so it never splits.
 */
const VALUE_QUOTE_SPLIT = /(?:\s*[—–]|\s+-{1,2}\s)\s*(?=["“'‘]|none\b)/i;

/**
 * The fallback for a quote written without quote marks: the first em or en dash
 * with whitespace on both sides. "3–5" has none, so it never splits here either.
 */
const SPACED_DASH_SPLIT = /\s+[—–]\s+/;

const LIST_SEPARATOR = /\s*(?:[,;/]|\bor\b)\s*/i;
const LANGUAGE_SEPARATOR = /\s*(?:[,;/]|\b(?:or|and)\b)\s*/i;

const NOT_REMOTE_VALUE = /^(?:not[\s_-]*remote|hybrid|on[\s_-]*site|in[\s_-]*office)\b/i;
const MAX_MIN_YEARS = 40;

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
  /\b(?:not|no|unable|cannot|can't|cant|won't|wont|will\s+not|without|only|must|requires?|required|requirement)\b/;

/** A value copied from the prompt's `YES/NO/UNKNOWN` style template: yes, no or unknown, a slash, and another. */
const SLASHED_ECHO = /^(?:yes|no|unknown)\s*\/\s*(?:yes|no|unknown)\b/i;

interface RawLine {
  value: string;
  quote: string | null;
}

// --- quote checking ---------------------------------------------------------

/** Quote-insensitive folding: Unicode form, quote and dash variants, invisible marks, case. */
function fold(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .replace(/[\u200B-\u200D\uFEFF\u00AD*]/g, "")
    .toLowerCase();
}

/** `fold`, then one space around every dash and one space between words. */
function normaliseForQuote(text: string): string {
  return fold(text)
    .replace(/\s*-+\s*/g, " - ")
    .replace(/\s+/g, " ")
    .trim();
}

function foundIn(quote: string, normalisedSource: string): boolean {
  const q = normaliseForQuote(quote).replace(/^["'.,;:!? -]+|["'.,;:!? -]+$/g, "");
  if (q.length < 8 || q.split(" ").length < 2) return false;
  return normalisedSource.includes(q);
}

/**
 * True when `quote` appears in `source`, ignoring case, spacing, smart quotes
 * and dashes. A quote of fewer than 2 words or 8 characters proves nothing and
 * is never found.
 */
export function quoteFound(quote: string, source: string): boolean {
  return foundIn(quote, normaliseForQuote(source));
}

// --- parsing ----------------------------------------------------------------

function trimValue(text: string): string {
  return text
    .replace(/^[\s*]+/, "")
    .replace(/[\s*]+$/, "")
    .replace(/\.$/, "")
    .replace(/[\s*]+$/, "");
}

/** The quote without its quote marks, or null for "none" or nothing. */
function trimQuote(text: string): string | null {
  const quote = text
    .replace(/^[\s*]+|[\s*]+$/g, "")
    .replace(/^["“”'‘’]/, "")
    .replace(/["“”'‘’]\.?$/, "")
    .trim();
  return quote === "" || /^none\.?$/i.test(quote) ? null : quote;
}

/** The fact a line's key names, whatever its case, spelling (-ISE/-IZE) or underscore. */
function factKeyOf(rawKey: string): FactKey {
  const label = rawKey.toUpperCase().replace(" ", "_").replace("AUTHORISATION", "AUTHORIZATION");
  return (FACT_ORDER.find((fact) => fact.label === label) as { key: FactKey }).key;
}

/** A fact line's value and quote, or null for an empty line or a copied template line. */
function readLine(rest: string): RawLine | null {
  const split = VALUE_QUOTE_SPLIT.exec(rest) ?? SPACED_DASH_SPLIT.exec(rest);
  const value = trimValue(split ? rest.slice(0, split.index) : rest);
  // The prompt's template reads `YES | NO | UNKNOWN` and `<number or NONE>`; a copy may use slashes.
  if (value === "" || /[|<]/.test(value) || SLASHED_ECHO.test(value)) return null;
  return { value, quote: split ? trimQuote(rest.slice(split.index + split[0].length)) : null };
}

function isNone(value: string): boolean {
  return /^(?:none|n\/a)$/i.test(value);
}

function readList(value: string, separator: RegExp): string[] {
  if (isNone(value)) return [];
  return value
    .split(separator)
    .map((item) => item.trim())
    .filter((item) => item !== "" && !isNone(item));
}

function readSponsorship(value: string): SponsorshipValue {
  const word = /^(yes|no|unknown)\b/i.exec(value)?.[1];
  return word ? (word.toLowerCase() as SponsorshipValue) : "unknown";
}

function readMinYears(value: string): number | null {
  const match = /\d+(?:\.\d+)?/.exec(value);
  const years = match ? Number(match[0]) : 0;
  return years > 0 && years <= MAX_MIN_YEARS ? years : null;
}

function readRemoteScope(value: string): RemoteScope {
  if (/^anywhere\b/i.test(value)) return "anywhere";
  if (NOT_REMOTE_VALUE.test(value)) return "not_remote";
  const countries = readList(value, LIST_SEPARATOR);
  return countries.length > 0 ? countries : "not_remote";
}

function readLanguages(value: string): string[] {
  return readList(value, LANGUAGE_SEPARATOR).filter((language) => !/^english\b/i.test(language));
}

/**
 * Read the `## ELIGIBILITY` section of a scoring report. Returns null when
 * there is no section or none of its lines is a real fact line. A missing fact
 * gets a quiet default (unknown / none / not remote). Every quote is checked
 * against `jdText`: one that isn't found becomes null, and a `SPONSORSHIP: NO`
 * left without a found quote that is about sponsorship and restricts it
 * becomes UNKNOWN.
 */
export function parseEligibility(report: string, jdText: string): EligibilityFacts | null {
  const body = section(report, "ELIGIBILITY");
  if (body === null) return null;

  // The first real line for each key wins; a copied template line doesn't count.
  const lines: Partial<Record<FactKey, RawLine>> = {};
  for (const line of body.split(/\r?\n/)) {
    const match = FACT_LINE.exec(line);
    if (!match) continue;
    const key = factKeyOf(match[1] as string);
    if (lines[key]) continue;
    const parsed = readLine(match[2] as string);
    if (parsed) lines[key] = parsed;
  }
  if (Object.keys(lines).length === 0) return null;

  const source = normaliseForQuote(jdText);
  const checked = (quote: string | null): string | null =>
    quote !== null && foundIn(quote, source) ? quote : null;
  function fact<T>(key: FactKey, empty: T, read: (value: string) => T): Fact<T> {
    const line = lines[key];
    return line
      ? { value: read(line.value), quote: checked(line.quote) }
      : { value: empty, quote: null };
  }

  const sponsorship = fact<SponsorshipValue>("sponsorship", "unknown", readSponsorship);
  const evidence = sponsorship.quote === null ? null : fold(sponsorship.quote);
  if (
    sponsorship.value === "no" &&
    (evidence === null || !SPONSORSHIP_TOPIC.test(evidence) || !RESTRICTIVE_CUE.test(evidence))
  ) {
    sponsorship.value = "unknown";
    sponsorship.quote = null;
  }

  return {
    sponsorship,
    workAuthorization: fact("workAuthorization", [], (value) => readList(value, LIST_SEPARATOR)),
    minYears: fact("minYears", null, readMinYears),
    clearance: fact("clearance", false, (value) => /^yes\b/i.test(value)),
    remoteScope: fact<RemoteScope>("remoteScope", "not_remote", readRemoteScope),
    languages: fact("languages", [], readLanguages),
  };
}

// --- writing back -----------------------------------------------------------

const ELIGIBILITY_HEADING = /^#{2,3}\s*(?:\*\*)?\s*ELIGIBILITY[^\n]*$/im; // the heading `section` looks for

function listText(items: string[]): string {
  return items.length > 0 ? items.join(", ") : "NONE";
}

function renderFactLines(facts: EligibilityFacts): string[] {
  const values: Record<FactKey, string> = {
    sponsorship: facts.sponsorship.value.toUpperCase(),
    workAuthorization: listText(facts.workAuthorization.value),
    minYears: facts.minYears.value === null ? "NONE" : String(facts.minYears.value),
    clearance: facts.clearance.value ? "YES" : "NO",
    remoteScope: Array.isArray(facts.remoteScope.value)
      ? listText(facts.remoteScope.value)
      : facts.remoteScope.value.toUpperCase(),
    languages: listText(facts.languages.value),
  };
  return FACT_ORDER.map(({ key, label }) => {
    const { quote } = facts[key];
    return `- ${label}: ${values[key]} — ${quote === null ? "none" : `"${quote}"`}`;
  });
}

/**
 * Rewrite the report's `## ELIGIBILITY` section from `facts`, so it holds only
 * quotes that were checked. Everything outside the section is left as it was; a
 * report without the section comes back unchanged.
 */
export function replaceEligibilitySection(report: string, facts: EligibilityFacts): string {
  const body = section(report, "ELIGIBILITY");
  const heading = ELIGIBILITY_HEADING.exec(report);
  if (body === null || heading === null) return report;
  const start = heading.index + heading[0].length;
  const trailing = body.slice(body.trimEnd().length); // keeps the gap before the next heading
  return `${report.slice(0, start)}\n${renderFactLines(facts).join("\n")}${trailing}${report.slice(start + body.length)}`;
}

// --- reading stored facts ---------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function readFact<T>(raw: unknown, isValue: (value: unknown) => value is T): Fact<T> | null {
  if (!isRecord(raw)) return null;
  const { value, quote } = raw;
  if (!isValue(value)) return null;
  if (quote !== null && typeof quote !== "string") return null;
  return { value, quote };
}

const isSponsorshipValue = (v: unknown): v is SponsorshipValue =>
  v === "yes" || v === "no" || v === "unknown";
const isMinYearsValue = (v: unknown): v is number | null =>
  v === null || (typeof v === "number" && Number.isFinite(v));
const isBoolean = (v: unknown): v is boolean => typeof v === "boolean";
const isRemoteScopeValue = (v: unknown): v is RemoteScope =>
  v === "anywhere" || v === "not_remote" || isStringArray(v);

/**
 * Validate facts read back from storage (JSON). Every field's shape is checked;
 * anything that doesn't fit gives null, so a malformed row is never judged.
 */
export function readEligibilityFacts(value: unknown): EligibilityFacts | null {
  if (!isRecord(value)) return null;
  const sponsorship = readFact(value.sponsorship, isSponsorshipValue);
  const workAuthorization = readFact(value.workAuthorization, isStringArray);
  const minYears = readFact(value.minYears, isMinYearsValue);
  const clearance = readFact(value.clearance, isBoolean);
  const remoteScope = readFact(value.remoteScope, isRemoteScopeValue);
  const languages = readFact(value.languages, isStringArray);
  if (!sponsorship || !workAuthorization || !minYears || !clearance || !remoteScope || !languages) {
    return null;
  }
  return { sponsorship, workAuthorization, minYears, clearance, remoteScope, languages };
}
