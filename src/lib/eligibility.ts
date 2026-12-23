/**
 * Eligibility facts: the scoring report's `## ELIGIBILITY` section, parsed into
 * six facts, each with the quote that backs it. A quote the job description
 * doesn't contain is dropped, and a `SPONSORSHIP: NO` that loses its evidence
 * falls back to UNKNOWN, so nothing downstream rests on an invented sentence.
 *
 * The rules at the end read the user's visa status and judge each job's facts
 * ok / check / blocked. "Blocked" only ever rests on a quote that was found in
 * the posting.
 *
 * Pure and dependency-free (apart from the report-section helper and a
 * type-only import). The CLIs use it, and on the web only server-side code
 * imports it; the dashboard's client components use `web/lib/eligibility-sort.ts`.
 */
import { section } from "./evaluation.js";
import { COUNTRY_CODES, countryName } from "./geo/countries.js";
import { REGION_NAMES } from "./geo/regions.js";
import type { Profile } from "./profile-store.js";
import { WORLDWIDE_WORDS } from "./world-words.js";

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

/**
 * What a remote limit's quote talks about when it is about where the work
 * happens. "Based" glued to a hyphen ("cloud-based") doesn't count.
 */
const REMOTE_TOPIC =
  /\b(?:remote\w*|located|locations?|resid\w*|countr(?:y|ies)|on-?site|on site|hybrid|relocat\w*)\b|(?<![\w-])based\b/;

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

/** A number or range of years: "5", "5+", "3-5", "3 to 5 years". */
const YEARS_VALUE =
  /^\d+(?:\.\d+)?\s*\+?(?:\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*\+?)?(?:\s*(?:years?|yrs?))?$/i;

/** Wording only an instruction has: "YES only if …", "languages … the posting requires". */
const INSTRUCTION_WORDING = /\sif\s|the posting/i;

/** Up to 10 entries of up to 6 words each: "US, Canada", "United States of America". */
function isShortList(value: string, separator: RegExp): boolean {
  const items = value
    .split(separator)
    .map((item) => item.trim())
    .filter((item) => item !== "");
  return (
    items.length > 0 && items.length <= 10 && items.every((item) => item.split(/\s+/).length <= 6)
  );
}

/**
 * Whether a value has the shape its key allows. Anything else (a copied "How
 * to choose each value" bullet, a sentence) isn't an answer, and the line is
 * skipped so a later real line can win.
 */
function fitsKey(key: FactKey, value: string): boolean {
  if (INSTRUCTION_WORDING.test(value)) return false;
  switch (key) {
    case "sponsorship":
      return /^(?:yes|no|unknown)$/i.test(value);
    case "clearance":
      return /^(?:yes|no)$/i.test(value);
    case "minYears":
      return isNone(value) || YEARS_VALUE.test(value);
    case "remoteScope":
      return (
        /^anywhere\b/i.test(value) ||
        NOT_REMOTE_VALUE.test(value) ||
        isNone(value) ||
        isShortList(value, LIST_SEPARATOR)
      );
    case "languages":
      return isNone(value) || isShortList(value, LANGUAGE_SEPARATOR);
    case "workAuthorization":
      return isNone(value) || isShortList(value, LIST_SEPARATOR);
  }
}

/**
 * A fact line's value and quote, or null for an empty line, a copied template
 * line, or a value that doesn't fit its key.
 */
function readLine(key: FactKey, rest: string): RawLine | null {
  const split = VALUE_QUOTE_SPLIT.exec(rest) ?? SPACED_DASH_SPLIT.exec(rest);
  const value = trimValue(split ? rest.slice(0, split.index) : rest);
  // The prompt's template reads `YES | NO | UNKNOWN` and `<number or NONE>`; a copy may use slashes.
  if (value === "" || /[|<]/.test(value) || SLASHED_ECHO.test(value)) return null;
  if (!fitsKey(key, value)) return null;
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

/** The required languages; any value naming English ("English", "Fluent English") is left out. */
function readLanguages(value: string): string[] {
  return readList(value, LANGUAGE_SEPARATOR).filter((language) => !/\benglish\b/i.test(language));
}

/**
 * Read the `## ELIGIBILITY` section of a scoring report. Returns null when
 * there is no section or none of its lines is a real fact line. A missing fact
 * gets a quiet default (unknown / none / not remote). Every quote is checked
 * against `jdText`: one that isn't found becomes null, and a `SPONSORSHIP: NO`
 * left without a found quote that is about sponsorship and restricts it
 * (and isn't an equal-opportunity sentence, or work-authorization wording
 * alone) becomes UNKNOWN.
 */
export function parseEligibility(report: string, jdText: string): EligibilityFacts | null {
  const body = section(report, "ELIGIBILITY");
  if (body === null) return null;

  // The first real line for each key wins; a copied template line or instruction bullet doesn't count.
  const lines: Partial<Record<FactKey, RawLine>> = {};
  for (const line of body.split(/\r?\n/)) {
    const match = FACT_LINE.exec(line);
    if (!match) continue;
    const key = factKeyOf(match[1] as string);
    if (lines[key]) continue;
    const parsed = readLine(key, match[2] as string);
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
    (evidence === null ||
      !SPONSORSHIP_TOPIC.test(evidence) ||
      !RESTRICTIVE_CUE.test(evidence) ||
      (EQUAL_OPPORTUNITY.test(evidence) && !NAMES_SPONSORSHIP.test(evidence)) ||
      (WORK_AUTHORIZATION_WORDING.test(evidence) && !BEYOND_WORK_AUTHORIZATION.test(evidence)))
  ) {
    sponsorship.value = "unknown";
    sponsorship.quote = null;
  }

  // A limit to some countries whose found quote isn't about where the work happens isn't stated.
  const remoteScope = fact<RemoteScope>("remoteScope", "not_remote", readRemoteScope);
  if (
    Array.isArray(remoteScope.value) &&
    remoteScope.quote !== null &&
    !isRemoteEvidence(remoteScope.quote, remoteScope.value)
  ) {
    remoteScope.value = "not_remote";
    remoteScope.quote = null;
  }

  return {
    sponsorship,
    workAuthorization: fact("workAuthorization", [], (value) => readList(value, LIST_SEPARATOR)),
    minYears: fact("minYears", null, readMinYears),
    clearance: fact("clearance", false, (value) => /^yes\b/i.test(value)),
    remoteScope,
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

/** The report with the `## ELIGIBILITY` section's body (heading kept) replaced by `rewrite(body)`. */
function rewriteEligibilityBody(report: string, rewrite: (body: string) => string): string {
  const body = section(report, "ELIGIBILITY");
  const heading = ELIGIBILITY_HEADING.exec(report);
  if (body === null || heading === null) return report;
  const start = heading.index + heading[0].length;
  return `${report.slice(0, start)}${rewrite(body)}${report.slice(start + body.length)}`;
}

/**
 * Rewrite the fact lines of the report's `## ELIGIBILITY` section from
 * `facts`, so the section holds only quotes that were checked. The six lines
 * are written where the first fact line was; every other fact line (an
 * unchecked one, a copied template line or bullet) goes, and every line that
 * isn't a fact line stays, a `### SCORE BREAKDOWN` that follows included.
 * Everything outside the section is left as it was; a report without the
 * section comes back unchanged.
 */
export function replaceEligibilitySection(report: string, facts: EligibilityFacts): string {
  return rewriteEligibilityBody(report, (body) => {
    const lines = body.split("\n");
    const isFact = (line: string) => FACT_LINE.test(line.replace(/\r$/, ""));
    const first = lines.findIndex(isFact);
    // A section without fact lines gets the facts first, right under the heading.
    const at = first === -1 ? 1 : first;
    const kept = lines.filter((line, i) => i < at || !isFact(line));
    kept.splice(at, 0, ...renderFactLines(facts));
    return kept.join("\n");
  });
}

/** What the stored report says in place of an eligibility section that couldn't be read. */
export const UNCHECKED_ELIGIBILITY_NOTE =
  "Couldn't check this section against the job posting, so it isn't shown.";

/**
 * The report as it is stored and shown. With facts, the eligibility section is
 * rewritten from them (`replaceEligibilitySection`). Without (the section is
 * there but couldn't be read, e.g. a table), its body becomes one line, so a
 * quote nobody checked is never shown. A report without the section comes back
 * unchanged.
 */
export function reportWithCheckedEligibility(
  report: string,
  facts: EligibilityFacts | null,
): string {
  if (facts) return replaceEligibilitySection(report, facts);
  return rewriteEligibilityBody(report, (body) => {
    const trailing = body.slice(body.trimEnd().length); // keeps the gap before the next heading
    return `\n${UNCHECKED_ELIGIBILITY_NOTE}${trailing}`;
  });
}

/**
 * The posting's facts in one line for the evaluate log, e.g. "sponsorship no
 * (quoted), remote US". It says what the posting says, never how it was judged
 * for the user, so a worker log doesn't reveal whether they need sponsorship.
 */
export function describeEligibilityFacts(facts: EligibilityFacts | null): string {
  if (!facts) return "not stated";
  const { sponsorship, remoteScope, clearance, minYears, languages } = facts;
  const parts = [
    `sponsorship ${sponsorship.value}${sponsorship.quote !== null ? " (quoted)" : ""}`,
  ];
  if (Array.isArray(remoteScope.value)) parts.push(`remote ${remoteScope.value.join(", ")}`);
  else if (remoteScope.value === "anywhere") parts.push("remote anywhere");
  if (clearance.value) parts.push("clearance required");
  if (minYears.value !== null) parts.push(`${minYears.value}+ years`);
  if (languages.value.length > 0) parts.push(`languages ${languages.value.join(", ")}`);
  return parts.join(", ");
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

// --- judging ----------------------------------------------------------------

export type SponsorshipNeed = "needs" | "no_need" | "unknown";
export type EligibilityStatus = "ok" | "check" | "blocked";

export interface EligibilityContext {
  need: SponsorshipNeed;
  /** The user's country as written in their profile; "" when they haven't said. */
  country: string;
}

export interface EligibilityReason {
  kind: "sponsorship" | "remote" | "clearance" | "min_years" | "languages";
  level: "blocked" | "check";
  text: string;
  quote: string | null;
}

export interface EligibilityJudgement {
  status: EligibilityStatus;
  reasons: EligibilityReason[];
}

// Visa-status wording. These run on the text after `normaliseVisaStatus`.
const VISA_TYPE = /\b(?:h1b|opt|cpt|f1|j1|l1)\b/;
/** What a "no" can be about: sponsorship, a visa, or a visa type. */
const VISA_TOPIC = String.raw`(?:sponsor\w*|visas?|h1b|opt|cpt|f1|j1|l1)`;
/**
 * "not a citizen", "not a US citizen or permanent resident", "non-citizen": says
 * nothing about the right to work.
 */
const NOT_A_CITIZEN =
  /\bnot\s+(?:an?\s+)?(?:(?:us|usa|american|united states)\s+)?citizen\w*(?:\s+(?:or|nor)\s+(?:an?\s+)?(?:permanent resident\w*|green card(?: holder)?))?|\bnon\s?citizen\w*/g;
/** "no green card", "don't have a green card", "not a permanent resident". */
const NOT_A_STATUS =
  /\b(?:no|not|without|never|dont|do not|doesnt|does not|havent|have not)\s+(?:(?:an?|any|the|yet|currently|have|has|got|hold)\s+)*(?:green card|permanent resident\w*)/g;
const NOT_AUTHORIZED = /\bnot\s+(?:currently\s+)?(?:authori[sz]ed|eligible)\b/g;
/** A "no" about sponsorship or visas, in either order. Each match is a statement that none is needed. */
const NO_VISA_NEEDED: readonly RegExp[] = [
  // "no sponsorship", "not on a visa", "without H-1B", "don't need sponsorship"
  new RegExp(
    String.raw`\b(?:no|not|without|never|dont|do not|doesnt|does not|wont|will not)\b[^,;]{0,20}\b${VISA_TOPIC}\b`,
    "g",
  ),
  // "sponsorship not required", "visa sponsorship: not needed", "sponsorship isn't necessary"
  new RegExp(
    String.raw`\b${VISA_TOPIC}\b[^,;?]{0,20}\b(?:not|isnt|arent|no longer|never)\s+(?:be\s+)?(?:required|needed|necessary)\b`,
    "g",
  ),
  // "requires sponsorship? no", "visa: no"
  new RegExp(String.raw`\b${VISA_TOPIC}\b[^,;?:]{0,20}[?:]\s*no\b(?!\s+longer)`, "g"),
];
/** Wording that says a visa is needed, including "on a (work) visa". */
const NEEDS_VISA =
  /sponsor|visa required|requires? (?:a )?visa|needs? (?:a )?visa|\bon (?:(?:an?|my) )?(?:[a-z0-9]+ ){0,2}visa\b/;
/** Wording that says the right to work is already held. */
const HAS_RIGHT_TO_WORK = /green card|permanent resident|\bauthori[sz]ed|\beligible to work/;
/** Citizenship that is plainly American: "US citizen", "American citizenship", "citizen of the US". */
const US_CITIZEN =
  /\b(?:us|usa|united states|american)\s+citizen(?:ship)?\b|\bcitizen(?:ship)? of (?:the )?(?:us|usa|united states)\b/;
/** A pending application: "H1B, green card in process" still needs sponsorship today. */
const IN_PROCESS = /\b(?:in process|processing|pending|applied|waiting)\b/;
/** A TN visa, named as one: "TN visa", "TN status", "on TN". "Nashville, TN" is a US state. */
const TN_VISA = /\btn\s+(?:visa|status|holder)\b|\bon\s+(?:an?\s+)?tn\b/;
/**
 * A negation or an empty answer left over once the recognised phrases are
 * gone: "sponsorship not currently required", "Sponsorship: N/A", "Requires
 * sponsorship - No", "Need visa sponsorship? N". Next to sponsor or visa
 * wording, it makes the text unclear.
 */
const NEGATION_OR_EMPTY =
  /\b(?:no|not|none|n\/a|never|nor|false|isnt|dont|doesnt|wont|without|n)\b/;

/** Lower-case; delete dots, hyphens and apostrophes ("u.s." is "us", "don't" is "dont"); collapse spaces. */
function normaliseVisaStatus(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.\-\u2010-\u2015\u2212'‘’`´]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** `text` without the parts `pattern` matches, and whether any matched. */
function without(text: string, pattern: RegExp): { text: string; found: boolean } {
  let found = false;
  const rest = text.replace(pattern, () => {
    found = true;
    return " ";
  });
  return { text: rest, found };
}

/**
 * Read whether the user needs visa sponsorship from the free text of their visa
 * status. Each part of the text that says something is a signal: a visa type,
 * "sponsor", "on a work visa" or "not authorized" say the user needs it; a
 * green card, permanent residence, "authorized to work", US citizenship, or a
 * "no" about sponsorship or visas ("sponsorship not required") say they don't.
 * Only one kind of signal gives "needs" or "no_need". Both kinds, or neither,
 * give "unknown", which never blocks, except that a visa type next to a pending
 * application ("H1B, green card in process") still needs sponsorship. A negated
 * citizenship or status ("not a US citizen", "no green card") is no signal at
 * all, and "Indian citizen" says nothing about the right to work in the US.
 *
 * It fails safe: a "needs" that rests only on sponsor or visa wording is
 * "unknown" when the text still holds a negation or an empty answer ("no",
 * "not", "N/A", "false", a lone "N"), as in "Sponsorship not currently
 * required". A named visa type ("F-1", "H-1B", "TN visa") or "not authorized"
 * still says "needs".
 */
export function sponsorshipNeed(visaStatus: string): SponsorshipNeed {
  let text = normaliseVisaStatus(visaStatus);
  if (text === "") return "unknown";
  const inProcess = IN_PROCESS.test(text);

  text = without(text, NOT_A_CITIZEN).text;
  text = without(text, NOT_A_STATUS).text;
  const notAuthorized = without(text, NOT_AUTHORIZED);
  text = notAuthorized.text;
  let noneNeeded = false;
  for (const pattern of NO_VISA_NEEDED) {
    const removed = without(text, pattern);
    text = removed.text;
    noneNeeded ||= removed.found;
  }

  const hasVisaType = VISA_TYPE.test(text);
  const needs = notAuthorized.found || hasVisaType || NEEDS_VISA.test(text);
  const onlyVisaWording = !notAuthorized.found && !hasVisaType && !TN_VISA.test(text);
  if (needs && onlyVisaWording && NEGATION_OR_EMPTY.test(text)) return "unknown";
  const bare = text.replace(/[^a-z0-9 ]/g, "").trim();
  const noNeed =
    noneNeeded ||
    HAS_RIGHT_TO_WORK.test(text) ||
    US_CITIZEN.test(text) ||
    bare === "citizen" ||
    bare === "citizenship";

  if (needs && noNeed) return hasVisaType && inProcess ? "needs" : "unknown";
  if (needs) return "needs";
  return noNeed ? "no_need" : "unknown";
}

const COUNTRY_ALIASES: ReadonlyMap<string, string> = new Map([
  ...["united states of america", "united states", "u s a", "u s", "usa", "america", "us"].map(
    (phrase): [string, string] => [phrase, "us"],
  ),
  ...[
    "united kingdom",
    "great britain",
    "britain",
    "england",
    "scotland",
    "wales",
    "northern ireland",
    "gb",
    "uk",
  ].map((phrase): [string, string] => [phrase, "uk"]),
  ...["united arab emirates", "uae"].map((phrase): [string, string] => [phrase, "ae"]),
]);

/** Words a posting or a profile puts around a country name. They say nothing about which country. */
const COUNTRY_NOISE: ReadonlySet<string> = new Set([
  "only",
  "based",
  "remote",
  "resident",
  "residents",
  "within",
  "in",
  "the",
]);

/**
 * Areas, not countries ("EMEA", "Latin America", "Anywhere"), as `cleanCountryText` writes them.
 * A remote limit to one of these is never a reason to block. The names come from the shared
 * region and worldwide-word tables; a name that cleans to nothing is dropped.
 */
const REGION_PHRASES: ReadonlySet<string> = new Set(
  [...REGION_NAMES, ...WORLDWIDE_WORDS].map(cleanCountryText).filter(Boolean),
);

/** The longest phrase first, so "united states of america" isn't read as "united states". */
function phraseAlternatives(phrases: Iterable<string>): string {
  return [...phrases].sort((a, b) => b.length - a.length).join("|");
}

/**
 * One piece of a country name: a region phrase (group 1), an alias phrase
 * (group 2), or any other word. Regions are tried first, so "North America" is
 * one region and never the "america" alias.
 */
const COUNTRY_PIECE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(${phraseAlternatives(REGION_PHRASES)})|(${phraseAlternatives(COUNTRY_ALIASES.keys())}))(?![\\p{L}\\p{N}])|[\\p{L}\\p{N}]+`,
  "gu",
);

interface CountryName {
  /** Canonical keys and the other words left once the noise is dropped. */
  tokens: string[];
  /** The name holds a region such as "EMEA" or "Latin America". */
  region: boolean;
}

/**
 * A country as written, cleaned up: drop accents ("México" is "mexico"),
 * lower-case, drop dots and apostrophes, and turn every other non-letter
 * (commas, slashes, brackets, hyphens) into a space.
 */
function cleanCountryText(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[.'‘’`´]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Break a country as written into comparable tokens. Clean it up
 * (`cleanCountryText`), map alias phrases to one key ("USA", "U.S." and
 * "United States of America" are all "us"), and drop the noise words.
 * "USA-based" and "United States (remote)" both come out as just "us".
 */
function readCountryName(name: string): CountryName {
  const text = cleanCountryText(name);
  const tokens = new Set<string>();
  let region = false;
  for (const match of text.matchAll(COUNTRY_PIECE)) {
    const [piece, regionPhrase, alias] = match;
    if (regionPhrase !== undefined) {
      tokens.add(regionPhrase);
      region = true;
    } else if (alias !== undefined) {
      tokens.add(COUNTRY_ALIASES.get(alias) ?? alias);
    } else if (piece !== undefined && !COUNTRY_NOISE.has(piece)) {
      tokens.add(piece);
    }
  }
  return { tokens: [...tokens], region };
}

/**
 * True when a remote limit's quote is about where the work happens: it uses
 * remote, location or residence wording, or names one of the listed places.
 * The pronoun "us" never names the US; only "US" or "U.S." do.
 *
 * A region phrase reads as one token, so "Australia and New Zealand" holds
 * neither "australia" nor "new zealand". A place is therefore also found as one
 * of the items such a phrase lists ("australia", "new zealand"), but never as a
 * word inside a longer name: "America" isn't in "North America", nor "Ireland"
 * in "Northern Ireland".
 */
function isRemoteEvidence(quote: string, places: string[]): boolean {
  if (REMOTE_TOPIC.test(fold(quote))) return true;
  const written = quote.replace(/\bus\b/g, " ");
  const named = readCountryName(written).tokens;
  const listed = new Set(
    named.filter((token) => REGION_PHRASES.has(token)).flatMap((phrase) => phrase.split(" and ")),
  );
  return places.some((place) => {
    const placeWords = countryWords(place);
    return (
      readCountryName(place).tokens.some((token) => named.includes(token)) ||
      (placeWords !== "" && listed.has(placeWords))
    );
  });
}

/** Time zones, which are not countries: "US time zones", "EST", "UTC+1", "PST hours". */
const TIME_ZONE = /\b(?:time\s*zones?|timezones?|est|pst|cet|ist|gmt|utc|hours?)\b/i;

/** What a profile's country field holds when the user has no country to give. */
const NO_COUNTRY: ReadonlySet<string> = new Set([
  "na",
  "none",
  "other",
  "unknown",
  "anywhere",
  "worldwide",
  "global",
]);

/**
 * Placeholder words. A profile country holding any of them ("Not specified",
 * "TBD", "Anywhere in the world") names no country, so it counts as empty.
 */
const PLACEHOLDER_COUNTRY =
  /(?:^| )(?:not|tbd|unspecified|specified|applicable|n a|none|world|earth|anywhere|global|remote)(?= |$)/;

/**
 * The user's country as tokens; none when the field holds a placeholder word
 * or nothing but "Other", "Unknown", "Worldwide" and the like.
 */
function userCountryTokens(country: string): string[] {
  if (PLACEHOLDER_COUNTRY.test(cleanCountryText(country))) return [];
  const { tokens } = readCountryName(country);
  return tokens.every((token) => NO_COUNTRY.has(token)) ? [] : tokens;
}

/** A country as `cleanCountryText` writes it, without the noise words: "the United States (remote)" is "united states". */
function countryWords(name: string): string {
  return cleanCountryText(name)
    .split(" ")
    .filter((word) => word !== "" && !COUNTRY_NOISE.has(word))
    .join(" ");
}

let knownCountries: ReadonlySet<string> | null = null;

/**
 * Every country name as `countryWords` writes it: the English name of each
 * code in `COUNTRY_CODES` (also with "&" as "and" and without a bracketed
 * part, so "Bosnia and Herzegovina" and "Myanmar" count), plus the aliases.
 */
function knownCountryNames(): ReadonlySet<string> {
  if (knownCountries) return knownCountries;
  const names = new Set<string>(COUNTRY_ALIASES.keys());
  for (const code of COUNTRY_CODES) {
    const name = countryName(code);
    if (name === code) continue;
    for (const variant of [name, name.replace(/&/g, "and"), name.replace(/\([^)]*\)/g, "")]) {
      names.add(countryWords(variant));
    }
  }
  knownCountries = names;
  return names;
}

/**
 * True when the user's country, cleaned up, is exactly one known country name
 * or alias. "India", "USA" and "the UK" are; "California", "Bay Area" and
 * "San Francisco, CA" aren't, and neither is "United States, California".
 */
function isRecognisedCountry(country: string): boolean {
  return knownCountryNames().has(countryWords(country));
}

/** A country name as one comparable key: "USA", "U.S." and "United States of America" are all "us". */
export function countryKey(name: string): string {
  return readCountryName(name).tokens.join(" ");
}

/** "US", "US or Canada", "US, Canada or Mexico". */
function orList(items: string[]): string {
  if (items.length <= 2) return items.join(" or ");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

/**
 * The reason a remote role limited to some countries doesn't fit the user, or
 * null when it fits (or isn't limited). An entry fits when it shares a name part
 * with the user's country ("US only" fits "United States, California"). It
 * blocks only when the user needs sponsorship, their country is a recognised
 * country (not empty, not a placeholder, not a city or state), every entry is a
 * real country (no region, no time zone, nothing left but filler), and the
 * limit's quote was found in the posting; otherwise the user is asked to check.
 */
function remoteReason(scope: Fact<RemoteScope>, ctx: EligibilityContext): EligibilityReason | null {
  const countries = scope.value;
  if (!Array.isArray(countries) || countries.length === 0) return null;
  const entries = countries.map(readCountryName);
  const user = userCountryTokens(ctx.country);
  if (entries.some((entry) => entry.tokens.some((token) => user.includes(token)))) return null;
  // An entry with nothing left but filler ("Remote"), or naming a time zone, counts like a region.
  const onlyCountries = entries.every(
    (entry, i) =>
      entry.tokens.length > 0 && !entry.region && !TIME_ZONE.test(countries[i] as string),
  );
  const blocked =
    ctx.need === "needs" &&
    user.length > 0 &&
    isRecognisedCountry(ctx.country) &&
    onlyCountries &&
    scope.quote !== null;
  const shown = countries.map((country) => country.trim().replace(/\s+only$/i, ""));
  return {
    kind: "remote",
    level: blocked ? "blocked" : "check",
    text: `Remote, ${orList(shown)} only`,
    quote: scope.quote,
  };
}

/**
 * Judge a job's facts for one user. The user needs sponsorship and the posting
 * can't give it (with a quote), or a remote role is limited away from them: blocked.
 * A clearance, a minimum number of years, a language, or sponsorship the posting
 * doesn't mention: check. Otherwise ok. Blocked reasons come first.
 *
 * Nothing blocks without a quote, and nothing blocks when the user's need isn't
 * known. A posting that can't sponsor, read for a user whose need isn't known,
 * is a "check": calling it ok would reassure someone it may not suit.
 */
export function judgeEligibility(
  facts: EligibilityFacts,
  ctx: EligibilityContext,
): EligibilityJudgement {
  const reasons: EligibilityReason[] = [];
  const { sponsorship } = facts;
  // A stored "no" without a quote is as good as unknown.
  const cannotSponsor = sponsorship.value === "no" && sponsorship.quote !== null;

  if (cannotSponsor && ctx.need === "needs") {
    reasons.push({
      kind: "sponsorship",
      level: "blocked",
      text: "Can't sponsor visas",
      quote: sponsorship.quote,
    });
  }

  const remote = remoteReason(facts.remoteScope, ctx);
  if (remote) reasons.push(remote);

  if (cannotSponsor && ctx.need === "unknown") {
    reasons.push({
      kind: "sponsorship",
      level: "check",
      text: "Can't sponsor visas",
      quote: sponsorship.quote,
    });
  } else if (ctx.need === "needs" && sponsorship.value !== "yes" && !cannotSponsor) {
    reasons.push({
      kind: "sponsorship",
      level: "check",
      text: "Doesn't say whether it sponsors visas",
      quote: null,
    });
  }

  if (facts.clearance.value) {
    reasons.push({
      kind: "clearance",
      level: "check",
      text: "Needs a security clearance",
      quote: facts.clearance.quote,
    });
  }
  const years = facts.minYears.value;
  if (years !== null && years > 0) {
    reasons.push({
      kind: "min_years",
      level: "check",
      text: `Asks for ${years}+ years`,
      quote: facts.minYears.quote,
    });
  }
  if (facts.languages.value.length > 0) {
    reasons.push({
      kind: "languages",
      level: "check",
      text: `Needs ${facts.languages.value.join(" and ")}`,
      quote: facts.languages.quote,
    });
  }

  const ordered = [
    ...reasons.filter((reason) => reason.level === "blocked"),
    ...reasons.filter((reason) => reason.level === "check"),
  ];
  const status = ordered.some((reason) => reason.level === "blocked")
    ? "blocked"
    : ordered.length > 0
      ? "check"
      : "ok";
  return { status, reasons: ordered };
}

function profileText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * What the rules need to know about the user: whether they need sponsorship
 * (from `location.visa_status`, else `matching.visa_status`) and their country.
 * No profile, or a profile that says nothing, gives an unknown need.
 */
export function eligibilityContext(profile: Profile | null): EligibilityContext {
  if (!profile) return { need: "unknown", country: "" };
  const visaStatus =
    profileText(profile.location?.visa_status) || profileText(profile.matching?.visa_status);
  return { need: sponsorshipNeed(visaStatus), country: profileText(profile.location?.country) };
}
