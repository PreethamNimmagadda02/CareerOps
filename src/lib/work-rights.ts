/**
 * Where a user can work, read from their profile, and whether their visa status says they need
 * sponsorship.
 *
 * Pure and synchronous, with no I/O: web client components import this file. Every lookup is built
 * on first use; only literal data exists at import.
 *
 * Unknown never blocks. What the profile doesn't say clearly reads as `known: false`, and a
 * contradiction (a visa for a country the user is also a citizen of) reads the same way.
 */
import { COUNTRY_CODES, countryFromName, demonymCountry } from "./geo/countries.js";
import { foldTextKeepingCase, nameKey, unicodeWordPattern } from "./geo/fold.js";
import { FREE_MOVEMENT_AREAS, freeMovementCountries } from "./geo/free-movement.js";
import { placeInfo } from "./geo/places.js";
import { regionMembers } from "./geo/regions.js";
import { WORK_PERMITS, WORK_RIGHTS_WORDS, type WorkPermit } from "./geo/work-permits.js";
import type { Profile } from "./profile-store.js";

export type SponsorshipNeed = "needs" | "no_need" | "unknown";

export interface WorkRights {
  /** ISO codes where the user can work without sponsorship. */
  countries: string[];
  /** False when the profile doesn't say enough; then nothing blocks on sponsorship. */
  known: boolean;
}

const unknownRights = (): WorkRights => ({ countries: [], known: false });

// --- text helpers -----------------------------------------------------------

/** Dots, hyphens and apostrophes deleted ("u.s." is "us", "H-1B" is "h1b", "don't" is "dont"), spaces collapsed. */
function stripVisaPunctuation(text: string): string {
  return text
    .replace(/[.\-\u2010-\u2015\u2212'‘’`´]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lower-case, then `stripVisaPunctuation`. The text the visa-status patterns run on. */
function normaliseVisaStatus(text: string): string {
  return stripVisaPunctuation(text).toLowerCase();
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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `text` with the characters from `start` up to `end` turned into spaces, so every index stays where it was. */
function blank(text: string, start: number, end: number): string {
  return `${text.slice(0, start)}${" ".repeat(end - start)}${text.slice(end)}`;
}

const BEFORE_WORD = String.raw`(?<![\p{L}\p{N}])`;
const AFTER_WORD = String.raw`(?![\p{L}\p{N}])`;

/**
 * An empty or negated answer, for the text right after a permit name: ": N/A", "- none", "not
 * applicable", "No", and "visa", "permit", "status" or "holder" may come first ("Skilled Worker visa:
 * N/A"). "~" stands for a spaced dash in the text a clause is read from. The answer must end the text
 * or sit before ";", ",", a bracket or "|", so "no longer" and "no green card" aren't one.
 */
const ANSWER = String.raw`\s*(?:(?:visa|permit|status|holder)\s*)?(?:[:?~]\s*)?(?:no|none|n\/a|na|not applicable|false|n)(?:\s+(?:needed|required|necessary))?(?=\s*(?:$|[;,()[\]|]))`;

// --- the shared permit table -------------------------------------------------

interface PermitMatcher {
  permit: WorkPermit;
  /** The name as `normaliseVisaStatus` writes it. */
  key: string;
  /**
   * Every appearance of the name as a word, with the empty or negated answer after it as group 1
   * when there is one. Global, so only ever used through `matchAll` and `replace`.
   */
  pattern: RegExp;
}

let permitMatcherList: readonly PermitMatcher[] | null = null;

/**
 * Every permit name, the longest first. Some names hold another ("Open work permit" holds "work
 * permit") and differ in kind or country, so a reader takes each matched name out of the text before
 * it tries a shorter one. A name that needs a visa word ("TN") only counts next to "visa", "status"
 * or "holder", or after "on".
 */
function permitMatchers(): readonly PermitMatcher[] {
  permitMatcherList ??= WORK_PERMITS.flatMap((permit) =>
    permit.names.map((name): PermitMatcher => {
      const key = normaliseVisaStatus(name);
      const escaped = escapeRegExp(key);
      const source = permit.needsVisaWord
        ? `${BEFORE_WORD}${escaped}\\s+(?:visa|status|holder)${AFTER_WORD}|${BEFORE_WORD}on\\s+(?:an?\\s+)?${escaped}${AFTER_WORD}`
        : `${BEFORE_WORD}${escaped}${AFTER_WORD}`;
      return { permit, key, pattern: new RegExp(`(?:${source})(${ANSWER})?`, "gu") };
    }),
  ).sort((a, b) => b.key.length - a.key.length);
  return permitMatcherList;
}

interface PermitMatch {
  permit: WorkPermit;
  index: number;
  length: number;
}

/**
 * The permits `text` names, in the order they appear, and `text` with each of them blanked out
 * (same length, so indices hold). Names are tried longest first across both kinds and each matched
 * name is taken out before a shorter one is tried, so "Open work permit (PGWP)" is one residence
 * permit and never a visa through the bare "work permit".
 *
 * A name followed by an empty or negated answer ("Work permit: N/A", "Green card - no", "Work visa
 * not applicable") isn't held: it is blanked out, answer and all, and not listed. With
 * `onlyNegated`, only those are taken out; held permits stay in the text and aren't listed.
 */
function readPermits(
  text: string,
  options: { leaveVisaWordVisas?: boolean; onlyNegated?: boolean } = {},
): { rest: string; found: PermitMatch[]; negated: PermitMatch[] } {
  let rest = text;
  const found: PermitMatch[] = [];
  const negated: PermitMatch[] = [];
  for (const { permit, pattern } of permitMatchers()) {
    if (options.leaveVisaWordVisas && permit.needsVisaWord && permit.kind === "visa") continue;
    rest = rest.replace(pattern, (matched: string, answer: string | undefined, index: number) => {
      if (answer !== undefined) {
        negated.push({ permit, index, length: matched.length });
        return " ".repeat(matched.length);
      }
      if (options.onlyNegated) return matched;
      found.push({ permit, index, length: matched.length });
      return " ".repeat(matched.length);
    });
  }
  found.sort((a, b) => a.index - b.index);
  return { rest, found, negated };
}

interface VisaPatterns {
  /** A "no" about sponsorship or visas, in either order. Each match is a statement that none is needed. */
  noVisaNeeded: readonly RegExp[];
  /** Any one of `noVisaNeeded`, for testing: no g flag, so it holds no state. */
  noVisaNeededAny: RegExp;
  /** A visa that needs a visa word, named as one: "TN visa", "TN status", "on TN". "Nashville, TN" is a US state. */
  namedVisaWord: RegExp;
}

let visaPatternSet: VisaPatterns | null = null;

/** The patterns built from the table's visa names, on the text after `normaliseVisaStatus`. */
function visaPatterns(): VisaPatterns {
  if (visaPatternSet) return visaPatternSet;
  const keys = (needsVisaWord: boolean): string[] => [
    ...new Set(
      permitMatchers()
        .filter(
          ({ permit }) =>
            permit.kind === "visa" && (permit.needsVisaWord ?? false) === needsVisaWord,
        )
        .map(({ key }) => escapeRegExp(key)),
    ),
  ];
  // What a "no" can be about: sponsorship, a visa, or a visa type.
  const visaTopic = String.raw`(?:sponsor\w*|visas?|${keys(false).join("|")})`;
  const visaWordNames = keys(true).join("|");
  const noVisaNeeded = [
    // "no sponsorship", "not on a visa", "without H-1B", "don't need sponsorship"
    new RegExp(
      String.raw`\b(?:no|not|without|never|dont|do not|doesnt|does not|wont|will not)\b[^,;]{0,20}\b${visaTopic}\b`,
      "g",
    ),
    // "sponsorship not required", "visa sponsorship: not needed", "sponsorship isn't necessary"
    new RegExp(
      String.raw`\b${visaTopic}\b[^,;?]{0,20}\b(?:not|isnt|arent|no longer|never)\s+(?:be\s+)?(?:required|needed|necessary)\b`,
      "g",
    ),
    // "requires sponsorship? no", "visa: no"
    new RegExp(String.raw`\b${visaTopic}\b[^,;?:]{0,20}[?:]\s*no\b(?!\s+longer)`, "g"),
  ];
  visaPatternSet = {
    noVisaNeeded,
    noVisaNeededAny: new RegExp(noVisaNeeded.map((pattern) => `(?:${pattern.source})`).join("|")),
    namedVisaWord: new RegExp(
      String.raw`\b(?:${visaWordNames})\s+(?:visa|status|holder)\b|\bon\s+(?:an?\s+)?(?:${visaWordNames})\b`,
    ),
  };
  return visaPatternSet;
}

// --- sponsorshipNeed (moved from eligibility.ts) -----------------------------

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
/**
 * A negation or an empty answer left over once the recognised phrases are
 * gone: "sponsorship not currently required", "Sponsorship: N/A", "Requires
 * sponsorship - No", "Need visa sponsorship? N". Next to sponsor or visa
 * wording, it makes the text unclear.
 */
const NEGATION_OR_EMPTY =
  /\b(?:no|not|none|n\/a|never|nor|false|isnt|dont|doesnt|wont|without|n)\b/;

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
 *
 * Visa types and permits come from the shared permit table. A residence permit
 * that holds a visa name ("Open work permit", "Post-study work visa") is taken
 * out first, so it is never read as the visa inside it.
 */
export function sponsorshipNeed(visaStatus: string): SponsorshipNeed {
  let text = normaliseVisaStatus(visaStatus);
  if (text === "") return "unknown";
  const inProcess = IN_PROCESS.test(text);

  text = without(text, NOT_A_CITIZEN).text;
  text = without(text, NOT_A_STATUS).text;
  const notAuthorized = without(text, NOT_AUTHORIZED);
  text = notAuthorized.text;
  const { noVisaNeeded, namedVisaWord } = visaPatterns();
  let noneNeeded = false;
  for (const pattern of noVisaNeeded) {
    const removed = without(text, pattern);
    text = removed.text;
    noneNeeded ||= removed.found;
  }

  // A named visa type ("TN visa") that needs its visa word stays in the text: it is matched in place.
  const permits = readPermits(text, { leaveVisaWordVisas: true });
  const hasVisaType = permits.found.some(({ permit }) => permit.kind === "visa");
  const needs = notAuthorized.found || hasVisaType || NEEDS_VISA.test(permits.rest);
  const onlyVisaWording = !notAuthorized.found && !hasVisaType && !namedVisaWord.test(text);
  if (needs && onlyVisaWording && NEGATION_OR_EMPTY.test(permits.rest)) return "unknown";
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

// --- word lists ---------------------------------------------------------------

/** Words a profile puts around a country name. They say nothing about which country. */
const COUNTRY_NOISE_WORDS: readonly string[] = [
  "only",
  "based",
  "remote",
  "resident",
  "residents",
  "within",
  "in",
  "the",
];

/** What a profile's country field holds when the user has no country to give. */
const NO_COUNTRY_WORDS: readonly string[] = [
  "na",
  "none",
  "other",
  "unknown",
  "anywhere",
  "worldwide",
  "global",
];

/** Words that sit before "citizen" without naming a country: "I am a citizen", "dual citizen". */
const BARE_FILLER_WORDS: readonly string[] = [
  "a",
  "an",
  "am",
  "i",
  "im",
  "the",
  "is",
  "are",
  "and",
  "also",
  "dual",
  "naturalized",
  "naturalised",
  "natural",
  "born",
  "full",
  "legal",
  "lawful",
  "current",
  "currently",
];

/**
 * English words that are also country codes (AM Armenia, IS Iceland, IT Italy, IN India, NO Norway,
 * MY Malaysia ...). In text written in capitals ("I AM A CITIZEN") they are never read as codes.
 */
const CODE_LOOKALIKE_WORDS: readonly string[] = [
  "am",
  "is",
  "it",
  "in",
  "to",
  "be",
  "no",
  "me",
  "my",
  "by",
  "at",
  "do",
  "so",
  "or",
  "an",
];

interface WordSets {
  noise: ReadonlySet<string>;
  noCountry: ReadonlySet<string>;
  filler: ReadonlySet<string>;
  lookalikes: ReadonlySet<string>;
}

let wordSetCache: WordSets | null = null;

/** The word lists as sets, built on first use. */
function wordSets(): WordSets {
  wordSetCache ??= {
    noise: new Set(COUNTRY_NOISE_WORDS),
    noCountry: new Set(NO_COUNTRY_WORDS),
    filler: new Set(BARE_FILLER_WORDS),
    lookalikes: new Set(CODE_LOOKALIKE_WORDS),
  };
  return wordSetCache;
}

/** Words a profile puts around a country name ("based", "remote", "the"): they say nothing about which country. */
export function countryNoise(): ReadonlySet<string> {
  return wordSets().noise;
}

/** What a profile's country field holds when the user has no country to give ("na", "other", "worldwide"). */
export function noCountry(): ReadonlySet<string> {
  return wordSets().noCountry;
}

/**
 * Placeholder words. A profile country holding any of them ("Not specified",
 * "TBD", "Anywhere in the world") names no country, so it counts as empty.
 */
export const PLACEHOLDER_COUNTRY =
  /(?:^| )(?:not|tbd|unspecified|specified|applicable|n a|none|world|earth|anywhere|global|remote)(?= |$)/;

// --- reading countries -------------------------------------------------------

/** True when `text` holds a placeholder word, or nothing but "Other", "Unknown", "Worldwide" and the like. */
function isPlaceholderCountry(text: string): boolean {
  const key = nameKey(text);
  if (PLACEHOLDER_COUNTRY.test(key)) return true;
  return key
    .split(" ")
    .filter((word) => word !== "" && !countryNoise().has(word))
    .every((word) => noCountry().has(word));
}

/**
 * Countries the profile's country field names, leniently: a country, a list, a state or a city;
 * [] for placeholders. "NA" is "not applicable" here, never Namibia and never North America.
 */
export function homeCountries(country: string): string[] {
  if (typeof country !== "string" || isPlaceholderCountry(country)) return [];
  const code = countryFromName(country);
  if (code !== null) return [code];
  const info = placeInfo(country);
  return info.remote ? [] : [...info.countries];
}

/** The free-movement area that holds every member, or null when no one area does. */
function sharedArea(members: readonly string[]): readonly string[] | null {
  const area = FREE_MOVEMENT_AREAS.find((candidate) =>
    members.every((member) => candidate.members.includes(member)),
  );
  return area?.members ?? null;
}

/**
 * What a piece of text names: single countries, and areas named whole ("EU", "EEA") whose members
 * all share one free-movement area. A citizen of an area reaches that whole free-movement area, and
 * no more: "EU" doesn't reach the UK just because Ireland does.
 */
interface NamedCountries {
  countries: string[];
  areas: string[][];
}

const emptyNamed = (): NamedCountries => ({ countries: [], areas: [] });

function addNamed(into: NamedCountries, from: NamedCountries): void {
  into.countries.push(...from.countries);
  into.areas.push(...from.areas);
}

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/** The letters-only words of `text`. */
function lettersOf(text: string): string[] {
  return text.match(/\p{L}+/gu) ?? [];
}

interface ReadOptions {
  /** The clause has no lower-case letters: English words that look like codes ("AM", "IS") aren't codes. */
  caps: boolean;
  /** Read only a country written straight against its word, with no "based in" or "remote" between. */
  strict?: boolean;
}

/** True when `text` holds a word that sits around a country name, "the" aside. */
function hasNoiseWord(text: string): boolean {
  const { noise } = wordSets();
  return lettersOf(text).some((word) => {
    const lower = word.toLowerCase();
    return lower !== "the" && noise.has(lower);
  });
}

/**
 * What one piece of text names: a demonym, a country, or an area whose members all share one
 * free-movement area; null when it names none of these.
 */
function readCountryPiece(piece: string, caps: boolean): NamedCountries | null {
  const text = piece.replace(EDGE_PUNCTUATION, "");
  if (text === "" || noCountry().has(nameKey(text))) return null;
  if (caps && lettersOf(text).some((word) => wordSets().lookalikes.has(word.toLowerCase()))) {
    return null;
  }
  const country = demonymCountry(text) ?? countryFromName(text);
  if (country !== null) return { countries: [country], areas: [] };
  const members = regionMembers(text);
  return members !== null && members.length > 0 && sharedArea(members) !== null
    ? { countries: [], areas: [members] }
    : null;
}

const LIST_SEPARATOR = /\s*(?:\band\b|&|\/)\s*/i;

/**
 * Every country a list names, split on "and", "&" and "/"; null unless each piece names one. The
 * whole text is tried first, so "Trinidad and Tobago" is one country.
 */
function readCountryList(text: string, caps: boolean): NamedCountries | null {
  const whole = readCountryPiece(text, caps);
  if (whole !== null) return whole;
  const named = emptyNamed();
  for (const piece of text.split(LIST_SEPARATOR)) {
    if (piece.trim() === "") continue;
    const read = readCountryPiece(piece, caps);
    if (read === null) return null;
    addNamed(named, read);
  }
  return named.countries.length + named.areas.length > 0 ? named : null;
}

/** The most words a country name or list is read from. */
const MAX_NAME_WORDS = 8;

/** The countries the last words of `text` name (the longest reading wins), and where those words start. */
function countriesBefore(
  text: string,
  options: ReadOptions,
): { named: NamedCountries; start: number } | null {
  const words = [...text.matchAll(/\S+/g)];
  for (let count = Math.min(words.length, MAX_NAME_WORDS); count >= 1; count -= 1) {
    const start = words[words.length - count]?.index;
    if (start === undefined) continue;
    const slice = text.slice(start);
    if (options.strict && hasNoiseWord(slice)) continue;
    const named = readCountryList(slice, options.caps);
    if (named !== null) return { named, start };
  }
  return null;
}

/** The countries the first words of `text` name (the longest reading wins), and where those words end. */
function countriesAfter(
  text: string,
  options: ReadOptions,
): { named: NamedCountries; end: number } | null {
  const words = [...text.matchAll(/\S+/g)];
  for (let count = Math.min(words.length, MAX_NAME_WORDS); count >= 1; count -= 1) {
    const last = words[count - 1];
    if (last?.index === undefined) continue;
    const end = last.index + last[0].length;
    const slice = text.slice(0, end);
    if (options.strict && hasNoiseWord(slice)) continue;
    const named = readCountryList(slice, options.caps);
    if (named !== null) return { named, end };
  }
  return null;
}

/** Where a citizen of what was named can work: each country with its free-movement area, and each area whole. */
function citizenReach(named: NamedCountries): string[] {
  const reach = new Set<string>();
  for (const code of named.countries) {
    const area = freeMovementCountries(code);
    for (const member of area.length > 0 ? area : [code]) reach.add(member);
  }
  for (const members of named.areas) {
    for (const member of sharedArea(members) ?? members) reach.add(member);
  }
  return [...reach];
}

/** Where a resident of what was named can work: just those countries. */
function residenceReach(named: NamedCountries): string[] {
  return [...new Set([...named.countries, ...named.areas.flat()])];
}

let countryCodeSet: ReadonlySet<string> | null = null;

/** Upper-cased, de-duplicated codes from COUNTRY_CODES; anything else dropped. Non-arrays → []. */
export function cleanCountryCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  countryCodeSet ??= new Set(COUNTRY_CODES);
  const codes = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const code = item.trim().toUpperCase();
    if (countryCodeSet.has(code)) codes.add(code);
  }
  return [...codes];
}

/** Codes for citizenship countries (expanded by free movement) and residence countries, as written or as demonyms; A–Z. */
export function countriesFromStatus(
  citizenship: readonly string[],
  residence: readonly string[],
): string[] {
  const codes = new Set<string>();
  const read = (entries: readonly string[], reach: (named: NamedCountries) => string[]): void => {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (typeof entry !== "string" || isPlaceholderCountry(entry)) continue;
      const named = readCountryList(entry, false);
      if (named !== null) for (const code of reach(named)) codes.add(code);
    }
  };
  read(citizenship, citizenReach);
  read(residence, residenceReach);
  return [...codes].sort();
}

// --- reading a visa status ---------------------------------------------------

/** The most text of a visa status that is read, and the most times one word is read in a clause. */
const MAX_STATUS_LENGTH = 2000;
const MAX_WORDS_PER_CLAUSE = 8;

interface StatusWords {
  citizenship: RegExp;
  residence: RegExp;
  authorized: RegExp;
  needsSponsor: RegExp;
  abroad: RegExp;
  notHeld: RegExp;
  /** The same as `citizenship`, `residence` and `authorized`, with a g flag: only for `matchAll`. */
  citizenshipAll: RegExp;
  residenceAll: RegExp;
  authorizedAll: RegExp;
}

let statusWordSet: StatusWords | null = null;

/** The status words as patterns over folded text, built on first use. Only the "All" ones have a g flag. */
function statusWords(): StatusWords {
  if (statusWordSet) return statusWordSet;
  const citizenship = unicodeWordPattern(WORK_RIGHTS_WORDS.citizenship);
  const residence = unicodeWordPattern(WORK_RIGHTS_WORDS.residence);
  const authorized = unicodeWordPattern(WORK_RIGHTS_WORDS.authorized);
  const everywhere = (pattern: RegExp): RegExp => new RegExp(pattern.source, `${pattern.flags}g`);
  statusWordSet = {
    citizenship,
    residence,
    authorized,
    needsSponsor: unicodeWordPattern(WORK_RIGHTS_WORDS.needsSponsor),
    abroad: unicodeWordPattern(WORK_RIGHTS_WORDS.abroad),
    notHeld: unicodeWordPattern(WORK_RIGHTS_WORDS.notHeld),
    citizenshipAll: everywhere(citizenship),
    residenceAll: everywhere(residence),
    authorizedAll: everywhere(authorized),
  };
  return statusWordSet;
}

/** "not authorized", "unauthorized" and "not eligible to work": the user needs sponsorship. */
const NOT_AUTHORIZED_PHRASE =
  /\b(?:not\s+(?:currently\s+)?(?:authori[sz]ed|eligible\s+to\s+work)|unauthori[sz]ed)\b/;

/**
 * What comes right after a citizenship word and starts the country it belongs to: "of", "from",
 * "is", ":" or a dash ("~" stands for a spaced dash in the text a clause is read from).
 */
const CITIZENSHIP_INTRO = /^\s*(?::|~|(?:of|from|is|are)\b)\s*/;
/** The same for a residence word, which also takes "in". */
const RESIDENCE_INTRO = /^\s*(?::|~|(?:of|from|in|is|are)\b)\s*/;
/**
 * The same for an authorized phrase or a "no sponsorship" phrase: "in", "for", "within", ":" or a
 * dash, after an optional "required" or "needed" and before an optional "any" or "all". Group 1 is
 * the word, when there is one.
 */
const AUTHORIZED_INTRO =
  /^\s*(?:(?:is|are)\s+)?(?:(?:required|needed|necessary)\s+)?(?::|~|(in|for|within)\b)\s*(?:(?:any|all)\s+)?/;
/** "in" followed by a country, further on: "authorized for any employer in the US". Global: `matchAll` only. */
const IN_INTRO = /(?<![\p{L}\p{N}])in(?![\p{L}\p{N}])\s*/gu;
/** The most later "in" a phrase tries, and the most phrases read in a clause. */
const MAX_LATER_INTROS = 4;
/** A form answer where a country was asked for: "Authorized to work: Yes". */
const YES_ANSWER = /^\s*(?:yes|y|true|ok|okay)\b/i;

/**
 * One clause of a visa status as two strings of the same length: the folded text with its capitals
 * (for country codes such as "SG" and "NZ") and the lower-case copy every pattern runs on. A spaced
 * dash is written "~". A piece that is read is blanked out of both, so nothing is read twice and
 * indices hold.
 */
interface Clause {
  low: string;
  cased: string;
}

interface Range {
  start: number;
  end: number;
}

function prepareClause(text: string): Clause {
  const cased = stripVisaPunctuation(foldTextKeepingCase(text).replace(/\s+-+\s+/g, " ~ "));
  const low = cased.toLowerCase();
  // Lower-casing keeps the length of folded text; if it ever doesn't, the capitals are given up.
  return low.length === cased.length ? { low, cased } : { low, cased: low };
}

function blankOut(clause: Clause, start: number, end: number): void {
  clause.low = blank(clause.low, start, end);
  clause.cased = blank(clause.cased, start, end);
}

/** Blank out every match of a global `pattern`; the ranges that matched. */
function blankMatches(clause: Clause, pattern: RegExp): Range[] {
  const ranges = [...clause.low.matchAll(pattern)].map(
    (match): Range => ({ start: match.index, end: match.index + match[0].length }),
  );
  for (const { start, end } of ranges) blankOut(clause, start, end);
  return ranges;
}

/** Blank out a word (up to a few times); the ranges that matched. */
function blankWordRanges(clause: Clause, pattern: RegExp): Range[] {
  const ranges: Range[] = [];
  for (let read = 0; read < MAX_WORDS_PER_CLAUSE; read += 1) {
    const match = pattern.exec(clause.low);
    if (match === null) break;
    const range = { start: match.index, end: match.index + match[0].length };
    ranges.push(range);
    blankOut(clause, range.start, range.end);
  }
  return ranges;
}

/** Blank out a word (up to a few times); true when it was there. */
function blankWord(clause: Clause, pattern: RegExp): boolean {
  return blankWordRanges(clause, pattern).length > 0;
}

/** A clause with no lower-case letters. */
const isCapitals = (clause: Clause): boolean => !/\p{Ll}/u.test(clause.cased);

/** What a clause ends with when it answers a question "No": ": no", "? N/A", "- none", ": false". */
const TRAILING_NO =
  /[:?~]\s*(?:no|none|n\/a|na|not applicable|false|n)(?:\s+(?:needed|required|necessary))?[\s!]*$/;

interface Reading {
  /** Countries where the user can work, in the order they were found. */
  countries: string[];
  sawVisa: boolean;
  /** The countries the visas seen belong to. */
  visaCountries: string[];
  needsSponsor: boolean;
  abroad: boolean;
  citizenAtHome: boolean;
  residentAtHome: boolean;
  authorizedAtHome: boolean;
}

const emptyReading = (): Reading => ({
  countries: [],
  sawVisa: false,
  visaCountries: [],
  needsSponsor: false,
  abroad: false,
  citizenAtHome: false,
  residentAtHome: false,
  authorizedAtHome: false,
});

function mergeReading(into: Reading, from: Reading): void {
  into.countries.push(...from.countries);
  into.visaCountries.push(...from.visaCountries);
  into.sawVisa ||= from.sawVisa;
  into.needsSponsor ||= from.needsSponsor;
  into.abroad ||= from.abroad;
  into.citizenAtHome ||= from.citizenAtHome;
  into.residentAtHome ||= from.residentAtHome;
  into.authorizedAtHome ||= from.authorizedAtHome;
}

/** The last word of `text`, lower-case and without punctuation; "" when there is none. */
function lastWord(text: string): string {
  const words = text.match(/[^\s~]+/g);
  return (words?.[words.length - 1] ?? "").replace(EDGE_PUNCTUATION, "").toLowerCase();
}

interface StatusContext {
  caps: boolean;
  /** A bracket beside the clause names something that couldn't be read: home doesn't stand in for it. */
  noHome: boolean;
}

/**
 * Read each occurrence of a status word ("citizen", "permanent resident") and the country it
 * belongs to: the one named right before it, else the one after "of", "from", "is", ":" or a dash
 * (and "in" for residence), else one written straight after it ("Citizen India"). A word with no
 * country beside it is "at home". A word with a name beside it that isn't a country the tables know
 * ("Klingon citizen", "Citizen of Narnia") says nothing, so it is never read as home.
 */
function readStatusWords(
  clause: Clause,
  pattern: RegExp,
  intro: RegExp,
  context: StatusContext,
): { named: NamedCountries; atHome: boolean } {
  const named = emptyNamed();
  let atHome = false;
  for (let read = 0; read < MAX_WORDS_PER_CLAUSE; read += 1) {
    const match = pattern.exec(clause.low);
    if (match === null) break;
    const start = match.index;
    const end = start + match[0].length;

    const before = countriesBefore(clause.cased.slice(0, start), { caps: context.caps });
    if (before !== null) {
      addNamed(named, before.named);
      blankOut(clause, before.start, end);
      continue;
    }

    let unread = false;
    let stop = end;
    const introduced = intro.exec(clause.low.slice(end));
    if (introduced !== null) {
      stop = end + introduced[0].length;
      const tail = clause.cased.slice(stop);
      const after = countriesAfter(tail, { caps: context.caps });
      if (after !== null) {
        addNamed(named, after.named);
        blankOut(clause, start, stop + after.end);
        continue;
      }
      unread = /\p{L}/u.test(tail);
    } else {
      const straight = countriesAfter(clause.cased.slice(end), {
        caps: context.caps,
        strict: true,
      });
      if (straight !== null) {
        addNamed(named, straight.named);
        blankOut(clause, start, end + straight.end);
        continue;
      }
      const previous = lastWord(clause.cased.slice(0, start));
      unread = previous !== "" && !wordSets().filler.has(previous);
    }
    if (!unread && !context.noHome) atHome = true;
    blankOut(clause, start, stop);
  }
  return { named, atHome };
}

/**
 * The countries an authorized phrase or a "no sponsorship" phrase names: after "in", "for",
 * "within", ":" or a dash, straight after it, or (for an authorized phrase) straight before it:
 * "Right to work: UK", "UK right to work", "authorized to work for any US employer". `unread` is
 * true when it names a place that couldn't be read ("in Narnia"), so the user's own country doesn't
 * stand in for it.
 */
function readAuthorizedCountries(
  clause: Clause,
  phrases: readonly Range[],
  noVisaPhrases: readonly Range[],
  caps: boolean,
): { named: NamedCountries; unread: boolean } {
  const named = emptyNamed();
  let unread = false;
  const ranges = [
    ...phrases.map((range) => ({ ...range, phrase: true })),
    ...noVisaPhrases.map((range) => ({ ...range, phrase: false })),
  ];
  for (const { start, end, phrase } of ranges.slice(0, MAX_WORDS_PER_CLAUSE)) {
    let found = false;
    const introduced = AUTHORIZED_INTRO.exec(clause.low.slice(end));
    if (introduced !== null) {
      const stop = end + introduced[0].length;
      const tail = clause.cased.slice(stop);
      const after = countriesAfter(tail, { caps });
      if (after !== null) {
        addNamed(named, after.named);
        blankOut(clause, stop, stop + after.end);
        found = true;
      } else if (/\p{L}/u.test(tail) && introduced[1] !== "for" && !YES_ANSWER.test(tail)) {
        unread = true;
      }
    } else if (phrase) {
      const straight = countriesAfter(clause.cased.slice(end), { caps, strict: true });
      if (straight !== null) {
        addNamed(named, straight.named);
        blankOut(clause, end, end + straight.end);
        found = true;
      }
    }
    if (!found && !unread) {
      // "authorized for any employer in the US", "no sponsorship needed while in Germany".
      const later = clause.low.slice(end);
      let tried = 0;
      for (const match of later.matchAll(IN_INTRO)) {
        if (tried >= MAX_LATER_INTROS) break;
        tried += 1;
        const stop = end + (match.index ?? 0) + match[0].length;
        const after = countriesAfter(clause.cased.slice(stop), { caps });
        if (after === null) continue;
        addNamed(named, after.named);
        blankOut(clause, stop, stop + after.end);
        found = true;
        break;
      }
    }
    if (found || !phrase) continue;
    const before = countriesBefore(clause.cased.slice(0, start), { caps, strict: true });
    if (before !== null) {
      addNamed(named, before.named);
      blankOut(clause, before.start, start);
    }
  }
  return { named, unread };
}

/** What `readClause` is given: the text of a clause, and whether a bracket beside it names an unreadable place. */
interface ClauseInput {
  text: string;
  noHome: boolean;
}

/** Read one clause into `reading`. A clause that says a status isn't held, or isn't the user's, adds nothing. */
function readClause(input: ClauseInput, reading: Reading): void {
  const clause = prepareClause(input.text);
  if (clause.low === "") return;
  const caps = isCapitals(clause);
  const words = statusWords();
  const local = emptyReading();

  // 1. "not authorized": sponsorship is needed.
  if (NOT_AUTHORIZED_PHRASE.test(clause.low)) {
    local.needsSponsor = true;
    mergeReading(reading, local);
    return;
  }

  // 2. A "no" about sponsorship or visas: the user is authorized. The matched words come out, so
  // "No H-1B needed" sees no visa.
  const noVisaPhrases: Range[] = [];
  for (const pattern of visaPatterns().noVisaNeeded) {
    noVisaPhrases.push(...blankMatches(clause, pattern));
  }

  // 3. A permit named with an empty or negated answer ("Work permit: N/A") isn't held.
  for (const { index, length } of readPermits(clause.low, { onlyNegated: true }).negated) {
    blankOut(clause, index, index + length);
  }

  // 4. A status, a permit or an authorization answered "No" ("Green card: No", "UK citizen? No")
  // says nothing: the user doesn't hold it.
  if (TRAILING_NO.test(clause.low)) return;

  // 5. "Authorized to work": the user is authorized, in the country named beside it or at home.
  const phrases = blankWordRanges(clause, words.authorized);
  if (phrases.length > 0 || noVisaPhrases.length > 0) {
    const authorized = readAuthorizedCountries(clause, phrases, noVisaPhrases, caps);
    local.countries.push(...residenceReach(authorized.named));
    const named = authorized.named.countries.length + authorized.named.areas.length > 0;
    if (!named && !authorized.unread && !input.noHome) local.authorizedAtHome = true;
  }

  // 6. A status not held yet, or no longer, or a negated one: the clause says nothing.
  if (
    words.notHeld.test(clause.low) ||
    without(clause.low, NOT_A_CITIZEN).found ||
    without(clause.low, NOT_A_STATUS).found
  ) {
    return;
  }

  // 7. Permits. A residence permit adds its country; a visa is seen, with its country.
  const permits = readPermits(clause.low);
  for (const { permit, index, length } of permits.found) {
    blankOut(clause, index, index + length);
    if (permit.kind === "residence") {
      if (permit.country !== null) local.countries.push(permit.country);
    } else {
      local.sawVisa = true;
      if (permit.country !== null) local.visaCountries.push(permit.country);
    }
  }

  // 8. Citizenship, expanded by free movement.
  const context: StatusContext = { caps, noHome: input.noHome };
  const citizen = readStatusWords(clause, words.citizenship, CITIZENSHIP_INTRO, context);
  local.countries.push(...citizenReach(citizen.named));
  if (citizen.atHome) local.citizenAtHome = true;

  // 9. Permanent residence, as it is.
  const resident = readStatusWords(clause, words.residence, RESIDENCE_INTRO, context);
  local.countries.push(...residenceReach(resident.named));
  if (resident.atHome) local.residentAtHome = true;

  // 10. Needing sponsorship, and for jobs abroad. A negation or an empty answer beside the
  // sponsorship wording ("Sponsorship: N/A") makes it unclear, so it never reads as a need.
  if (blankWord(clause, words.needsSponsor) && !NEGATION_OR_EMPTY.test(clause.low)) {
    local.needsSponsor = true;
  }
  if (words.abroad.test(clause.low)) local.abroad = true;

  mergeReading(reading, local);
}

// --- splitting a visa status into clauses -------------------------------------

/** Dotted abbreviations ("U.S.", "u.k.", "U.S.A."): closed up so their dots don't end a clause. */
const DOTTED_ABBREVIATION = /\b(?:\p{L}\.){2,}/gu;
/** Titles whose dot doesn't end a clause: "St. Lucia", "Mt. Everest". */
const TITLE_DOT = /\b(st|mt|mr|dr|ste)\.\s/giu;
const CLAUSE_SPLIT = /([;,()[\]|\r\n]|\.\s)/;
/** The splits that leave a list of countries in one piece: a comma or a bracket. */
const LIST_DELIMITERS: readonly string[] = [",", "(", ")", "[", "]"];

/** What the clause reader needs to know about one piece of a status, to join the pieces that belong together. */
interface PieceInfo {
  /** The piece names countries and nothing else: "US", "Italian", "Germany and France". */
  bare: boolean;
  /** A citizenship, residence or authorized word, or a "no sponsorship" phrase. */
  hasWord: boolean;
  /** A word the clause reader acts on, or a permit. */
  interpreted: boolean;
  /** A citizenship or residence word with no country introduced after any of them. */
  statusWithoutCountry: boolean;
  /** The piece ends in a list of countries introduced by a status word: "Citizen: US", "Eligible to work in the UK". */
  endsInList: boolean;
}

/** Where the last match of a global pattern ends, or -1. */
function lastMatchEnd(pattern: RegExp, text: string): number {
  let end = -1;
  for (const match of text.matchAll(pattern)) end = (match.index ?? 0) + match[0].length;
  return end;
}

function describePiece(text: string): PieceInfo {
  const clause = prepareClause(text);
  const caps = isCapitals(clause);
  const words = statusWords();
  const { noVisaNeededAny } = visaPatterns();
  const isStatus = words.citizenship.test(clause.low) || words.residence.test(clause.low);
  const hasWord = isStatus || words.authorized.test(clause.low) || noVisaNeededAny.test(clause.low);
  const interpreted =
    hasWord ||
    words.needsSponsor.test(clause.low) ||
    words.abroad.test(clause.low) ||
    words.notHeld.test(clause.low) ||
    readPermits(clause.low).found.length > 0;

  // Only a list of countries joins its neighbours: no status word, nothing around the names.
  const edgeless = clause.cased.replace(EDGE_PUNCTUATION, "");
  const bare =
    edgeless !== "" &&
    !interpreted &&
    !hasNoiseWord(edgeless) &&
    readCountryList(edgeless, caps) !== null;

  let statusWithoutCountry = isStatus;
  let endsInList = false;
  const kinds: [RegExp, RegExp][] = [
    [words.citizenshipAll, CITIZENSHIP_INTRO],
    [words.residenceAll, RESIDENCE_INTRO],
    [words.authorizedAll, AUTHORIZED_INTRO],
  ];
  for (const [pattern, intro] of kinds) {
    for (const match of clause.low.matchAll(pattern)) {
      const end = match.index + match[0].length;
      if (pattern !== words.authorizedAll && intro.test(clause.low.slice(end))) {
        statusWithoutCountry = false;
      }
    }
    const end = lastMatchEnd(pattern, clause.low);
    if (end < 0) continue;
    const introduced = intro.exec(clause.low.slice(end));
    if (introduced === null) continue;
    const tail = clause.cased.slice(end + introduced[0].length);
    const after = countriesAfter(tail, { caps });
    if (after !== null && !/[\p{L}\p{N}]/u.test(tail.slice(after.end))) endsInList = true;
  }
  return { bare, hasWord, interpreted, statusWithoutCountry, endsInList };
}

interface Piece extends ClauseInput {
  /** The splitter that came before this piece: "" for the first. */
  delimiter: string;
  info: PieceInfo;
}

/**
 * The text split into clauses on ";", ",", brackets, "|", new lines and ". ", then the pieces that
 * belong together joined again:
 * - a list of countries beside a citizenship or residence word: "US, UK citizen", "Italian, US
 *   citizen", "Citizen: US, Canada";
 * - a bracket with a country right after a status or authorized word: "Citizen (India)", "Authorised
 *   to work (UK)" read as "Citizen: India".
 * A bracket that names something unreadable after such a word is noted, so home doesn't stand in
 * for it. Dotted abbreviations ("U.S.", "u.k.") are closed up first, and a title's dot ("St.
 * Lucia") doesn't end a clause.
 */
function statusClauses(visaStatus: string): ClauseInput[] {
  const text = visaStatus
    .slice(0, MAX_STATUS_LENGTH)
    .replace(DOTTED_ABBREVIATION, (abbreviation) => abbreviation.replace(/\./g, ""))
    .replace(TITLE_DOT, "$1 ");
  const parts = text.split(CLAUSE_SPLIT);
  const pieces: Piece[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const segment = parts[index] ?? "";
    if (segment.trim() === "") continue;
    let delimiter = index === 0 ? "" : (parts[index - 1] ?? "");
    const info = describePiece(segment);
    const previous = pieces[pieces.length - 1];
    const joins = previous !== undefined && LIST_DELIMITERS.includes(delimiter);

    if (joins && info.bare && previous.info.endsInList) {
      // "Citizen: US, Canada": more of the list.
      previous.text += ` and ${segment}`;
      continue;
    }
    if (joins && info.bare && previous.info.hasWord && (delimiter === "(" || delimiter === "[")) {
      // "Citizen (India)": the bracket holds the country.
      previous.text += `: ${segment}`;
      previous.info.endsInList = true;
      continue;
    }
    if (
      joins &&
      (delimiter === "(" || delimiter === "[") &&
      !info.bare &&
      !info.interpreted &&
      previous.info.hasWord &&
      !previous.info.endsInList &&
      /\p{Lu}/u.test(segment)
    ) {
      // "Citizen (Narnia)": a capitalised name the reader can't place, so home can't stand in for it.
      previous.noHome = true;
    }

    let joined = segment;
    if (info.statusWithoutCountry) {
      // "US, UK citizen": the list before the word belongs to it.
      let before = pieces[pieces.length - 1];
      while (
        before !== undefined &&
        before.info.bare &&
        LIST_DELIMITERS.includes(delimiter) &&
        before.delimiter !== "(" &&
        before.delimiter !== "["
      ) {
        joined = `${before.text} and ${joined}`;
        delimiter = before.delimiter;
        pieces.pop();
        before = pieces[pieces.length - 1];
      }
    }
    pieces.push({ text: joined, noHome: false, delimiter, info });
  }
  return pieces.map(({ text: piece, noHome }) => ({ text: piece, noHome }));
}

/**
 * Where a user can work, read from free text: a visa status ("Indian citizen; need sponsorship
 * abroad") and the country they live in. Each clause is read on its own. Citizenship reaches its
 * free-movement area, permanent residence and a residence permit reach one country, and a visa
 * reaches none (the holder still needs one). With a visa status that names no country, the user's
 * own country is used when the text says they are a citizen, a resident or authorized there, or
 * need sponsorship for jobs abroad; a bare "needs sponsorship" names no country. A citizen with no
 * country named is a citizen of their own country, so they reach its free-movement area; a resident
 * or an authorized user is read at home only.
 *
 * Text that says nothing usable, or contradicts itself (a visa for a country the user is also a
 * citizen of), is `{ countries: [], known: false }`.
 */
export function inferWorkRights(visaStatus: string, country: string): WorkRights {
  if (typeof visaStatus !== "string") return unknownRights();
  const reading = emptyReading();
  for (const clause of statusClauses(visaStatus)) readClause(clause, reading);

  const countries = new Set(reading.countries);
  const heldAtHome =
    reading.residentAtHome || reading.authorizedAtHome || (reading.needsSponsor && reading.abroad);
  if ((reading.citizenAtHome || heldAtHome) && !reading.sawVisa) {
    const home = homeCountries(country);
    // A citizen with no country named is a citizen of the home country, so they reach its
    // free-movement area, as a named citizenship does. Residence and authorization stay at home.
    if (reading.citizenAtHome) {
      for (const code of citizenReach({ countries: home, areas: [] })) countries.add(code);
    }
    if (heldAtHome) for (const code of home) countries.add(code);
  }

  if (reading.sawVisa && reading.visaCountries.some((code) => countries.has(code))) {
    return unknownRights();
  }
  return {
    countries: [...countries],
    known: countries.size > 0 || reading.sawVisa || reading.needsSponsor,
  };
}

function profileText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Where the profile says the user can work: the saved `location.work_countries` when it names any
 * (known); else what `location.visa_status` (or `matching.visa_status`) says, read with
 * `location.country`. No profile gives `{ countries: [], known: false }`.
 */
export function workRights(profile: Profile | null): WorkRights {
  if (!profile) return unknownRights();
  const saved = cleanCountryCodes(profile.location?.work_countries);
  if (saved.length > 0) return { countries: saved, known: true };
  const visaStatus =
    profileText(profile.location?.visa_status) || profileText(profile.matching?.visa_status);
  return inferWorkRights(visaStatus, profileText(profile.location?.country));
}
