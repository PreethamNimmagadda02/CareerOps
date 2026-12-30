/**
 * Eligibility facts: the scoring report's `## ELIGIBILITY` section, parsed into
 * six facts, each with the quote that backs it. A quote the job description
 * doesn't contain is dropped, and a `SPONSORSHIP: NO` that loses its evidence
 * falls back to UNKNOWN, so nothing downstream rests on an invented sentence.
 *
 * The rules at the end judge each job's facts ok / check / blocked for one user:
 * where they can work and where they live, against where the job is. "Blocked"
 * only ever rests on a quote that was found in the posting, and never on what
 * isn't known.
 *
 * Pure and synchronous: it reads places through `geo/` and the profile through
 * `work-rights.ts`, with no I/O. The CLIs use it. On the web, server-side code
 * imports it; the dashboard's client components use `web/lib/eligibility-sort.ts`,
 * and the profile's languages field splits a typed list with `geo/languages.ts`'s
 * `languageItems`, as the judge does, so no client component imports this file.
 */
import type { CV } from "./cv-store.js";
import { section } from "./evaluation.js";
import {
  COUNTRY_CODES,
  COUNTRY_NAME_ALIASES,
  countryFromName,
  countryName,
  demonymCountry,
} from "./geo/countries.js";
import {
  countrySentenceForms,
  longerCountryNames,
  mayNamePlace,
  namesPlace,
  type PlaceText,
  placeText,
} from "./geo/country-forms.js";
import { foldTextKeepingCase, nameKey, unicodeWordPattern } from "./geo/fold.js";
import { sovereignOf } from "./geo/free-movement.js";
import {
  BRACKETED_NOTE,
  isNone,
  LANGUAGE_LEVEL_WORDS,
  LANGUAGE_SEPARATOR,
  languageCode,
  languageItems,
  languageKey,
  listItems,
  orList,
} from "./geo/languages.js";
import { placeInfo, type PlaceInfo, unpinnedCountries } from "./geo/places.js";
import { mentionedRegions, mentionsRegion, REGIONS, regionMembers } from "./geo/regions.js";
import { yearsWorked } from "./job-fit.js";
import type { Profile } from "./profile-store.js";
import {
  foundIn,
  joinBrokenWords,
  normaliseForQuote,
  refusesSponsorship,
} from "./quote-evidence.js";
import { fold, hasEnglishWords, isInAnotherLanguage } from "./text-language.js";
import { homeCountries, type SponsorshipNeed, type WorkRights, workRights } from "./work-rights.js";
import { setupsOf, type WorkSetup } from "./work-setups.js";
import {
  EXCLUSION_CUE_WORDS,
  EXCLUSION_WORDS,
  LANGUAGE_VARIANT_WORDS,
  REMOTE_WORDS,
  TIME_ZONE_CODES,
  TIME_ZONE_WORDS,
  WORLDWIDE_WORDS,
} from "./world-words.js";

export type { SponsorshipNeed } from "./work-rights.js";
export { quoteFound } from "./quote-evidence.js";

export interface Fact<T> {
  value: T;
  quote: string | null;
}

export type SponsorshipValue = "yes" | "no" | "unknown";
/** "anywhere", "not_remote", or the countries a remote role is limited to, as written. */
export type RemoteScope = "anywhere" | "not_remote" | string[];

/**
 * `unread`: the posting holds the quote, but in words that couldn't be matched to the listed
 * places, so the limit is known and its countries aren't. Such a fact has no quote.
 */
export interface RemoteScopeFact extends Fact<RemoteScope> {
  unread?: true;
}

export interface EligibilityFacts {
  sponsorship: Fact<SponsorshipValue>;
  /** [] = NONE */
  workAuthorization: Fact<string[]>;
  /** null = NONE */
  minYears: Fact<number | null>;
  clearance: Fact<boolean>;
  remoteScope: RemoteScopeFact;
  /**
   * [] = NONE. Every language the posting requires, English included, as written. Facts stored
   * before English was kept never contain it.
   */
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
/** A bracket left open at the end of a language's name ("German (B2"), and what follows it. */
const OPEN_NOTE = /\s*[([（][^)\]）]*$/u;

const NOT_REMOTE_VALUE = /^(?:not[\s_-]*remote|hybrid|on[\s_-]*site|in[\s_-]*office)\b/i;
const MAX_MIN_YEARS = 40;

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

let slashedWordPattern: RegExp | undefined;

/**
 * ANYWHERE, NOT_REMOTE, or the places listed. An exclusion stays one entry with the places it
 * takes out (`exclusionGroups`), cut from the value as written: "Worldwide except US, Canada"
 * never lists Canada as a place the role is limited to, while "US except Alaska and Hawaii,
 * Canada" still does. An exclusion word written with a separator ("w/o", "n/a") is never split.
 */
function readRemoteScope(value: string): RemoteScope {
  if (/^anywhere\b/i.test(value)) return "anywhere";
  if (NOT_REMOTE_VALUE.test(value)) return "not_remote";
  slashedWordPattern ??= new RegExp(
    unicodeWordPattern(
      [...EXCLUSION_CUE_WORDS.before, ...EXCLUSION_CUE_WORDS.after].filter((word) =>
        LIST_SEPARATOR.test(word),
      ),
    ).source,
    "giu",
  );
  const items = listItems(value, LIST_SEPARATOR, slashedWordPattern);
  const entries = exclusionGroups(items.map((item) => item.text)).map((group) =>
    value.slice(items[group[0] as number]?.from, items[group[group.length - 1] as number]?.to),
  );
  return entries.length > 0 ? entries : "not_remote";
}

/**
 * The required languages as written, English included: "Fluent English, German" is both. A note
 * in brackets stays with its language (`languageItems`).
 */
function readLanguages(value: string): string[] {
  return languageItems(value);
}

/**
 * The remote limit, checked against its quote. A limit to some countries whose found quote isn't
 * about where the work happens isn't stated, so the role isn't remote. When that quote is in
 * another language, or may name a listed place in one ("Vain Suomi"), it may state the limit in
 * words the app doesn't know: the limit stays, marked `unread` and without its quote, so it can ask
 * the user to check but never blocks. An exclusion kept whole is checked by the places it lists, as
 * a split list would be.
 */
function checkedRemoteScope({ value, quote }: Fact<RemoteScope>): RemoteScopeFact {
  if (!Array.isArray(value) || quote === null) return { value, quote };
  const places = value.flatMap((entry) => readList(entry, LIST_SEPARATOR));
  if (isRemoteEvidence(quote, places)) return { value, quote };
  if (isInAnotherLanguage(quote) || mayNameListedPlace(quote, places)) {
    return { value, quote: null, unread: true };
  }
  return { value: "not_remote", quote: null };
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
  if (
    sponsorship.value === "no" &&
    (sponsorship.quote === null || !refusesSponsorship(sponsorship.quote))
  ) {
    sponsorship.value = "unknown";
    sponsorship.quote = null;
  }

  return {
    sponsorship,
    workAuthorization: fact("workAuthorization", [], (value) => readList(value, LIST_SEPARATOR)),
    minYears: fact("minYears", null, readMinYears),
    clearance: fact("clearance", false, (value) => /^yes\b/i.test(value)),
    remoteScope: checkedRemoteScope(
      fact<RemoteScope>("remoteScope", "not_remote", readRemoteScope),
    ),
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
  const isUnread = isRecord(value.remoteScope) && value.remoteScope.unread === true;
  return {
    sponsorship,
    workAuthorization,
    minYears,
    clearance,
    remoteScope: isUnread ? { ...remoteScope, unread: true } : remoteScope,
    languages,
  };
}

// --- where a job is ---------------------------------------------------------

export interface JobPlaces {
  /** Every country the job's location or remote limit names or implies, regions included. */
  countries: string[];
  /** Countries named outright or through a city or subdivision, never only through a region; in written order. */
  pinned: string[];
  /** The role is remote with no limit (REMOTE_SCOPE ANYWHERE, or a location reading remote-anywhere that names no country). */
  anywhere: boolean;
}

export interface JobNeed {
  need: SponsorshipNeed;
  /**
   * Whose employer sponsor data to show when the need is "needs": a pinned country the user lives
   * in, else the first pinned country, else the user's first home country; else null.
   */
  country: string | null;
}

/**
 * What one location or remote-limit entry says: its countries, those it pins, and those it reads
 * only as a guess (`unpinnedCountries`: "Tamuning (GU)"), never through a region. A time-zone
 * entry has no countries, only `zoned`: those it is written with ("US time zones": US). `open`
 * holds the countries the work can be done from: all of `countries`, less the members of a region
 * that holds a place the entry pins. Such a region is the area the office is in ("Singapore (APAC)"
 * is Singapore), unless it is a remote option ("Paris, France or Remote (EU)"). Any other region is
 * one more place ("US, EMEA").
 */
interface Places {
  countries: readonly string[];
  pinned: readonly string[];
  unpinned: readonly string[];
  zoned: readonly string[];
  open: readonly string[];
}

const NO_PLACES: Places = { countries: [], pinned: [], unpinned: [], zoned: [], open: [] };

/** Where a location splits into segments: ";", "|", ",", brackets, "/", line breaks and a spaced dash. */
const PLACE_SEGMENT_BREAK = /[;|,()[\]/\n\r]|\s[-–—]\s/gu;
/** A run of letters or digits: the words a remote-limit entry is written in. */
const ENTRY_WORD = /[\p{L}\p{N}]+/gu;

/** Words a remote-limit entry puts around its place ("US only", "based in the UK"): they name nothing. */
const ENTRY_FILLER_WORDS: readonly string[] = [
  "only",
  "based",
  "remote",
  "residents",
  "within",
  "in",
  "the",
];

let timeZoneCodeSet: ReadonlySet<string> | undefined;

/** A segment that names only a region: a whole region ("NA", "Europe") or one mentioned in it ("EMEA hub"). */
function isRegionSegment(segment: string): boolean {
  return segment.trim() !== "" && (regionMembers(segment) !== null || mentionsRegion(segment));
}

/**
 * The location with every segment that names a region blanked out, so what is left names only the
 * places the job is pinned to. Blanking keeps the separators, so a town and its state code still
 * read together ("Indianapolis, IN" is never India).
 */
function withoutRegionSegments(text: string): string {
  let kept = "";
  let from = 0;
  let changed = false;
  const keep = (segment: string): void => {
    if (isRegionSegment(segment)) {
      kept += " ".repeat(segment.length);
      changed = true;
    } else {
      kept += segment;
    }
  };
  for (const match of text.matchAll(PLACE_SEGMENT_BREAK)) {
    keep(text.slice(from, match.index));
    kept += match[0];
    from = match.index + match[0].length;
  }
  keep(text.slice(from));
  return changed ? kept : text;
}

/** Any dash (`\p{Pd}`: hyphens, en and em dashes, the non-breaking hyphen…) or the minus sign. */
const ANY_DASH = /[\p{Pd}\u2212]/gu;

/**
 * Exclusion wording `placeInfo` doesn't read itself, before a place: "non-US", "Non–USA", "ex-US",
 * "ex. UK", "not Brazil", "not available in Germany". Any dash counts as the hyphen.
 */
const NEGATED_PLACE =
  /\b(?:non(?:[\p{Pd}\u2212]|\s+)|ex(?:[\p{Pd}\u2212]|\.\s*)|not\s+(?:(?:available|open|eligible)\s+)?(?:(?:in|to|for)\s+)?)/giu;
/** "no" before a code in capitals ("Remote (no US)"); never before a name, as "no Brasil" is Portuguese for "in Brazil". */
const NO_BEFORE_CODE = /\b[Nn]o\s+(?=[A-Z]{2,3}\b)/gu;

/** The most words a place right after a negation is tried with ("Saint Vincent and the Grenadines"). */
const MAX_NEGATED_PLACE_WORDS = 6;
/** How far after a negation its place is looked for, so a long text is read in linear time. */
const NEGATED_PLACE_REACH = 200;

/** Words that may sit between a negation and its place: "not the UK", "not open to residents of the US". */
const NEGATED_PLACE_LEAD_WORDS: readonly string[] = [
  "the",
  "residents",
  "resident",
  "candidates",
  "applicants",
  "people",
  "based",
  "of",
  "in",
  "from",
];

/**
 * True when a place starts at the text's first word, once `NEGATED_PLACE_LEAD_WORDS` are skipped:
 * "US", "the UK", "New Zealand", "Brazil applicants", "residents of the US". Not when it starts
 * later: "profit in Austin", "remote US", "possible in Berlin". The shortest run of leading words
 * that reads a country must need its first word.
 */
function startsWithPlace(text: string): boolean {
  const all = text.split(/\s+/).filter((word) => word !== "");
  let first = 0;
  while (first < all.length && NEGATED_PLACE_LEAD_WORDS.includes(all[first]?.toLowerCase() ?? "")) {
    first += 1;
  }
  const words = all.slice(first);
  for (let length = 1; length <= Math.min(words.length, MAX_NEGATED_PLACE_WORDS); length += 1) {
    if (placeInfo(words.slice(0, length).join(" ")).countries.length > 0) {
      return placeInfo(words.slice(1, length).join(" ")).countries.length === 0;
    }
  }
  return false;
}

/**
 * The text with each exclusion `placeInfo` doesn't read (`NEGATED_PLACE`, `NO_BEFORE_CODE`)
 * written as "except", which it does: "Remote (Non-US)" reads as "Remote (except US)", anywhere
 * but the US. Only where a place starts right after the negation, so "Not remote US",
 * "Non-profit in Austin, TX" and "Remote not possible in Berlin" stay as they are.
 */
function withExclusionsSpelledOut(text: string): string {
  const spell = (match: string, offset: number, whole: string): string => {
    const from = offset + match.length;
    const rest = whole.slice(from, from + NEGATED_PLACE_REACH);
    const end = rest.search(PLACE_SEGMENT_BREAK);
    return startsWithPlace(end === -1 ? rest : rest.slice(0, end)) ? "except " : match;
  };
  return text.replace(NEGATED_PLACE, spell).replace(NO_BEFORE_CODE, spell);
}

/** The most exclusion words a text is checked for one by one; past it, any one counts. */
const MAX_EXCLUSION_WORDS = 8;
/** The longest text checked word by word for an exclusion; in a longer one, any word counts. */
const MAX_EXCLUSION_TEXT = 2000;

let exclusionBeforePattern: RegExp | undefined;
let exclusionAfterPattern: RegExp | undefined;

/** Text as exclusion words are matched in it: folded with its capitals kept, every dash a "-". */
function exclusionText(text: string): string {
  return foldTextKeepingCase(text.replace(ANY_DASH, "-"));
}

/**
 * Where in `folded` (an `exclusionText`) the first exclusion word of `kind` begins that has a
 * place on its side, else -1. A `before` word (one of `EXCLUSION_CUE_WORDS.before`, or Part 1's
 * `EXCLUSION_WORDS`) needs a place after it, an `after` word one before it. Past
 * `MAX_EXCLUSION_WORDS` words, or in a text longer than `MAX_EXCLUSION_TEXT`, the first word
 * counts without its place being read: that only ever unpins more, and keeps a hostile text from
 * being read once per word.
 */
function exclusionAt(folded: string, kind: "before" | "after"): number {
  const pattern =
    kind === "before"
      ? (exclusionBeforePattern ??= new RegExp(
          unicodeWordPattern([...EXCLUSION_WORDS, ...EXCLUSION_CUE_WORDS.before]).source,
          "giu",
        ))
      : (exclusionAfterPattern ??= new RegExp(
          unicodeWordPattern(EXCLUSION_CUE_WORDS.after).source,
          "giu",
        ));
  let first = -1;
  let seen = 0;
  for (const match of folded.matchAll(pattern)) {
    if (first === -1) first = match.index;
    seen += 1;
    if (seen > MAX_EXCLUSION_WORDS || folded.length > MAX_EXCLUSION_TEXT) return first;
    const side =
      kind === "before"
        ? folded.slice(match.index + match[0].length)
        : folded.slice(0, match.index);
    if (placeInfo(side).countries.length > 0) return match.index;
  }
  return -1;
}

/**
 * The text before its first exclusion word that has a place after it ("Remote, " in "Remote,
 * besides the US"), folded as `exclusionText`, or null when there is no such word.
 */
function beforeExclusion(text: string): string | null {
  const folded = exclusionText(text);
  const at = exclusionAt(folded, "before");
  return at === -1 ? null : folded.slice(0, at);
}

/**
 * True when the text takes a place out: an exclusion word with a place after it ("Remote, besides
 * the US", "Remote (Non–India)"), or one with a place before it ("India excluded", "UK: not
 * available", "日本を除く"). Text like this never pins a country (the safety net): whichever
 * country such wording excludes, it can never make a block.
 */
function holdsExclusion(text: string): boolean {
  const folded = exclusionText(text);
  return exclusionAt(folded, "before") !== -1 || exclusionAt(folded, "after") !== -1;
}

/** `places` with every country it pins kept only as a guess. */
function withoutPins(places: Places): Places {
  if (places.pinned.length === 0) return places;
  return { ...places, pinned: [], unpinned: distinct([...places.pinned, ...places.unpinned]) };
}

/**
 * The countries of `info`, read from `text`, that the work can be done from beside the `pinned`
 * ones: every one but those that come only from a region that holds a pinned country.
 */
function openBeside(text: string, info: PlaceInfo, pinned: readonly string[]): readonly string[] {
  const regions = mentionedRegions(text);
  const around = regions.filter((members) => members.some((each) => pinned.includes(each)));
  if (around.length === 0) return info.countries;
  const elsewhere = new Set([
    ...info.namedCountries,
    ...unpinnedCountries(info),
    ...(info.remote && Array.isArray(info.remoteCountries) ? info.remoteCountries : []),
    ...regions.filter((members) => !around.includes(members)).flat(),
  ]);
  return info.countries.filter(
    (country) => elsewhere.has(country) || !around.some((members) => members.includes(country)),
  );
}

/**
 * A job location: a whole region gives its members, pinning none; otherwise the countries
 * `placeInfo` reads, of which those still named once every region segment is blanked out are
 * pinned. Never a whole-text country name: "Remote (PT)" is Pacific Time, not Portugal. An
 * excluded place is never read where the wording says which it is (`withExclusionsSpelledOut`):
 * "LATAM (not Brazil)" is Latin America without Brazil, and "Remote (Non-US)" names no country.
 * And a location that takes a place out pins nothing at all (`holdsExclusion`), so no exclusion
 * reading can ever make a block. A region that holds a pinned place opens the job to its members
 * only when it is a remote option (`Places.open`): "Singapore (APAC)" is Singapore, "Paris, France
 * or Remote (EU)" is Paris or anywhere in the EU, and "US, EMEA" is the US or anywhere in EMEA.
 */
function readPlace(location: string | null): Places {
  if (location === null || location.trim() === "") return NO_PLACES;
  const known = placesRead.get(location);
  if (known !== undefined) return known;
  const places = readPlaceText(location);
  if (location.length <= MAX_REMEMBERED_PLACE_CHARS) {
    if (placesRead.size >= MAX_REMEMBERED_PLACES) placesRead.clear();
    placesRead.set(location, places);
  }
  return places;
}

/** Few texts place most jobs, and each is read again on every visit to the list of jobs. */
const placesRead = new Map<string, Places>();
/** A full memory is emptied, so what it can hold is fixed. */
const MAX_REMEMBERED_PLACES = 5000;
const MAX_REMEMBERED_PLACE_CHARS = 200;

function readPlaceText(location: string): Places {
  const text = withExclusionsSpelledOut(location);
  const members = regionMembers(text);
  if (members !== null) return { ...NO_PLACES, countries: members, open: members };
  const info = placeInfo(text);
  const { countries } = info;
  if (countries.length === 0) return NO_PLACES;
  const placed = placeInfo(withoutRegionSegments(text));
  const pinned = placed.namedCountries.filter((country) => countries.includes(country));
  const unpinned = unpinnedCountries(placed).filter((country) => countries.includes(country));
  const excludes = holdsExclusion(location);
  const open = excludes || pinned.length === 0 ? countries : openBeside(text, info, pinned);
  const read: Places = { countries, pinned, unpinned, zoned: [], open };
  return excludes ? withoutPins(read) : read;
}

/**
 * A remote-limit entry that is a time zone ("US time zones", "EST", "Pacific Time", "Remote (PT)"):
 * a band of hours, not a place. A time-zone code counts only where it reads as no place ("Lisbon,
 * PT" is Portugal).
 */
function isTimeZoneEntry(entry: string): boolean {
  if (TIME_ZONE.test(entry)) return true;
  const key = ` ${nameKey(entry)} `;
  if (TIME_ZONE_WORDS.some((phrase) => key.includes(` ${phrase} `))) return true;
  timeZoneCodeSet ??= new Set(TIME_ZONE_CODES);
  const codes = timeZoneCodeSet;
  const words = entry.match(ENTRY_WORD) ?? [];
  return words.some((word) => codes.has(word)) && placeInfo(entry).countries.length === 0;
}

let timeZonePhrasePattern: RegExp | undefined;

/**
 * The countries a time-zone entry is written with, once its time-zone words and codes are left
 * out: "US time zones" and "UK hours" name a country; "EST" and "Remote (PT)" name none. They
 * tell whether the entry fits the user, and `jobNeed` reads them as unpinned; a time zone never
 * places or pins a job in `jobPlaces`.
 */
function timeZoneCountries(entry: string): readonly string[] {
  timeZoneCodeSet ??= new Set(TIME_ZONE_CODES);
  timeZonePhrasePattern ??= new RegExp(unicodeWordPattern(TIME_ZONE_WORDS).source, "giu");
  const codes = timeZoneCodeSet;
  const rest = entry
    .replace(timeZonePhrasePattern, " ")
    .replace(new RegExp(TIME_ZONE.source, "gi"), " ")
    .replace(ENTRY_WORD, (word) => (codes.has(word) ? " " : word));
  const country = countryFromName(rest);
  return country !== null ? [country] : placeInfo(rest).countries;
}

/**
 * One entry of a remote limit, read in this order: a whole region (its members, pinning none); a
 * time zone (no countries, only the ones it is written with); else as a location (`readPlace`),
 * so a region in it pins nothing ("Remote - NA" is never Namibia) and a US state is no country
 * ("Georgia", "CA" and "Remote (CA)" read as nothing). Only when that reads nothing, and the entry
 * excludes no place, is the whole entry tried as a country name, and then only as a guess that
 * pins nothing (`Places.unpinned`): "IN" or "Georgia" fits someone who can work in India or
 * Georgia, and blocks no one.
 */
function readLimitEntry(entry: string): Places {
  if (entry.trim() === "") return NO_PLACES;
  const members = regionMembers(entry);
  if (members !== null) return { ...NO_PLACES, countries: members, open: members };
  if (isTimeZoneEntry(entry)) return { ...NO_PLACES, zoned: timeZoneCountries(entry) };
  // A remote limit is where the work can be done from, so a region in it is a remote option.
  const place = readPlace(entry);
  if (place.countries.length > 0 || holdsExclusion(entry))
    return { ...place, open: place.countries };
  const guess = countryFromName(entry);
  return guess === null
    ? NO_PLACES
    : { ...NO_PLACES, countries: [guess], unpinned: [guess], open: [guess] };
}

let anywherePhrasePattern: RegExp | undefined;

/**
 * A remote-limit entry made only of remote or worldwide words, or of nothing: "Worldwide",
 * "Global", "International", "Remote", "(remote)", "". It limits the role to no place. Filler
 * words count only beside such a word ("Remote only"), and never one written as a code in
 * capitals: "IN" is India, not the word "in".
 */
function isAnywhereEntry(entry: string): boolean {
  anywherePhrasePattern ??= new RegExp(
    unicodeWordPattern([...REMOTE_WORDS, ...WORLDWIDE_WORDS]).source,
    "gu",
  );
  const key = nameKey(entry);
  const rest = key.replace(anywherePhrasePattern, " ");
  if (rest.trim() === "") return true;
  if (rest === key) return false;
  const codes = (entry.match(ENTRY_WORD) ?? [])
    .filter((word) => /^[A-Z]{2}$/.test(word))
    .map((word) => word.toLowerCase());
  return rest
    .split(" ")
    .every((word) => word === "" || (ENTRY_FILLER_WORDS.includes(word) && !codes.includes(word)));
}

/** The countries an exclusion narrows ("US" in "US except Alaska"), or null for anywhere. */
function exclusionScope(text: string): readonly string[] | null {
  const { countries } = placeInfo(text);
  return countries.length > 0 ? countries : null;
}

/**
 * A list's items, grouped so an exclusion stays whole with the places it takes out: an item
 * with an exclusion word before a place takes the items after it that lie inside what it
 * narrows, the place before its exclusion word, else the item before it, else anywhere. So
 * "Worldwide except US", "Canada" is one group, and "US except Alaska and Hawaii", "Canada" two:
 * an exclusion from the US can't take out Canada.
 */
function exclusionGroups(items: readonly string[]): number[][] {
  const groups: number[][] = [];
  let at = 0;
  while (at < items.length) {
    const item = items[at] as string;
    const before = beforeExclusion(item);
    const group = [at];
    at += 1;
    if (before !== null) {
      const scope =
        exclusionScope(before) ??
        (group[0] === 0 ? null : exclusionScope(items[(group[0] as number) - 1] as string));
      const inside = (next: string): boolean => {
        const { countries } = placeInfo(next);
        return scope === null || countries.every((country) => scope.includes(country));
      };
      while (at < items.length && inside(items[at] as string)) {
        group.push(at);
        at += 1;
      }
    }
    groups.push(group);
  }
  return groups;
}

/**
 * A remote limit or required work authorization, read entry by entry. An exclusion stays whole
 * with the places it takes out (`exclusionGroups`), which also mends facts stored split on their
 * commas. And a list that takes a place out anywhere in it pins nothing (the safety net), so no
 * exclusion reading can ever make it block; the list is also joined back on "/", for a fact
 * stored split inside "w/o" or "n/a".
 */
function readLimit(written: readonly string[]): { entries: string[]; read: Places[] } {
  const entries = exclusionGroups(written).map((group) =>
    group.map((at) => written[at] as string).join(", "),
  );
  const read = entries.map(readLimitEntry);
  const excludes =
    holdsExclusion(written.join(", ")) || (written.length > 1 && holdsExclusion(written.join("/")));
  return { entries, read: excludes ? read.map(withoutPins) : read };
}

/** REMOTE_SCOPE ANYWHERE, or a list made only of entries that limit the role to no place. */
function isAnywhereScope(scope: RemoteScope | undefined): boolean {
  if (scope === "anywhere") return true;
  return Array.isArray(scope) && scope.length > 0 && scope.every(isAnywhereEntry);
}

/** `items` without repeats, in order. */
function distinct(items: readonly string[]): string[] {
  return [...new Set(items)];
}

/**
 * `jobPlaces`, with the countries read only as a guess beside them (`Places.unpinned`), those the
 * remote limit's time zones are written with (`Places.zoned`), and those the work can be done
 * from (`Places.open`). An unread remote limit names its countries only as a guess.
 */
function readJobPlaces(
  facts: EligibilityFacts | null,
  jobLocation: string | null,
): JobPlaces & { unpinned: string[]; zoned: string[]; open: string[] } {
  const scope = facts?.remoteScope.value;
  const limits = Array.isArray(scope) ? readLimit(scope).read : [];
  const read = [
    readPlace(jobLocation),
    ...(facts?.remoteScope.unread ? limits.map(withoutPins) : limits),
  ];
  const countries = distinct(read.flatMap((places) => places.countries));
  const pinned = distinct(read.flatMap((places) => places.pinned));
  const unpinned = distinct(read.flatMap((places) => places.unpinned));
  const zoned = distinct(read.flatMap((places) => places.zoned));
  const open = distinct(read.flatMap((places) => places.open));
  const anywhere =
    isAnywhereScope(scope) ||
    (countries.length === 0 &&
      jobLocation !== null &&
      placeInfo(withExclusionsSpelledOut(jobLocation)).remoteCountries === "anywhere");
  return { countries, pinned, anywhere, unpinned, zoned, open };
}

/**
 * Where a job is: the countries its location and remote limit name or imply, the ones among them
 * named outright (a region never pins a job), and whether it is remote with no limit (a limit
 * made only of remote or worldwide words counts as none).
 */
export function jobPlaces(facts: EligibilityFacts | null, jobLocation: string | null): JobPlaces {
  const { countries, pinned, anywhere } = readJobPlaces(facts, jobLocation);
  return { countries, pinned, anywhere };
}

/**
 * How much of what the posting asks the right to work in the user holds: "all" when it names a
 * country they can work in or a territory of one, or a region they can work in completely (DACH for
 * an Austrian), "part" when they can work in some of a region's countries (Europe for a British or
 * a German citizen), else "none". A territory isn't such a country: French Guiana gives nobody a
 * part of Latin America.
 */
function rightsHeld(facts: EligibilityFacts | null, rights: WorkRights): "all" | "part" | "none" {
  const holds = (country: string): boolean =>
    rights.countries.includes(country) || rights.countries.includes(sovereignOf(country) ?? "");
  const { entries, read } = readLimit(facts?.workAuthorization.value ?? []);
  const regions = entries.flatMap((entry) => mentionedRegions(entry));
  if (
    read.some(({ pinned, unpinned }) => [...pinned, ...unpinned].some(holds)) ||
    regions.some((members) => members.every(holds))
  ) {
    return "all";
  }
  return regions.some((members) => members.some((country) => rights.countries.includes(country)))
    ? "part"
    : "none";
}

/** The user hasn't said whether they can work in this country, or in the one it is a territory of. */
function isUnsaid(country: string, { unsaid = [] }: WorkRights): boolean {
  return unsaid.includes(country) || unsaid.includes(sovereignOf(country) ?? "");
}

/**
 * Whether this user needs a sponsor for this job. Unknown rights say nothing. A remote role with no
 * limit is where the user lives, else where they can work (Ruling 4). A country they can work in
 * needs none, a region's member only where the region opens the job to it (`Places.open`:
 * "Singapore (APAC)" is Singapore alone), and so does a territory, pinned or read as a guess, whose
 * sovereign they can work in (Puerto Rico, Réunion, "Tamuning (GU)"; a region's territories don't
 * count, so "Remote - LATAM" is not France). A remote limit's time zone written with a country ("US
 * time zones") adds that country, unpinned: the work can be done from there, though the job isn't
 * placed there. A user who can work nowhere needs one for every job (Ruling 3). A job pinned
 * nowhere that asks for a right to work the user has (`rightsHeld`) needs none, wherever they
 * live: "Remote", "authorized to work in the United States" is a US job to a US citizen in Mexico.
 * One that asks for a region they can work in only partly may be in the other part: unknown.
 * Anyone else needs one only for a pinned country and only when no such time zone opens the job to
 * another country, so a region, a job with no place, or "US time zones" at a Toronto office stays
 * unknown (Ruling 5), while "US time zones" at an Austin office still needs one. A country the user
 * left unanswered (`unsaid`) blocks nothing: a job that is or may be there is unknown, as is one
 * with no place. The sponsor
 * country is a pinned country the user lives in, else the first pinned one, else their first home
 * country (Ruling 10).
 */
export function jobNeed(
  facts: EligibilityFacts | null,
  user: { rights: WorkRights; home: readonly string[] },
  jobLocation: string | null,
): JobNeed {
  const { rights, home } = user;
  if (!rights.known) return { need: "unknown", country: null };
  const places = readJobPlaces(facts, jobLocation);
  const lives = places.anywhere ? (home.length > 0 ? home : rights.countries) : [];
  const where = distinct([...places.open, ...places.zoned, ...lives]);
  const pinnedWhere = distinct([...places.pinned, ...lives]);
  const unpinned = distinct([...places.unpinned, ...places.zoned]);
  const workable = (country: string): boolean => {
    if (rights.countries.includes(country)) return true;
    if (!pinnedWhere.includes(country) && !unpinned.includes(country)) return false;
    const sovereign = sovereignOf(country);
    return sovereign !== null && rights.countries.includes(sovereign);
  };
  if (where.some(workable)) return { need: "no_need", country: null };
  const held = places.pinned.length === 0 ? rightsHeld(facts, rights) : "none";
  if (held !== "none") return { need: held === "all" ? "no_need" : "unknown", country: null };
  const mayBeUnsaid = (country: string): boolean => isUnsaid(country, rights);
  const open = (rights.unsaid?.length ?? 0) > 0;
  if (open && (where.length === 0 || [...where, ...unpinned].some(mayBeUnsaid))) {
    return { need: "unknown", country: null };
  }
  const opensWider = places.zoned.some((country) => !pinnedWhere.includes(country));
  if (rights.countries.length === 0 || (pinnedWhere.length > 0 && !opensWider)) {
    const country =
      pinnedWhere.find((place) => home.includes(place)) ?? pinnedWhere[0] ?? home[0] ?? null;
    return { need: "needs", country };
  }
  return { need: "unknown", country: null };
}

// --- judging ----------------------------------------------------------------

export type EligibilityStatus = "ok" | "check" | "blocked";

export interface EligibilityContext {
  rights: WorkRights;
  /**
   * ISO 639-1 codes of candidate.languages, else of the CV's languages and English; [] when
   * neither lists any, and English is then assumed.
   */
  languages: string[];
  /** homeCountries(location.country): where the user lives; [] when unknown. */
  home: string[];
  /** The years of work on their CV (`yearsWorked`); null or left out when it doesn't say. */
  years?: number | null;
  /** The ways they want to work (`setupsOf`); left out without a job search. No rule reads them. */
  setups?: WorkSetup[];
}

/** A fresh context that knows nothing: no profile, or a profile that can't be read. */
export function unknownEligibilityContext(): EligibilityContext {
  return { rights: { countries: [], known: false }, languages: [], home: [] };
}

export interface EligibilityReason {
  kind: "sponsorship" | "remote" | "work_authorization" | "clearance" | "min_years" | "languages";
  level: "blocked" | "check";
  text: string;
  quote: string | null;
}

export interface EligibilityJudgement {
  status: EligibilityStatus;
  reasons: EligibilityReason[];
}

let languageVariantSet: ReadonlySet<string> | undefined;
let languageLevelSet: ReadonlySet<string> | undefined;

/**
 * True when one part of a required-languages list names where or how well a language is spoken,
 * not a language: a region ("Latin America" in "Spanish, Latin America"), a variant word
 * (`LANGUAGE_VARIANT_WORDS`: "Latin American", "Traditional"), or, when it reads as no language
 * (`code` is null), a country or its people ("Brazil", "Mexican") or level words alone ("C1").
 * A region or variant word counts even where `languageCode` reads one: "Latin America" isn't Latin.
 */
function namesNoLanguage(name: string, code: string | null): boolean {
  const key = nameKey(name);
  languageVariantSet ??= new Set(LANGUAGE_VARIANT_WORDS);
  if (key === "" || languageVariantSet.has(key) || regionMembers(name) !== null) return true;
  if (code !== null) return false;
  languageLevelSet ??= new Set(LANGUAGE_LEVEL_WORDS);
  const levels = languageLevelSet;
  return (
    countryFromName(name) !== null ||
    demonymCountry(name) !== null ||
    key.split(" ").every((word) => levels.has(word))
  );
}

/**
 * The required languages the user doesn't speak, as written without their notes in brackets (or
 * a bracket left open), one per language. Each name is read on its own, split only outside brackets (`languageItems`), so a
 * stored "Spanish/English" is two languages and never only its last, while "English (C1 or
 * higher)" stays one; the stored values are joined first, so a fact stored split inside a bracket
 * ("English (C1", "higher)") reads whole again. A part that names no language (`namesNoLanguage`)
 * is skipped. A name `languageCode` can't read counts as missing, once per spelling. A user who
 * lists no languages is taken to speak English.
 */
function missingLanguages(required: readonly string[], spoken: readonly string[]): string[] {
  const user = spoken.length > 0 ? spoken : ["en"];
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const name of languageItems(required.join(", "))) {
    const shown =
      name.replace(BRACKETED_NOTE, " ").replace(OPEN_NOTE, "").replace(/\s+/g, " ").trim() || name;
    const code = languageCode(name);
    if (namesNoLanguage(shown, code) || (code !== null && user.includes(code))) continue;
    const key = languageKey(shown);
    if (seen.has(key)) continue;
    seen.add(key);
    missing.push(shown);
  }
  return missing;
}

/** Time zones, which are not countries: "US time zones", "EST", "UTC+1", "PST hours". */
const TIME_ZONE = /\b(?:time\s*zones?|timezones?|est|pst|cet|ist|gmt|utc|hours?)\b/i;

/** Where a place name lists other places: a comma, "&" or "and" ("Europe, Middle East and Africa"). */
const LIST_ITEM_BREAK = /,|&|\band\b/i;

/** A place name as the evidence check compares it: dots deleted ("U.S." is "us"), then `nameKey`. */
function evidenceKey(text: string): string {
  return nameKey(text.replace(/\./g, ""));
}

/** A longer place name, and the places it lists ("Australia and New Zealand": Australia, New Zealand). */
interface PlaceName {
  key: string;
  items: readonly string[];
}

let placeNameList: readonly PlaceName[] | undefined;

/**
 * Every region name, English country name and country alias, each with the places it lists. A
 * comma splits a list like "and" does, so "Europe, Middle East and Africa" lists Europe, Middle
 * East and Africa. Built on first use.
 */
function placeNames(): readonly PlaceName[] {
  placeNameList ??= [
    ...REGIONS.flatMap((region) => region.names),
    ...COUNTRY_CODES.map(countryName),
    ...Object.keys(COUNTRY_NAME_ALIASES),
  ].map((name) => ({
    key: evidenceKey(name),
    items: name
      .split(LIST_ITEM_BREAK)
      .map((item) => evidenceKey(item).replace(/^the /, ""))
      .filter((item) => item !== ""),
  }));
  return placeNameList;
}

/**
 * The names a quote may use for one remote-limit entry. English ones: the entry itself without its
 * filler words ("US only" is "us"), and the name and aliases of each country it names outright or
 * as a guess (never through a region), so "UK" is also "great britain". Then those countries'
 * names in other languages: "Germany" is also "deutschlands".
 */
function entryNames(
  entry: string,
  codes: readonly string[],
): { english: ReadonlySet<string>; all: string[] } {
  const words = evidenceKey(entry)
    .split(" ")
    .filter((word) => word !== "" && !ENTRY_FILLER_WORDS.includes(word));
  const aliases = Object.entries(COUNTRY_NAME_ALIASES)
    .filter(([, code]) => codes.includes(code))
    .map(([alias]) => alias);
  const english = new Set(
    [words.join(" "), ...[...codes.map(countryName), ...aliases].map(evidenceKey)].filter(
      (name) => name !== "",
    ),
  );
  return { english, all: distinct([...english, ...codes.flatMap(countrySentenceForms)]) };
}

/**
 * True when the quote names the entry as whole words, for the place (`namesPlace`): "日本語" and
 * "język polski" name a language. A name inside a longer place name doesn't count ("America" isn't
 * in "North America", nor "Ireland" in "Northern Ireland"), unless that longer name lists it, or
 * lists each place it lists itself: "Australia" is in "Australia and New Zealand", and "Middle
 * East and Africa" is in "Europe, Middle East and Africa".
 */
function namesEntry(text: PlaceText, entry: string, isNamed = namesPlace): boolean {
  const places = readLimitEntry(entry);
  const codes = distinct([...places.pinned, ...places.unpinned]);
  const { english, all: names } = entryNames(entry, codes);
  if (names.length === 0 || !unicodeWordPattern(names).test(text.key)) return false;
  const listedIn = (name: string, items: readonly string[]): boolean =>
    name.split(" and ").every((item) => items.includes(item));
  const longerPlaces = placeNames()
    .filter(
      ({ key, items }) =>
        !names.includes(key) &&
        names.some((name) => ` ${key} `.includes(` ${name} `) && !listedIn(name, items)),
    )
    .map(({ key }) => key);
  return isNamed(text, names, [...longerPlaces, ...longerCountryNames(names, codes)], english);
}

/** "GB" as a country's code, in `PlaceText.cased`. After a number it is a unit: "16 GB of RAM". */
const GB_CODE = /(?<![\p{L}\p{M}\p{N}]|\d )GB(?![\p{L}\p{M}\p{N}])/u;

/**
 * True when a remote limit's quote is about where the work happens: it uses
 * remote, location or residence wording, or names one of the listed places.
 * The pronoun "us" never names the US; only "US" or "U.S." do. "GB" counts only
 * for a limit written "GB".
 */
function isRemoteEvidence(quote: string, places: string[]): boolean {
  if (REMOTE_TOPIC.test(fold(quote))) return true;
  const text = placeText(joinBrokenWords(quote), hasEnglishWords(quote));
  return places.some(
    (place) => (place === "GB" && GB_CODE.test(text.cased)) || namesEntry(text, place),
  );
}

/**
 * True when the quote has no English word and holds a listed place's name with its capital, in
 * words that don't show whether it means the place: "Lieu de travail: Suisse", "SOLO ARGENTINA".
 */
function mayNameListedPlace(quote: string, places: string[]): boolean {
  if (hasEnglishWords(quote)) return false;
  const text = placeText(joinBrokenWords(quote), false);
  return places.some((place) => namesEntry(text, place, mayNamePlace));
}

/**
 * True when one entry (read as `places`) fits the user. Its countries hold one of `theirs`, their
 * work and home countries, a region holding one included. Or it names a territory, outright or as
 * a guess but never through a region, whose sovereign they can work in, as `jobNeed` reads it: a
 * US citizen fits "Puerto Rico". Or it is a time zone written with one of `theirs` ("US time
 * zones" fits someone in the US); a time zone still never pins the entry.
 */
function fitsEntry(places: Places, rights: WorkRights, theirs: ReadonlySet<string>): boolean {
  if (places.zoned.some((country) => theirs.has(country))) return true;
  return places.countries.some((country) => {
    if (theirs.has(country)) return true;
    if (!places.pinned.includes(country) && !places.unpinned.includes(country)) return false;
    const sovereign = sovereignOf(country);
    return sovereign !== null && rights.countries.includes(sovereign);
  });
}

/** Every country the entry reads is pinned: not empty, no region, no time zone, no guess. */
function onlyPinned(places: Places): boolean {
  return (
    places.pinned.length > 0 && places.countries.every((country) => places.pinned.includes(country))
  );
}

/**
 * A list of places the posting limits the role to (a remote limit, a required work
 * authorization), read by `readLimit`: whether it fits the user, because any one entry does
 * (`fitsEntry`); and, when it doesn't, whether it surely leaves them out as far as their home
 * says, and whether it can block them. It leaves them out only when their home is known, the
 * quote was found in the posting, and every entry is a pinned country; it blocks only when their
 * rights are known too (Rulings 5 and 6), and none of those countries is one they left unanswered.
 */
function judgePlaces(
  written: readonly string[],
  quote: string | null,
  ctx: EligibilityContext,
): { entries: string[]; read: Places[]; fits: boolean; leavesOut: boolean; blocks: boolean } {
  const { entries, read } = readLimit(written);
  const theirs = new Set([...ctx.rights.countries, ...ctx.home]);
  const fits = read.some((places) => fitsEntry(places, ctx.rights, theirs));
  const leavesOut = !fits && ctx.home.length > 0 && quote !== null && read.every(onlyPinned);
  const unsaid = read.some(({ pinned }) => pinned.some((code) => isUnsaid(code, ctx.rights)));
  return { entries, read, fits, leavesOut, blocks: leavesOut && ctx.rights.known && !unsaid };
}

/**
 * The reason a remote role limited to some places doesn't fit the user, or null
 * when it fits (or isn't limited: a list made only of remote or worldwide words,
 * "Worldwide" or "(remote)", limits nothing). An entry fits when it holds one of
 * the user's work or home countries, a region holding one included. It blocks
 * only as `judgePlaces` says; otherwise the user is asked to check.
 */
function remoteReason(scope: Fact<RemoteScope>, ctx: EligibilityContext): EligibilityReason | null {
  const written = scope.value;
  if (!Array.isArray(written) || written.length === 0 || isAnywhereScope(written)) return null;
  const { entries, fits, blocks } = judgePlaces(written, scope.quote, ctx);
  if (fits) return null;
  const shown = entries.map((entry) => entry.trim().replace(/\s+only$/i, ""));
  return {
    kind: "remote",
    level: blocks ? "blocked" : "check",
    text: `Remote, ${orList(shown)} only`,
    quote: scope.quote,
  };
}

/**
 * The reason for a posting that requires an existing right to work in countries the user can't
 * work in or doesn't live in, or null. Any one listed country fits ("authorized to work in the US
 * or Canada"), and it blocks only as `judgePlaces` says. When they haven't said where they can
 * work, it is a check for someone who lives in another country, who may well not have that right.
 * It says nothing to someone at home there (nearly every US posting asks for the right to work in
 * the US) or whose home isn't known; a territory and its sovereign are one home.
 */
function workAuthorizationReason(
  fact: Fact<string[]>,
  ctx: EligibilityContext,
): EligibilityReason | null {
  if (fact.value.length === 0) return null;
  const { read, leavesOut, blocks } = judgePlaces(fact.value, fact.quote, ctx);
  if (!leavesOut) return null;
  const required = distinct(read.flatMap((places) => places.pinned));
  if (!blocks) {
    const sovereign = (country: string) => sovereignOf(country) ?? country;
    const homes = ctx.home.map(sovereign);
    if (required.some((country) => homes.includes(sovereign(country)))) return null;
  }
  return {
    kind: "work_authorization",
    level: blocks ? "blocked" : "check",
    text: `Needs existing right to work in ${orList(required.map(countryName))}`,
    quote: fact.quote,
  };
}

/**
 * Judge a job's facts for one user, where the job is (`jobLocation`, else its
 * remote limit). The user needs a sponsor for this job and the posting can't
 * give one (with a quote), a remote role is limited away from them, or the
 * posting requires a right to work they don't have: blocked. A clearance, more
 * years than the user's CV shows, a required language they don't speak, or
 * sponsorship the posting doesn't mention: check. Otherwise ok. Blocked reasons
 * come first.
 *
 * Nothing blocks without a quote, and nothing blocks when the user's need for
 * this job isn't known. A posting that can't sponsor, read for a user whose
 * need isn't known, is a "check": calling it ok would reassure someone it may
 * not suit.
 */
export function judgeEligibility(
  facts: EligibilityFacts,
  ctx: EligibilityContext,
  jobLocation: string | null,
): EligibilityJudgement {
  const reasons: EligibilityReason[] = [];
  const { sponsorship } = facts;
  // A stored "no" without a quote is as good as unknown.
  const cannotSponsor = sponsorship.value === "no" && sponsorship.quote !== null;
  const { need } = jobNeed(facts, ctx, jobLocation);

  if (cannotSponsor && need === "needs") {
    reasons.push({
      kind: "sponsorship",
      level: "blocked",
      text: "Can't sponsor visas",
      quote: sponsorship.quote,
    });
  }

  const remote = remoteReason(facts.remoteScope, ctx);
  if (remote) reasons.push(remote);

  const authorization = workAuthorizationReason(facts.workAuthorization, ctx);
  if (authorization) reasons.push(authorization);

  if (cannotSponsor && need === "unknown") {
    reasons.push({
      kind: "sponsorship",
      level: "check",
      text: "Can't sponsor visas",
      quote: sponsorship.quote,
    });
  } else if (need === "needs" && sponsorship.value !== "yes" && !cannotSponsor) {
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
  // Someone who has worked that long has nothing to check. Years are read off a CV's dates, so half
  // a year either way says nothing.
  const enough = ctx.years != null && years !== null && ctx.years >= years - 0.5;
  if (years !== null && years > 0 && !enough) {
    reasons.push({
      kind: "min_years",
      level: "check",
      text: `Asks for ${years}+ years`,
      quote: facts.minYears.quote,
    });
  }
  const languages = missingLanguages(facts.languages.value, ctx.languages);
  if (languages.length > 0) {
    reasons.push({
      kind: "languages",
      level: "check",
      text: `Needs ${languages.join(" and ")}`,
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

/** The part of a CV the rules read: the years of work, and the languages when the profile lists none. */
export type CvFacts = Pick<CV, "languages"> & Partial<Pick<CV, "experience">>;

/** The ISO 639-1 codes of language names, in order; names it can't read dropped. */
function languageCodes(names: readonly unknown[]): string[] {
  const codes = names.map((name) => (typeof name === "string" ? languageCode(name) : null));
  return distinct(codes.filter((code): code is string => code !== null));
}

/** The languages the profile lists, as codes. */
function profileLanguages(profile: Profile): string[] {
  const listed: unknown = profile.candidate?.languages;
  if (!Array.isArray(listed)) return [];
  return languageCodes(
    listed.map((language: unknown) => (isRecord(language) ? language.name : null)),
  );
}

/**
 * The languages the candidate speaks, as codes: the profile's, else the CV's and English. A CV
 * entry that lists several ("English, Spanish") is split as the profile page splits it when it
 * offers the CV's languages (`languageItems`). English is added because a CV rarely says it: a
 * US résumé that lists only "Spanish" is no sign its writer lacks English.
 */
function candidateLanguages(profile: Profile, cv: CvFacts | null | undefined): string[] {
  const saved = profileLanguages(profile);
  if (saved.length > 0) return saved;
  const listed: unknown = cv?.languages;
  if (!Array.isArray(listed)) return [];
  const fromCv = languageCodes(
    listed.flatMap((entry: unknown) =>
      isRecord(entry) && typeof entry.language === "string" ? languageItems(entry.language) : [],
    ),
  );
  return fromCv.length > 0 ? distinct([...fromCv, "en"]) : [];
}

/**
 * What the rules need to know about the user: where they can work without a
 * sponsor (`workRights`), the languages they speak, and where they live
 * (`homeCountries` of `location.country`). `cv` gives the years they have worked, and
 * the languages when the profile lists none. No profile gives a context that
 * knows nothing.
 */
export function eligibilityContext(
  profile: Profile | null,
  cv: CvFacts | null = null,
): EligibilityContext {
  if (!profile) return unknownEligibilityContext();
  return {
    rights: workRights(profile),
    languages: candidateLanguages(profile, cv),
    home: homeCountries(profileText(profile.location?.country)),
    ...(cv?.experience ? { years: yearsWorked(cv.experience, new Date()) } : {}),
    ...(profile.matching ? { setups: setupsOf(profile.matching) } : {}),
  };
}
