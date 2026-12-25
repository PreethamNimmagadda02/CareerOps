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
import { FREE_MOVEMENT_AREAS, freeMovementCountries, sovereignOf } from "./geo/free-movement.js";
import { placeInfo } from "./geo/places.js";
import { regionMembers } from "./geo/regions.js";
import { subdivisionCountriesForCode } from "./geo/subdivisions.js";
import {
  BIRTHRIGHT_CITIZENSHIP,
  WORK_PERMITS,
  WORK_RIGHTS_WORDS,
  type WorkPermit,
} from "./geo/work-permits.js";
import type { Profile } from "./profile-store.js";

export type SponsorshipNeed = "needs" | "no_need" | "unknown";

export interface WorkRights {
  /** ISO codes where the user can work without sponsorship. */
  countries: string[];
  /** False when the profile doesn't say enough; then nothing blocks on sponsorship. */
  known: boolean;
  /**
   * The user's home countries, when the visa status only talks about needing a visa somewhere else
   * ("Need an H-1B to work in the US", from someone in India): it says nothing about home, so a job
   * there never blocks on sponsorship. Absent otherwise.
   */
  homeUnsaid?: string[];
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
 * applicable", "No", and "visa", "permit", "status", "holder" or "sponsorship" may come first ("Skilled
 * Worker visa: N/A", "Tier 2 sponsorship: No"). After a colon, question mark or dash, "not yet",
 * "never", "pending", "in process", "applied", "applying" and "waiting" are answers too: the permit
 * isn't held yet. A bracket can hold the answer ("Work permit (N/A)"). "~" stands for a spaced dash in
 * the text a clause is read from. The answer must end the text or sit before ";", ",", a bracket or
 * "|", so "no longer" and "no green card" aren't one.
 */
const ANSWER = String.raw`\s*(?:(?:visa|permit|status|holder|sponsor\w*)\s*)?(?:(?:[:?~]\s*)?(?:no|none|n\/a|na|not applicable|false|n)|[:?~]\s*(?:not yet|never|pending|in process|applied|applying|waiting)|[([]\s*(?:no|none|n\/a|na|not applicable|false|n)\s*[)\]])(?:\s+(?:needed|required|necessary))?(?=\s*(?:$|[;,()[\]|]))`;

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

/** Status words beside the table's citizenship and residence words: what a "no" can't reach across. */
const STATUS_HOLDER_WORDS: readonly string[] = ["resident", "residents", "green card"];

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
  // What an answer ("visa: no", "H-1B: no") can be about: sponsorship or a visa, with or without the
  // permit's name before it ("Skilled Worker visa: No"), or a visa type the table marks as answered.
  // A bare name outside those ("Work permit: No") is answered by the permit reader, which reads nothing.
  const answeredKeys = [
    ...new Set(
      permitMatchers()
        .filter(({ permit }) => permit.answeredNo === true)
        .map(({ key }) => escapeRegExp(key)),
    ),
  ];
  const answeredTopic = String.raw`(?:(?:(?:${keys(false).join("|")})\s+)?(?:sponsor\w*|visas?)|${answeredKeys.join("|")})`;
  const visaWordNames = keys(true).join("|");
  // A status word the "no" can't reach across: "Not a US citizen on F-1" negates the citizenship,
  // never the visa after it.
  const statusWord = [
    ...WORK_RIGHTS_WORDS.citizenship,
    ...WORK_RIGHTS_WORDS.residence,
    ...STATUS_HOLDER_WORDS,
  ]
    .map((word) => escapeRegExp(normaliseVisaStatus(word)))
    .join("|");
  const noVisaNeeded = [
    // "no sponsorship", "not on a visa", "without H-1B", "don't need sponsorship"
    new RegExp(
      String.raw`\b(?:no|not|without|never|dont|do not|doesnt|does not|wont|will not)\b(?:(?!\b(?:${statusWord})\b)[^,;]){0,20}\b${visaTopic}\b`,
      "g",
    ),
    // "sponsorship not required", "visa sponsorship: not needed", "sponsorship isn't necessary"
    new RegExp(
      String.raw`\b${visaTopic}\b[^,;?]{0,20}\b(?:not|isnt|arent|no longer|never)\s+(?:be\s+)?(?:required|needed|necessary)\b`,
      "g",
    ),
    // "requires sponsorship? no", "visa: no"
    new RegExp(String.raw`\b${answeredTopic}\b[^,;?:]{0,20}[?:]\s*no\b(?!\s+longer)`, "g"),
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
  "conditional",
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

const LIST_SEPARATOR = /\s*(?:\b(?:and|or)\b|&|\/)\s*/i;

/**
 * Every country a list names, split on "and", "or", "&" and "/"; null unless each piece names one. The
 * whole text is tried first, so "Trinidad and Tobago" is one country.
 */
function readCountryList(text: string, caps: boolean): NamedCountries | null {
  const whole = readCountryPiece(text, caps);
  if (whole !== null) return whole;
  const pieces = text.split(LIST_SEPARATOR);
  // A list starts with a country: "CITIZEN OR PR" is no list of Puerto Rico.
  if (pieces[0]?.trim() === "") return null;
  const named = emptyNamed();
  for (const piece of pieces) {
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

/**
 * A bare two-letter capital code ("ID", "IT", "CA") read straight after a word counts only when it
 * ends the clause or is followed by a separator, a citizenship or residence word or an authorized
 * phrase: "Citizen ID holder" isn't Indonesia. Anything else stands alone.
 */
function codeStandsAlone(read: string, rest: string): boolean {
  if (!/^[A-Z]{2}$/.test(read.trim())) return true;
  const next = rest.trimStart();
  if (next === "" || !/^[\p{L}\p{N}]/u.test(next)) return true;
  const low = next.toLowerCase();
  const words = statusWords();
  return [words.citizenship, words.residence, words.authorized].some(
    (pattern) => pattern.exec(low)?.index === 0,
  );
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
    if (options.strict && !codeStandsAlone(slice, text.slice(end))) continue;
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

/**
 * More ways to say a status isn't held yet ("PR in progress", "green card not yet", "not yet a
 * citizen"), beside the table's own words. Such a phrase cancels only the status it sits next to, not
 * the rest of the clause ("US citizen - clearance in progress" is still a US citizen).
 */
const NOT_HELD_PHRASE = /\b(?:in progress|in review|under review|in limbo|in the works|not yet)\b/;
/** Words that end the stretch a "not yet" or "in progress" reaches. */
const NOT_HELD_STOP = /^(?:but|and|or|with|while|also|plus|~)$/;
/** The most words either side of a "not yet" or "in progress" that it can cancel. */
const NOT_HELD_REACH = 4;

/** "not authorized", "unauthorized" and "not eligible to work": the user needs sponsorship. */
const NOT_AUTHORIZED_PHRASE =
  /\b(?:not\s+(?:currently\s+)?(?:authori[sz]ed|eligible\s+to\s+work)|unauthori[sz]ed)\b/;

/**
 * What comes right after a citizenship word and starts the country it belongs to: "of", "from",
 * "is", ":", "?" or a dash ("~" stands for a spaced dash in the text a clause is read from).
 */
const CITIZENSHIP_INTRO = /^\s*(?::|\?|~|(?:of|from|is|are)\b)\s*/;
/** The same for a residence word, which also takes "in". */
const RESIDENCE_INTRO = /^\s*(?::|\?|~|(?:of|from|in|is|are)\b)\s*/;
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

/** What a clause ends with when it answers a question "No": ": no", "? N/A", "- none", ": false", ": not yet". */
const TRAILING_NO =
  /[:?~]\s*(?:no|none|n\/a|na|not applicable|false|n|not yet|never|pending|in process|applied|applying|waiting)(?:\s+(?:needed|required|necessary))?[\s!]*$/;

interface Reading {
  /** Countries where the user can work, in the order they were found. */
  countries: string[];
  sawVisa: boolean;
  /** The countries the visas seen belong to. */
  visaCountries: string[];
  needsSponsor: boolean;
  /** The countries a visa or a need for sponsorship is about, a region's members included. */
  needPlaces: string[];
  /** A visa that names no country, and so may be the one the user holds at home. */
  visaUnplaced: boolean;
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
  needPlaces: [],
  visaUnplaced: false,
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
  into.needPlaces.push(...from.needPlaces);
  into.visaUnplaced ||= from.visaUnplaced;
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
  /** The countries the profile says the user lives in. */
  home: readonly string[];
  /** A bracket beside the clause names something that couldn't be read: home doesn't stand in for it. */
  noHome: boolean;
}

/**
 * What follows an introducing word ("of", ":", a dash, "in", "for") in a status:
 * - "named": a country, an area or (for authorization and residence) a city or state that names one;
 * - "unread": a place that can't be read as one country (a region, "Other", "of Narnia"), so the user's
 *   own country doesn't stand in for it;
 * - "none": no place at all ("this country", "the future", "needed", "Yes"), so it does. After a status
 *   word's ":", "?", dash or "is" (`answer`), only a plain yes-type answer is "none"; any other text
 *   that names no country is "unread".
 */
type Tail =
  | {
      kind: "named";
      named: NamedCountries;
      end: number;
      /** The user's own country is named too: "this country and Canada". */
      home?: boolean;
    }
  | { kind: "unread" }
  | { kind: "none" };

interface TailOptions {
  caps: boolean;
  /** After "of" or "from", a name that isn't a country is unreadable, not nothing ("Citizen of Narnia"). */
  ofIntro?: boolean;
  /** A citizenship: a city or a state names no country to be a citizen of. */
  citizenship?: boolean;
  /**
   * An answer to a citizenship or residence question, after ":", "?", a dash or "is": a plain
   * yes-type answer leaves it at home, with what may follow it (`readAfterYes`); other text that
   * names no country is unreadable.
   */
  answer?: boolean;
  /**
   * The countries the profile says the user lives in. In an answer, a US state code is home for a
   * user in the US, and "native" or "<demonym>-born" count only for the user's own country.
   */
  home?: readonly string[];
}

/**
 * "other", "another", "dual", "unknown", "prefer not to say": a country that isn't named, so it can't
 * be home. This is what an authorization or a "no sponsorship" phrase checks; an answer about
 * citizenship or residence is stricter (`yesAnswer`).
 */
const UNPLACED_TAIL =
  /^(?:(?:an?|the|any|some|one)\s+)?(?:other|another|different|foreign|various|multiple|several|dual|unknown|tbd|unsure|not sure|stateless|refugee|asylum|worldwide|global|anywhere|international|prefer not to say|declined?\s+to\s+(?:state|answer|say|disclose)|not disclosed|private|confidential)\b/i;
/**
 * The plain yes-type answers to "Citizen?" or "PR:", the only words after ":", "?", a dash or "is"
 * that leave a citizenship or residence at home: yes, holder, valid, approved, full, unrestricted,
 * fine, naturalized, (by) birth, active, lawful, conditional, "since 2019", a year, "10 years".
 * "native" is read on its own (`NATIVE_LEAD`). The need words ("no sponsorship needed", "needs
 * sponsorship", "not an issue") are what a sponsorship phrase leaves behind.
 */
const YES_WORDS = String.raw`yes|y|true|holder|approved|valid|granted|confirmed|here|full|unrestricted|no\s+restrictions?|ok|okay|fine|naturali[sz]ed|natural\s*born|born|(?:by\s+|since\s+)?birth|birthright|active|lawful|legal|current|currently|permanent|conditional|need(?:ed|s|ing)?|require(?:d|s)?|requiring|necessary|not\s+(?:needed|required|necessary)|(?:not\s+)?an?\s+(?:issue|problem)|since\s+\d{4}|\d{4}|\d{1,3}\s*\+?\s*years?`;
/**
 * The need words among them. What follows one is about the sponsorship, not the status ("Citizen:
 * needs sponsorship for jobs in Canada"), so it isn't read.
 */
const NEED_WORD =
  /(?<![\p{L}\p{N}])(?:need(?:ed|s|ing)?|require(?:d|s)?|requiring|necessary|issue|problem)(?![\p{L}\p{N}])/iu;
/** Words that can follow a yes-type answer without changing it: "Yes I am", "full work rights", "valid until 2030". */
const YES_FILLER_WORDS = String.raw`i|im|am|we|are|is|it|a|an|the|do|have|hold|work|working|rights?|to|status|until|till|through`;

let yesAnswerPattern: RegExp | null = null;

/**
 * A plain yes-type answer at the start of the text, with any more of them and their filler words
 * after it: "Yes", "Yes I am", "Full work rights", "Since 2019". What follows is read on its own
 * (`readAfterYes`). Built on first use; no g flag, so it holds no state.
 */
function yesAnswer(): RegExp {
  yesAnswerPattern ??= new RegExp(
    String.raw`^(?:${YES_WORDS})(?![\p{L}\p{N}])(?:[^\p{L}\p{N}]*(?:${YES_WORDS}|${YES_FILLER_WORDS})(?![\p{L}\p{N}]))*`,
    "iu",
  );
  return yesAnswerPattern;
}

/**
 * What comes between a yes-type answer and the rest of it: punctuation ("Yes - Canada", "Yes
 * (Australia)"), a conjunction (group 1: "Yes and Canada", "Yes but need sponsorship"), and "in",
 * "of" or "from" (group 2: "granted in Canada").
 */
const AFTER_YES =
  /^[^\p{L}\p{N}&]*(?:(and|plus|but|so|though|however|&)(?![\p{L}\p{N}]))?[^\p{L}\p{N}]*(?:(in|of|from)(?![\p{L}\p{N}])\s*)?/iu;
/**
 * The rest of an answer that withholds it: "no", "not", "n/a", "see resume", "ask me", "on request",
 * "born in"; or denies it: "non-US", "alien", "revoked", "renounced", "abandoned", "surrendered",
 * "lost" (but not "resident alien": `RESIDENT_WORD`). A "?" doubts it wherever it stands (`readAfterYes`).
 */
const WITHHOLDING =
  /(?<![\p{L}\p{N}])(?:no|not|n\/a|na|see|ask|(?:on|upon)\s+request|born\s+in|non(?:\p{L}{2,})?|aliens?|revoked|renounced|abandoned|surrendered|lost)(?![\p{L}\p{N}])/iu;
/**
 * "resident", which an answer says again beside its status words ("Yes - CA resident"), or "resident
 * alien", a green card holder. Global: `matchAll` only.
 */
const RESIDENT_WORD = /(?<![\p{L}\p{N}])residents?(?:\s+aliens?)?(?![\p{L}\p{N}])/gu;
/** A conjunction at the start of the text, punctuation aside: "but need sponsorship", "& valid". */
const CONJUNCTION_LEAD = /^[^\p{L}\p{N}&]*(?:and|plus|but|so|though|however|&)(?![\p{L}\p{N}])/iu;
/** A two-letter word at the start of the text, punctuation aside: "CA", "(MA)". */
const CODE_LEAD = /^[^\p{L}\p{N}]*(\p{L}{2})(?![\p{L}\p{N}])/u;
/** A two-letter word right after the text's first word: "IT" in "Yes - IT since 2010". */
const CODE_AFTER_FIRST_WORD = /^[\p{L}\p{N}]+[^\p{L}\p{N}]+(\p{L}{2})(?![\p{L}\p{N}])/u;
/** What may follow an English word for it to stand as a code: "since", a year or a conjunction. */
const AFTER_LOOKALIKE_CODE =
  /^[^\p{L}\p{N}&]*(?:since|\d{4}|and|plus|but|so|though|however|&)(?![\p{L}\p{N}])/iu;
/** "resident" at the start of the text. */
const RESIDENT_LEAD = /^residents?(?![\p{L}\p{N}])/iu;
/** "native" at the start of an answer: a yes alone, or before the user's own demonym ("Native American"). */
const NATIVE_LEAD = /^native(?![\p{L}\p{N}])/iu;
/** A yes-type answer that ends in "born" or "birth": a place after "in" is where, not the citizenship. */
const BORN_END = /(?:born|birth)\s*$/i;
/** A country written against "born" in an answer, its hyphen gone: "US-born" is "USborn". */
const BORN_IN = /^(\p{L}{2,})born(?![\p{L}\p{N}])/iu;
/**
 * "this country", "my home country", "the country": the user's own country, with the country that
 * follows it, if one does. After "of", "is", ":", a comma or a dash, that country is the user's own
 * ("my home country (India)" is India); after "and" (group 1) it is another one ("this country and
 * Canada"). The pattern ends where that country would start.
 */
const SELF_LEAD =
  /^(?:(?:the|this|my|our|that)\s+(?:(?:home|current|own)\s+)*|(?:home|current|own)\s+)(?:country|nation)\b\s*(?::|~|,|\b(?:of|is)\b|(\band\b|&))?\s*/i;
/** "both the US and Canada": "both" says nothing about which countries. */
const BOTH_LEAD = /^(?:both|either)\s+/i;
/** The most words of a city, state or region name read after an introducing word. */
const MAX_PLACE_WORDS = 4;
/** Words that go before a place and say nothing about it: "the state of California", "greater London". */
const PLACE_LEAD =
  /^(?:the\s+)?(?:(?:state|province|city|county|territory|region|district)\s+of\s+(?:the\s+)?)?(?:greater\s+)?/i;

const sameValues = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * The city, state or region at the start of `text` (the longest reading wins), per the shared place
 * table, which reads any case. `region` is true when it names only a region, which is no one country.
 * A leading "the state of" or "greater" is skipped. A lower-case first word that adds nothing to the
 * reading isn't part of the place: "employer in the UK" is no city, but "new jersey" is.
 */
function placeAfter(text: string): { countries: string[]; end: number; region: boolean } | null {
  const lead = PLACE_LEAD.exec(text)?.[0].length ?? 0;
  const body = text.slice(lead);
  const words = [...body.matchAll(/\S+/g)];
  for (let count = Math.min(words.length, MAX_PLACE_WORDS); count >= 1; count -= 1) {
    const last = words[count - 1];
    if (last?.index === undefined) continue;
    const end = last.index + last[0].length;
    const info = placeInfo(body.slice(0, end));
    if (info.remote) continue;
    if (info.countries.length === 0 && info.namedCountries.length === 0) continue;
    const second = words[1];
    if (
      info.namedCountries.length > 0 &&
      count >= 2 &&
      second?.index !== undefined &&
      /^\p{Ll}/u.test(body)
    ) {
      const rest = placeInfo(body.slice(second.index, end));
      if (
        sameValues(rest.namedCountries, info.namedCountries) &&
        sameValues(rest.countries, info.countries)
      ) {
        continue;
      }
    }
    if (info.namedCountries.length > 0) {
      return { countries: [...info.namedCountries], end: lead + end, region: false };
    }
    return { countries: [], end: lead + end, region: true };
  }
  return null;
}

/** The number of words in `text`. */
const wordCount = (text: string): number => text.match(/\S+/g)?.length ?? 0;

/** `tail` with its end moved on by `by`, when it names something. */
function shiftTail(tail: Tail, by: number): Tail {
  return tail.kind === "named" ? { ...tail, end: tail.end + by } : tail;
}

/**
 * The country at the start of `text`, and the city, state or region there (read when the country,
 * if any, is a single word). A name of several words is read before a demonym that starts it:
 * "British Columbia" is not "British".
 */
function readPlaceStart(
  text: string,
  caps: boolean,
): { country: Tail | null; place: ReturnType<typeof placeAfter> } {
  const after = countriesAfter(text, { caps });
  const place =
    after === null || wordCount(text.slice(0, after.end)) === 1 ? placeAfter(text) : null;
  if (
    after !== null &&
    (place === null ||
      place.region ||
      place.end <= after.end ||
      place.countries.length !== 1 ||
      sameValues(place.countries, after.named.countries))
  ) {
    return { country: { kind: "named", named: after.named, end: after.end }, place };
  }
  return { country: null, place };
}

/** `text` with the status words an answer says again ("PR", "citizen", "resident") blanked out, so indices hold. */
function withoutStatusWords(text: string): string {
  const low = text.toLowerCase();
  if (low.length !== text.length) return text;
  const words = statusWords();
  const blanked = new Uint8Array(text.length);
  for (const pattern of [words.citizenshipAll, words.residenceAll, RESIDENT_WORD]) {
    for (const match of low.matchAll(pattern)) {
      blanked.fill(1, match.index, match.index + match[0].length);
    }
  }
  let rest = "";
  for (let i = 0; i < text.length; i++) rest += blanked[i] === 1 ? " " : text.charAt(i);
  return rest;
}

/**
 * The country code that starts `text` when the reading of `text` names it ("US since 2010" read
 * as the US), else null. A code later in the reading ("Canada and US since 2010") doesn't count.
 */
function codeStartingReading(text: string, named: NamedCountries): string | null {
  const code = CODE_LEAD.exec(text)?.[1]?.toUpperCase();
  if (code === undefined) return null;
  countryCodeSet ??= new Set(COUNTRY_CODES);
  return countryCodeSet.has(code) && named.countries.includes(code) ? code : null;
}

/**
 * True when what follows a country code in an answer leaves the code as the answer: nothing but
 * yes-type words ("since 2010", "by birth", "(naturalized)"), or a conjunction or need words that
 * end the answer and speak about the sponsorship ("but need sponsorship in Canada", "- no
 * sponsorship needed").
 */
function leavesCodeStanding(text: string): boolean {
  if (CONJUNCTION_LEAD.test(text) || NEED_WORD.test(text)) return true;
  const detail = text.replace(/^[^\p{L}\p{N}]+/u, "");
  const yes = yesAnswer().exec(detail);
  return yes !== null && !/[\p{L}\p{N}]/u.test(detail.slice(yes[0].length));
}

/** A two-letter word that starts the rest of an answer, and how it stands there. */
interface LeadingCode {
  code: string;
  end: number;
  /** Nothing but punctuation follows it as written: "Yes - CA". */
  alone: boolean;
  /** The answer's own status word follows it: "Yes - US citizen since 2010", "Yes - CA resident". */
  beforeStatus: boolean;
  /** That status word is "resident": "Yes - CA resident". */
  beforeResident: boolean;
}

/**
 * The two-letter word that starts the rest of an answer, when it is all the rest holds or stands
 * right before the answer's own status word; otherwise null. `raw` is the rest as written, `rest`
 * the same text with its status words blanked (`withoutStatusWords`).
 */
function leadingCode(raw: string, rest: string): LeadingCode | null {
  const lead = CODE_LEAD.exec(rest);
  if (lead?.[1] === undefined) return null;
  const end = lead[0].length;
  const code = lead[1].toUpperCase();
  if (!/[\p{L}\p{N}]/u.test(raw.slice(end))) {
    return { code, end, alone: true, beforeStatus: false, beforeResident: false };
  }
  const next = end + (/^\s*/u.exec(raw.slice(end))?.[0].length ?? 0);
  if (!/\p{L}/u.test(raw.charAt(next)) || rest.charAt(next) !== " ") return null;
  const beforeResident = RESIDENT_LEAD.test(raw.slice(next));
  return { code, end, alone: false, beforeStatus: true, beforeResident };
}

/** True when `code` is a US state and the user lives in the US: "CA" is California there. */
function isUsStateAtHome(code: string, home: readonly string[]): boolean {
  return home.includes("US") && subdivisionCountriesForCode(code).includes("US");
}

/**
 * The country code written in capitals right after a yes-type answer's first word ("IT" in "Yes -
 * IT since 2010", "IN" in "Yes - IN since 2010"), else null. Null too when it is home, a US state
 * for a user in the US, the answer's own status word said again ("Yes - PR since 2019"), or an
 * English word in an answer written in capitals ("Citizen: YES BY BIRTH") or before anything but
 * "since", a year or a conjunction ("Yes - IT professional", "Yes - BY birth").
 */
function codeAfterYes(body: string, options: TailOptions): string | null {
  const lead = CODE_AFTER_FIRST_WORD.exec(withoutStatusWords(body));
  const word = lead?.[1];
  if (lead === null || word === undefined || !/^\p{Lu}{2}$/u.test(word)) return null;
  countryCodeSet ??= new Set(COUNTRY_CODES);
  if (!countryCodeSet.has(word)) return null;
  const home = options.home ?? [];
  if (home.includes(word) || isUsStateAtHome(word, home)) return null;
  if (wordSets().lookalikes.has(word.toLowerCase())) {
    // N1: an English word ("BY", "IS", "IT") is no code in an answer written in capitals ("YES
    // BY BIRTH"), whatever its label, nor before other words ("Yes - IT professional").
    if (options.caps || !/\p{Ll}/u.test(body)) return null;
    const after = body.slice(lead[0].length);
    if (/[\p{L}\p{N}]/u.test(after) && !AFTER_LOOKALIKE_CODE.test(after)) return null;
  }
  return word;
}

/**
 * The rest of an answer after its yes-type words (`end`):
 * - a country there is the answer ("Yes - Canada", "granted in Canada"); after a conjunction it is
 *   named beside the user's own ("Yes and Canada"). A two-letter code that starts the rest counts
 *   only when it is all the rest holds ("Yes - CA"), stands before the status word ("Yes - US
 *   citizen since 2010"), before nothing but yes-type words ("Yes - US since 2010", "Yes - US and
 *   India by birth") or before a conjunction or need words ("Yes - US but need sponsorship in
 *   Canada"); for a user in the US, a state code there is home ("Yes - CA", "Yes - MA resident",
 *   "Yes - CA since 2019"). Any other code-led rest is unread ("Yes - US by naturalization" from a
 *   user in India): the code may be the country, and home would be a confident wrong one (S1). When
 *   the code is home, home stands. A code written in capitals right after the yes-type word that
 *   the reading doesn't count, isn't home and isn't a US state at home leaves the answer unread
 *   too, need words and a conjunction with no country after it aside ("Yes - IT since 2010" from a
 *   user in India: "IT" may be Italy, read as the filler word "it");
 * - "<country>-born" reads as it does on its own (`readBornIn`): "Yes - US-born";
 * - the answer's own status word said again is filler ("Yes - PR card", "Yes - CA resident");
 * - a conjunction with no country after it ends the answer ("Yes but need sponsorship in the US"),
 *   and need words are about the sponsorship, so home stands;
 * - a "?" anywhere doubts the answer ("Yes?"), and text that withholds is unread: "other", "dual",
 *   "prefer not to say", "no", "not", "n/a", "see resume", "ask me", "on request", "born in", or a
 *   place that isn't a country;
 * - any other detail ("Yes - card holder", "approved via marriage", "valid until Dec 2030") leaves
 *   the answer at home.
 */
function readAfterYes(body: string, end: number, options: TailOptions): Tail {
  const home = options.home ?? [];
  const between = AFTER_YES.exec(body.slice(end));
  if (between?.[2]?.toLowerCase() === "in" && BORN_END.test(body.slice(0, end))) {
    return { kind: "unread" };
  }
  // "Yes?", "Yes - Canada?": the user doubts the answer.
  if (body.includes("?")) return { kind: "unread" };
  // Minor 8: a code after the yes that the reading doesn't count leaves the answer unread.
  const stray = codeAfterYes(body, options);
  const counted = (tail: Tail): Tail =>
    stray === null || (tail.kind === "named" && tail.named.countries.includes(stray))
      ? tail
      : { kind: "unread" };
  const conjunction = between?.[1] !== undefined;
  const from = end + (between?.[0].length ?? 0);
  const raw = body.slice(from);
  const rest = withoutStatusWords(raw);
  if (!/[\p{L}\p{N}]/u.test(rest)) return counted({ kind: "none" });
  const space = /^\s*/u.exec(rest)?.[0].length ?? 0;
  const born = readBornIn(rest.slice(space), options);
  if (born !== null) return counted(shiftTail(born, from + space));
  const code = leadingCode(raw, rest);
  if (code !== null) {
    if ((code.alone || code.beforeResident) && isUsStateAtHome(code.code, home)) {
      return { kind: "none" };
    }
    countryCodeSet ??= new Set(COUNTRY_CODES);
    if (code.beforeStatus && countryCodeSet.has(code.code)) {
      const named = { countries: [code.code], areas: [] };
      return counted({ kind: "named", named, end: from + code.end, home: conjunction });
    }
  }
  const read = readTail(rest, {
    caps: options.caps,
    citizenship: options.citizenship,
    home: options.home,
  });
  if (read.kind === "named") {
    const after = rest.slice(read.end);
    const lead = /[\p{L}\p{N}]/u.test(after) ? codeStartingReading(rest, read.named) : null;
    const stateAtHome = lead !== null && isUsStateAtHome(lead, home);
    if (lead === null || (!stateAtHome && leavesCodeStanding(after))) {
      return counted({ ...read, end: from + read.end, home: read.home === true || conjunction });
    }
    // S1: a code it declines to count leaves the answer unread, unless home is what the code names
    // or, for a user in the US, a state code: then home stands, as it is no wrong country.
    if (!stateAtHome && lead !== null && !home.includes(lead)) return { kind: "unread" };
  }
  if (conjunction || NEED_WORD.test(rest)) return { kind: "none" };
  if (WITHHOLDING.test(rest) || read.kind === "unread") return { kind: "unread" };
  return counted({ kind: "none" });
}

/**
 * "<country>-born" at the start of an answer ("Citizen: US-born"), or null when it isn't there. It
 * counts when the country is the user's own or birth there makes a citizen: "Indian-born" from a
 * user in the US is no claim to Indian citizenship, so it is unread.
 */
function readBornIn(body: string, options: TailOptions): Tail | null {
  const born = BORN_IN.exec(body);
  const bornIn = born?.[1] === undefined ? null : readCountryPiece(born[1], options.caps);
  if (born === null || bornIn === null) return null;
  const home = options.home ?? [];
  const counts =
    bornIn.areas.length === 0 &&
    bornIn.countries.every(
      (country) => home.includes(country) || BIRTHRIGHT_CITIZENSHIP.includes(country),
    );
  return counts ? { kind: "named", named: bornIn, end: born[0].length } : { kind: "unread" };
}

/**
 * The rest of an answer after "native" (`end`): nothing more ("Citizen: native") leaves it at home,
 * and so does the user's own demonym ("Native American" in the US); anything else ("Native English
 * speaker") is unread.
 */
function readAfterNative(body: string, end: number, options: TailOptions): Tail {
  const rest = body.slice(end);
  if (!/[\p{L}\p{N}]/u.test(rest)) return { kind: "none" };
  const home = options.home ?? [];
  const read = countriesAfter(rest, { caps: options.caps });
  const ownDemonym =
    read !== null &&
    read.named.areas.length === 0 &&
    read.named.countries.length > 0 &&
    read.named.countries.every((country) => home.includes(country));
  return read !== null && ownDemonym
    ? { kind: "named", named: read.named, end: end + read.end }
    : { kind: "unread" };
}

function readTail(tail: string, options: TailOptions): Tail {
  // "my home country (India)": the user's own country is filler; a country after it is the one named.
  // "this country and Canada": both are.
  const self = SELF_LEAD.exec(tail);
  if (self !== null) {
    const rest = countriesAfter(tail.slice(self[0].length), { caps: options.caps });
    if (rest === null) return { kind: "none" };
    return {
      kind: "named",
      named: rest.named,
      end: self[0].length + rest.end,
      home: self[1] !== undefined,
    };
  }
  const lead = BOTH_LEAD.exec(tail)?.[0].length ?? 0;
  const body = tail.slice(lead);

  const { country, place } = readPlaceStart(body, options.caps);
  if (country !== null) return shiftTail(country, lead);
  if (!/\p{L}/u.test(body)) return { kind: "none" };
  if (UNPLACED_TAIL.test(body)) return { kind: "unread" };
  if (options.answer) {
    const born = readBornIn(body, options);
    if (born !== null) return shiftTail(born, lead);
    const native = NATIVE_LEAD.exec(body);
    if (native !== null) return shiftTail(readAfterNative(body, native[0].length, options), lead);
    const yes = yesAnswer().exec(body);
    if (yes !== null && NEED_WORD.test(yes[0])) return { kind: "none" };
    if (yes !== null) return shiftTail(readAfterYes(body, yes[0].length, options), lead);
  }
  if (place !== null) {
    if (place.region || options.citizenship) return { kind: "unread" };
    return {
      kind: "named",
      named: { countries: place.countries, areas: [] },
      end: lead + place.end,
    };
  }
  if (options.ofIntro || options.answer) return { kind: "unread" };
  return { kind: "none" };
}

/**
 * Read each occurrence of a status word ("citizen", "permanent resident") and the country it
 * belongs to: the one named right before it, else the one after "of", "from", "is", ":" or a dash
 * (and "in" for residence), else one written straight after it ("Citizen India"). A word with no
 * country beside it is "at home". A word with a place beside it that can't be read as a country
 * ("Klingon citizen", "Citizen of Narnia", "Citizen: Berlin") says nothing, so it is never read as
 * home. After ":", "?", a dash or "is", only a plain yes-type answer ("Citizen: Yes", "Citizen - no
 * sponsorship needed", "PR: since 2019") leaves it at home; a country after the yes is the one named
 * ("PR: Yes - Canada"); any other answer ("Prefer not to say", "Not specified", a misspelt country,
 * "Yes - see resume") says nothing. "this country and India" names both.
 */
function readStatusWords(
  clause: Clause,
  pattern: RegExp,
  intro: RegExp,
  context: StatusContext,
  citizenship: boolean,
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
      const tail = readTail(clause.cased.slice(stop), {
        caps: context.caps,
        ofIntro: /^\s*(?:of|from)\b/.test(introduced[0]),
        answer: !/^\s*(?:of|from|in)\b/.test(introduced[0]),
        citizenship,
        home: context.home,
      });
      if (tail.kind === "named") {
        addNamed(named, tail.named);
        // "Citizen of this country and India": the user's own country is named too.
        if (tail.home === true && !context.noHome) atHome = true;
        // "Citizen: Yes - Indian citizen": the word said again right after its country is the same
        // status, not one held at home.
        let to = stop + tail.end;
        const again = pattern.exec(clause.low.slice(to));
        if (again !== null && clause.low.slice(to, to + again.index).trim() === "") {
          to += again.index + again[0].length;
        }
        blankOut(clause, start, to);
        continue;
      }
      unread = tail.kind === "unread";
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

/** What comes after "for <country>" when the country is an employer's: "for US companies", "for any US employer". */
const EMPLOYER_AFTER =
  /^\s*(?:based\s+)?(?:compan(?:y|ies)|employers?|firms?|organi[sz]ations?|business(?:es)?|corporations?|entit(?:y|ies))\b/;

/**
 * The countries an authorized phrase or a "no sponsorship" phrase names: after "in", "for",
 * "within", ":" or a dash, straight after it, or (for an authorized phrase) straight before it:
 * "Right to work: UK", "UK right to work", "authorized to work for any US employer". `unread` is
 * true when it names a place that can't be read as a country ("in Europe", "in another country"),
 * so the user's own country doesn't stand in for it. Text that isn't a place at all ("in this
 * country", "in the future", ": Yes") isn't a reason to keep home out. `home` is true when the user's
 * own country is named beside another ("in this country and Canada").
 *
 * "for <country> companies" names where an employer is from, not where the user can work, so a
 * country after a later "in" wins ("for US companies in India" is India); without one, the employer's
 * country is read ("for any US employer" is the US).
 */
function readAuthorizedCountries(
  clause: Clause,
  phrases: readonly Range[],
  noVisaPhrases: readonly Range[],
  caps: boolean,
): { named: NamedCountries; unread: boolean; home: boolean } {
  const named = emptyNamed();
  let unread = false;
  let home = false;
  const ranges = [
    ...phrases.map((range) => ({ ...range, phrase: true })),
    ...noVisaPhrases.map((range) => ({ ...range, phrase: false })),
  ];
  for (const { start, end, phrase } of ranges.slice(0, MAX_WORDS_PER_CLAUSE)) {
    let found = false;
    let employer: { named: NamedCountries; from: number; to: number } | null = null;
    const introduced = AUTHORIZED_INTRO.exec(clause.low.slice(end));
    if (introduced !== null) {
      const stop = end + introduced[0].length;
      const tail = readTail(clause.cased.slice(stop), { caps });
      const isFor = introduced[1] === "for";
      if (tail.kind === "named") {
        if (isFor && EMPLOYER_AFTER.test(clause.low.slice(stop + tail.end))) {
          employer = { named: tail.named, from: stop, to: stop + tail.end };
        } else {
          addNamed(named, tail.named);
          home ||= tail.home === true;
          blankOut(clause, stop, stop + tail.end);
          found = true;
        }
      } else if (tail.kind === "unread" && !isFor) {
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
        const tail = readTail(clause.cased.slice(stop), { caps });
        if (tail.kind !== "named") continue;
        addNamed(named, tail.named);
        home ||= tail.home === true;
        blankOut(clause, stop, stop + tail.end);
        found = true;
        break;
      }
    }
    if (!found && employer !== null) {
      addNamed(named, employer.named);
      blankOut(clause, employer.from, employer.to);
      found = true;
    }
    if (found || !phrase) continue;
    const before = countriesBefore(clause.cased.slice(0, start), { caps, strict: true });
    if (before !== null) {
      addNamed(named, before.named);
      blankOut(clause, before.start, start);
    }
  }
  return { named, unread, home };
}

/** True when `text` names a citizenship, a residence, an authorization or a permit. */
function namesStatus(text: string): boolean {
  const words = statusWords();
  return (
    words.citizenship.test(text) ||
    words.residence.test(text) ||
    words.authorized.test(text) ||
    readPermits(text).found.length > 0
  );
}

/**
 * The words right before `from` that a "not yet" or "in progress" can cancel: up to a few, back to a
 * "but", an "and" or a dash. A dash right before it is stepped over, so "Citizen - in progress" reaches
 * "Citizen", while "US citizen - clearance in progress" reaches only "clearance".
 */
function reachBefore(text: string, from: number): Range | null {
  const tokens = [...text.slice(0, from).matchAll(/\S+/g)];
  let last = tokens.length - 1;
  if (tokens[last]?.[0] === "~") last -= 1;
  let first = last + 1;
  for (let n = 0; n < NOT_HELD_REACH && last - n >= 0; n += 1) {
    const token = tokens[last - n];
    if (token === undefined || NOT_HELD_STOP.test(token[0])) break;
    first = last - n;
  }
  const start = tokens[first]?.index;
  const tail = tokens[last];
  if (first > last || start === undefined || tail?.index === undefined) return null;
  return { start, end: tail.index + tail[0].length };
}

/** The words right after `from` that a "not yet" can cancel: up to a few, to a "but", an "and" or a dash. */
function reachAfter(text: string, from: number): Range | null {
  const tokens = [...text.slice(from).matchAll(/\S+/g)];
  let count = 0;
  while (
    count < NOT_HELD_REACH &&
    tokens[count] !== undefined &&
    !NOT_HELD_STOP.test(tokens[count]?.[0] ?? "")
  ) {
    count += 1;
  }
  const first = tokens[0]?.index;
  const last = tokens[count - 1];
  if (count === 0 || first === undefined || last?.index === undefined) return null;
  return { start: from + first, end: from + last.index + last[0].length };
}

/**
 * Take out each "not yet" or "in progress" and the status it is about: the one it introduces ("not yet
 * a citizen"), else the one right before it ("PR in progress", "Citizen - not yet approved"). Anything
 * else in the clause is read as it stands.
 */
function cancelNotHeld(clause: Clause): void {
  for (let read = 0; read < MAX_WORDS_PER_CLAUSE; read += 1) {
    const match = NOT_HELD_PHRASE.exec(clause.low);
    if (match === null) return;
    const start = match.index;
    const end = start + match[0].length;
    blankOut(clause, start, end);
    if (match[0] === "not yet") {
      const after = reachAfter(clause.low, end);
      if (after !== null && namesStatus(clause.low.slice(after.start, after.end))) {
        blankOut(clause, after.start, after.end);
        continue;
      }
    }
    const before = reachBefore(clause.low, start);
    if (before !== null && namesStatus(clause.low.slice(before.start, before.end))) {
      blankOut(clause, before.start, before.end);
    }
  }
}

/** Words between a negation and its status that name no country: "not a current lawful permanent resident". */
const STATUS_FILLER = "(?:(?:an?|the|yet|lawful|legal|conditional|current|currently)\\s+)*";
/** "not", "non", "never", "neither" or "nor", with filler after it: where a negated status starts. Global: `matchAll` only. */
const NEGATED_STATUS_LEAD = new RegExp(
  String.raw`\b(?:not|non|never|neither|nor)\s+${STATUS_FILLER}`,
  "g",
);
/** "no", "without" or "don't have" before a status named as a thing one holds. Global: `matchAll` only. */
const NO_STATUS_LEAD = new RegExp(
  String.raw`\b(?:no|without|(?:dont|do not|doesnt|does not|havent|have not)(?:\s+(?:currently|yet|have|has|got|hold))+)\s+(?:any\s+)?${STATUS_FILLER}`,
  "g",
);
/**
 * The statuses named as a thing one holds, not as the person: "no US citizen" and "no green card
 * holder" may be the answer "no" and a status.
 */
const HELD_STATUS =
  /^(?:citizenship|nationality|(?:passport|green card)(?!\s+holder)|permanent residen(?:ce|cy))/;
/** "or", "nor" or "/" before a further status the same negation covers: "not a US citizen or green card holder". */
const JOINED_STATUS = new RegExp(String.raw`^(?:\s+(?:or|nor)\s+|\s*/\s*)${STATUS_FILLER}`);
/** Filler at the end of the words before a status: "us lawful" in "not a US lawful permanent resident". */
const TRAILING_STATUS_FILLER = new RegExp(String.raw`(?:^|\s+)${STATUS_FILLER}$`);
/** "resident" and "green card (holder)", beside the table's citizenship and residence words. Global: `matchAll` only. */
const HOLDER_WORD = /\b(?:green card(?:\s+holder)?|residents?)\b/g;

/** Where the first status word in `low` (lower-case clause text) starts, and its length; null when there is none. */
function firstStatusWord(low: string): { index: number; length: number } | null {
  const words = statusWords();
  let first: { index: number; length: number } | null = null;
  for (const pattern of [words.citizenshipAll, words.residenceAll, HOLDER_WORD]) {
    for (const match of low.matchAll(pattern)) {
      if (first === null || match.index < first.index) {
        first = { index: match.index, length: match[0].length };
      }
      break;
    }
  }
  return first;
}

/**
 * Where the status at `from` ends, with the country written before it when there is one: "us
 * citizen", "german citizen", "permanent resident", "uk lawful permanent resident". -1 when no
 * status starts there, the words before the status word aren't a country, or, with `heldOnly`, the
 * status isn't one of `HELD_STATUS`.
 */
function negatedStatusEnd(clause: Clause, from: number, caps: boolean, heldOnly = false): number {
  const status = firstStatusWord(clause.low.slice(from));
  if (status === null) return -1;
  const start = from + status.index;
  if (heldOnly && !HELD_STATUS.test(clause.low.slice(start))) return -1;
  const end = start + status.length;
  if (status.index === 0) return end;
  const before = clause.low.slice(from, start);
  const between = clause.cased.slice(
    from,
    start - (TRAILING_STATUS_FILLER.exec(before)?.[0].length ?? 0),
  );
  const named = countriesAfter(between, { caps, strict: true });
  return named !== null && named.end === between.length ? end : -1;
}

/** `end` carried past every further status joined to the one that ends there: "… or lawful permanent resident/citizen". */
function pastJoinedStatuses(clause: Clause, end: number, caps: boolean): number {
  for (let more = 0; more < MAX_WORDS_PER_CLAUSE; more += 1) {
    const joined = JOINED_STATUS.exec(clause.low.slice(end));
    const next = joined === null ? -1 : negatedStatusEnd(clause, end + joined[0].length, caps);
    if (next === -1) return end;
    end = next;
  }
  return end;
}

/**
 * Blank out each status the clause says the user doesn't hold, with the country written in it:
 * "not a US citizen", "not an Indian national", "neither a US citizen nor a green card holder",
 * "non citizen", "no green card or US citizenship". A negation covers every status joined to its own
 * by "or", "nor" or "/". What follows is read as usual, so "Not a US citizen on F-1" is a visa, and
 * "Not a citizen but authorized to work" an authorization.
 */
function blankNegatedStatus(clause: Clause, caps: boolean): void {
  for (const pattern of [NEGATED_STATUS_LEAD, NO_STATUS_LEAD]) {
    const leads = [...clause.low.matchAll(pattern)].slice(0, MAX_WORDS_PER_CLAUSE);
    for (const lead of leads) {
      const from = lead.index + lead[0].length;
      // A lead an earlier negation already covered ("nor" in "neither … nor …") is blank by now.
      if (!clause.low.startsWith(lead[0], lead.index)) continue;
      const first = negatedStatusEnd(clause, from, caps, pattern === NO_STATUS_LEAD);
      if (first === -1) continue;
      const end = pastJoinedStatuses(clause, first, caps);
      // "No US citizenship" alone may answer "do you need sponsorship?"; joined, it denies both.
      if (end === first && /^no\s/.test(lead[0])) continue;
      blankOut(clause, lead.index, end);
    }
  }
  for (const pattern of [NOT_A_CITIZEN, NOT_A_STATUS]) {
    for (const match of [...clause.low.matchAll(pattern)]) {
      const end = match.index + match[0].length;
      blankOut(clause, match.index, pastJoinedStatuses(clause, end, caps));
    }
  }
}

/** What introduces the place a need is about: "to work in Canada", "for UK roles", "within the EU". */
const NEED_INTRO =
  /(?<![\p{L}\p{N}])(?:in|for|within|to)(?![\p{L}\p{N}])\s*(?:(?:the|any|all)\s+)?/gu;
/** Words between a country and "sponsorship": "UK work visa sponsorship". */
const VISA_WORD = /^(?:work|employment|visas?|permits?)$/i;
/** The codes read before another word ("US roles"); any other may be a field of work ("IT roles"). */
const PLAIN_COUNTRY_CODE = /^(?:US|UK|EU)$/;

/** The countries at the start of `text`, a region's members included; [] when it starts with no place. */
function placesAtStart(text: string, caps: boolean): readonly string[] {
  const first = /^\S+/.exec(text)?.[0] ?? "";
  if (!PLAIN_COUNTRY_CODE.test(first) && !codeStandsAlone(first, text.slice(first.length))) {
    return [];
  }
  const { country, place } = readPlaceStart(text, caps);
  if (country?.kind === "named") return residenceReach(country.named);
  if (place === null) return [];
  return place.region ? placeInfo(text.slice(0, place.end)).countries : place.countries;
}

/** `text` up to its last word that isn't a visa word: "Need UK work visa " is "Need UK". */
function withoutVisaWordsAtEnd(text: string): string {
  const words = [...text.matchAll(/\S+/g)];
  while (VISA_WORD.test(words[words.length - 1]?.[0] ?? "")) words.pop();
  const last = words[words.length - 1];
  return last === undefined ? "" : text.slice(0, last.index + last[0].length);
}

/**
 * The places a clause about a visa or sponsorship names: after "in", "for", "within" or "to", and
 * straight before the sponsorship words in `sponsor` ("UK visa sponsorship").
 */
function readNeedPlaces(clause: Clause, sponsor: readonly Range[], caps: boolean): string[] {
  const places: string[] = [];
  for (const match of [...clause.low.matchAll(NEED_INTRO)].slice(0, MAX_WORDS_PER_CLAUSE)) {
    places.push(...placesAtStart(clause.cased.slice(match.index + match[0].length), caps));
  }
  for (const { start } of sponsor) {
    const before = withoutVisaWordsAtEnd(clause.cased.slice(0, start));
    const named = countriesBefore(before, { caps, strict: true })?.named;
    if (named) places.push(...residenceReach(named));
  }
  return places;
}

/** What `readClause` is given: the text of a clause, and whether a bracket beside it names an unreadable place. */
interface ClauseText {
  text: string;
  noHome: boolean;
}

/** Read one clause into `reading`. A clause that says a status isn't held, or isn't the user's, adds nothing. */
function readClause(input: ClauseText, reading: Reading, home: readonly string[]): void {
  const clause = prepareClause(input.text);
  if (clause.low === "") return;
  const caps = isCapitals(clause);
  const words = statusWords();
  const local = emptyReading();

  // 1. "not authorized": sponsorship is needed.
  if (NOT_AUTHORIZED_PHRASE.test(clause.low)) {
    local.needsSponsor = true;
    local.needPlaces = readNeedPlaces(clause, [], caps);
    mergeReading(reading, local);
    return;
  }

  // 2. A status the user doesn't hold ("not a US citizen", "no green card") comes out first, with
  // its country, so it is never read as held, and a "no" before it can't reach a visa after it.
  blankNegatedStatus(clause, caps);

  // 3. A "no" about sponsorship or visas: the user is authorized. The matched words come out, so
  // "No H-1B needed" sees no visa.
  const noVisaPhrases: Range[] = [];
  for (const pattern of visaPatterns().noVisaNeeded) {
    noVisaPhrases.push(...blankMatches(clause, pattern));
  }

  // 4. A permit named with an empty or negated answer ("Work permit: N/A") isn't held.
  for (const { index, length } of readPermits(clause.low, { onlyNegated: true }).negated) {
    blankOut(clause, index, index + length);
  }

  // 5. A status, a permit or an authorization answered "No" ("Green card: No", "UK citizen? No")
  // says nothing: the user doesn't hold it.
  if (TRAILING_NO.test(clause.low)) return;

  // 5b. "PR in progress", "not yet a citizen": the status next to it isn't held.
  cancelNotHeld(clause);

  // 6. "Authorized to work": the user is authorized, in the country named beside it or at home.
  const phrases = blankWordRanges(clause, words.authorized);
  if (phrases.length > 0 || noVisaPhrases.length > 0) {
    const authorized = readAuthorizedCountries(clause, phrases, noVisaPhrases, caps);
    local.countries.push(...residenceReach(authorized.named));
    const named = authorized.named.countries.length + authorized.named.areas.length > 0;
    if ((!named || authorized.home) && !authorized.unread && !input.noHome) {
      local.authorizedAtHome = true;
    }
  }

  // 7. A status not held yet, or no longer: the clause says nothing.
  if (words.notHeld.test(clause.low)) return;

  // 8. Permits. A residence permit adds its country; a visa is seen, with its country.
  const permits = readPermits(clause.low);
  let genericVisa = false;
  for (const { permit, index, length } of permits.found) {
    blankOut(clause, index, index + length);
    if (permit.kind === "residence") {
      if (permit.country !== null) local.countries.push(permit.country);
    } else {
      local.sawVisa = true;
      if (permit.country !== null) {
        local.visaCountries.push(permit.country);
        local.needPlaces.push(permit.country);
      } else if (permit.region !== undefined) {
        local.needPlaces.push(...(regionMembers(permit.region) ?? []));
      } else {
        genericVisa = true;
      }
    }
  }

  // The words about needing sponsorship or jobs abroad come out before a citizenship is read, so
  // "Citizen - need sponsorship abroad" has no answer to read after the dash.
  const sponsorWords = blankWordRanges(clause, words.needsSponsor);
  const abroadWord = blankWord(clause, words.abroad);

  // 9. Citizenship, expanded by free movement.
  const context: StatusContext = { caps, home, noHome: input.noHome };
  const citizen = readStatusWords(clause, words.citizenship, CITIZENSHIP_INTRO, context, true);
  local.countries.push(...citizenReach(citizen.named));
  if (citizen.atHome) local.citizenAtHome = true;

  // 10. Permanent residence, as it is.
  const resident = readStatusWords(clause, words.residence, RESIDENCE_INTRO, context, false);
  local.countries.push(...residenceReach(resident.named));
  if (resident.atHome) local.residentAtHome = true;

  // 11. Needing sponsorship, and for jobs abroad. A negation or an empty answer beside the
  // sponsorship wording ("Sponsorship: N/A") makes it unclear, so it never reads as a need.
  if (sponsorWords.length > 0 && !NEGATION_OR_EMPTY.test(clause.low)) local.needsSponsor = true;
  if (abroadWord) local.abroad = true;

  // 12. Where that visa or need is for: "Need a work permit for Canada", "sponsorship in the US".
  if (local.sawVisa || local.needsSponsor) {
    const places = readNeedPlaces(clause, sponsorWords, caps);
    local.needPlaces.push(...places);
    local.visaUnplaced = genericVisa && places.length === 0;
  }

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
  /** What a bare piece names; null for any other piece. */
  named: NamedCountries | null;
  /** The piece ends in the user's own country: "Authorized to work in my home country". */
  endsInSelf: boolean;
  /** The piece ends in a yes-type answer to a citizenship or residence word: "Citizen: Yes". */
  endsInYes: boolean;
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
  const named =
    edgeless !== "" && !interpreted && !hasNoiseWord(edgeless)
      ? readCountryList(edgeless, caps)
      : null;
  const bare = named !== null;

  let statusWithoutCountry = isStatus;
  let endsInList = false;
  let endsInSelf = false;
  let endsInYes = false;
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
    // "in my home country, India": the user's own country, and a country may come next.
    const self = SELF_LEAD.exec(tail);
    if (self !== null && !/[\p{L}\p{N}]/u.test(tail.slice(self[0].length))) {
      endsInList = true;
      endsInSelf = self[1] === undefined;
    }
    // "Citizen: Yes, US": the country after the yes is the answer.
    const yes = pattern === words.authorizedAll ? null : yesAnswer().exec(tail);
    if (
      after === null &&
      yes !== null &&
      !NEED_WORD.test(yes[0]) &&
      !/^\s*(?:of|from|in)\b/.test(introduced[0]) &&
      !/[\p{L}\p{N}]/u.test(tail.slice(yes[0].length))
    ) {
      endsInYes = true;
    }
  }
  return {
    bare,
    hasWord,
    interpreted,
    statusWithoutCountry,
    endsInList,
    named,
    endsInSelf,
    endsInYes,
  };
}

/** A bare country piece joined to a clause as a list item ("Canada" in "Citizen of India, Canada"). */
interface ListItem {
  text: string;
  /** The countries it reaches as a citizenship: what it names, with their free-movement areas. */
  reach: readonly string[];
  /** How many countries or areas it names: "Canada" is one, "Canada and Mexico" two. */
  count: number;
}

/** Leave no list item out. */
const keepEveryItem = (): boolean => false;

/** What `statusClauses` gives `inferWorkRights`: a clause, which can be read without some of the list items joined to it. */
interface ClauseInput {
  noHome: boolean;
  /** The countries joined to the clause as list items. */
  items: readonly ListItem[];
  /** The clause's text, without the list items `drop` picks. */
  text: (drop: (item: ListItem) => boolean) => string;
}

interface Piece {
  /** The splitter that came before this piece: "" for the first. */
  delimiter: string;
  info: PieceInfo;
  noHome: boolean;
  /** The piece's own text, with a bracketed country or answer joined on. */
  core: string;
  /** Bare country pieces written before and after it, joined as list items. */
  before: ListItem[];
  after: ListItem[];
}

/** "yes", "no", "n/a", "none": an answer written where a place could be. */
const ANSWER_WORD = /^(?:yes|y|true|no|n|false|n\/a|na|none|not applicable)$/;

function listItem(text: string, named: NamedCountries | null): ListItem {
  const read = named ?? emptyNamed();
  return { text, reach: citizenReach(read), count: read.countries.length + read.areas.length };
}

/**
 * A piece and its list items as one clause, without the items `drop` picks. One country after the
 * user's own ("in my home country, India") names it, as ": India" would; a list there ("in this
 * country, Canada and Mexico") is named beside it, as "and" would.
 */
function pieceText(piece: Piece, drop: (item: ListItem) => boolean): string {
  const kept = (items: readonly ListItem[]): string[] =>
    items.filter((item) => !drop(item)).map((item) => item.text);
  const after = kept(piece.after);
  const renames = piece.info.endsInSelf && piece.after.length === 1 && piece.after[0]?.count === 1;
  const core = renames && after.length > 0 ? `${piece.core}: ${after.shift() ?? ""}` : piece.core;
  return [...kept(piece.before), core, ...after].join(" and ");
}

/**
 * The text split into clauses on ";", ",", brackets, "|", new lines and ". ", then the pieces that
 * belong together joined again:
 * - a list of countries beside a citizenship or residence word: "US, UK citizen", "Italian, US
 *   citizen", "Citizen: US, Canada";
 * - a bracket with a country right after a status or authorized word: "Citizen (India)", "Authorised
 *   to work (UK)" read as "Citizen: India";
 * - a bracket with an answer ("Yes", "No") right after a status, permit or authorized word, read as
 *   "Authorized to work: Yes".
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
    const bracket = delimiter === "(" || delimiter === "[";

    if (joins && bracket && info.bare && previous.info.endsInSelf && previous.after.length === 0) {
      // "in my home country (India)": the bracket names the user's own country.
      previous.core += `: ${segment}`;
      previous.info.endsInSelf = false;
      continue;
    }
    if (joins && info.bare && previous.info.endsInList) {
      // "Citizen: US, Canada": more of the list.
      previous.after.push(listItem(segment, info.named));
      continue;
    }
    if (
      joins &&
      info.bare &&
      ((previous.info.hasWord && bracket) || (previous.info.endsInYes && delimiter === ","))
    ) {
      // "Citizen (India)": the bracket holds the country. "Citizen: Yes, US": the country answers.
      previous.core += `: ${segment}`;
      previous.info.endsInList = true;
      previous.info.endsInYes = false;
      continue;
    }
    if (
      joins &&
      bracket &&
      previous.info.interpreted &&
      ANSWER_WORD.test(
        segment
          .trim()
          .toLowerCase()
          .replace(/[.!]+$/, ""),
      )
    ) {
      // "Authorized to work (Yes)", "Green card (No)": the bracket answers, as ": Yes" would.
      previous.core += `: ${segment.trim()}`;
      continue;
    }
    if (
      joins &&
      bracket &&
      !info.bare &&
      !info.interpreted &&
      previous.info.hasWord &&
      !previous.info.endsInList &&
      /\p{Lu}/u.test(segment)
    ) {
      // "Citizen (Narnia)": a capitalised name the reader can't place, so home can't stand in for it.
      previous.noHome = true;
    }

    const before: ListItem[] = [];
    if (info.statusWithoutCountry) {
      // "US, UK citizen": the list before the word belongs to it.
      let earlier = pieces[pieces.length - 1];
      while (
        earlier !== undefined &&
        earlier.info.bare &&
        LIST_DELIMITERS.includes(delimiter) &&
        earlier.delimiter !== "(" &&
        earlier.delimiter !== "["
      ) {
        before.unshift(listItem(earlier.core, earlier.info.named));
        delimiter = earlier.delimiter;
        pieces.pop();
        earlier = pieces[pieces.length - 1];
      }
    }
    pieces.push({ delimiter, info, noHome: false, core: segment, before, after: [] });
  }
  return pieces.map((piece) => ({
    noHome: piece.noHome,
    items: [...piece.before, ...piece.after],
    text: (drop) => pieceText(piece, drop),
  }));
}

/** Read every clause of a visa status, without the list items `drop` picks; `home` is where the user lives. */
function readClauses(
  inputs: readonly ClauseInput[],
  drop: (item: ListItem) => boolean,
  home: readonly string[],
): Reading {
  const reading = emptyReading();
  for (const input of inputs) {
    readClause({ text: input.text(drop), noHome: input.noHome }, reading, home);
  }
  return reading;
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
 * citizen of), is `{ countries: [], known: false }`. When the clash goes away once the list item that
 * brought the visa's country is left out ("Citizen of India, Canada, USA (H-1B)"), the text is read
 * without that item, and so without the countries its free movement would have brought; failing
 * that, without every list item.
 *
 * When the text reaches no country and every visa and need in it is about somewhere else ("Need an
 * H-1B to work in the US", from India), it says nothing about home: see `homeUnsaid`.
 */
export function inferWorkRights(visaStatus: string, country: string): WorkRights {
  if (typeof visaStatus !== "string") return unknownRights();
  const inputs = statusClauses(visaStatus);
  const home = homeCountries(country);
  let reading = readClauses(inputs, keepEveryItem, home);
  let countries = reachOf(reading, home);
  if (clashesWithVisa(reading, countries)) {
    // A country that only a list item brought isn't a reason to give up: read the text again without
    // the items that reach a visa's country, or else without every item.
    const visaCountries = new Set(reading.visaCountries);
    const drops = [
      (item: ListItem): boolean => item.reach.some((code) => visaCountries.has(code)),
      (): boolean => true,
    ];
    for (const drop of drops) {
      if (!inputs.some((input) => input.items.some(drop))) continue;
      const again = readClauses(inputs, drop, home);
      const againCountries = reachOf(again, home);
      if (!clashesWithVisa(again, againCountries)) {
        reading = again;
        countries = againCountries;
        break;
      }
    }
  }
  if (clashesWithVisa(reading, countries) || authorizedOnlyByNeed(reading)) return unknownRights();
  const rights: WorkRights = {
    countries: [...countries],
    known: countries.size > 0 || reading.sawVisa || reading.needsSponsor,
  };
  return countries.size === 0 && needsOnlyElsewhere(reading, home)
    ? { ...rights, homeUnsaid: [...home] }
    : rights;
}

/**
 * Every place the visas and the need for sponsorship are about is away from home. A territory and
 * its sovereign are one place: an H-1B is the visa of someone living in Puerto Rico.
 */
function needsOnlyElsewhere(reading: Reading, home: readonly string[]): boolean {
  if (home.length === 0 || reading.needPlaces.length === 0 || reading.visaUnplaced) return false;
  const sovereign = (code: string): string => sovereignOf(code) ?? code;
  const homes = new Set(home.map(sovereign));
  return !reading.needPlaces.some((code) => homes.has(sovereign(code)));
}

/**
 * An authorization that names no country, so only home stands in for it, beside a need for
 * sponsorship at home ("Authorized but need sponsorship", "Need sponsorship to be authorized"):
 * the text contradicts itself and says nothing sure, as at e54a155. A named country, a citizenship,
 * a residence, a visa or a need abroad is read as usual.
 */
function authorizedOnlyByNeed(reading: Reading): boolean {
  return (
    reading.authorizedAtHome &&
    reading.needsSponsor &&
    !reading.abroad &&
    !reading.sawVisa &&
    !reading.citizenAtHome &&
    !reading.residentAtHome &&
    reading.countries.length === 0
  );
}

/** Where a reading puts the user: what it names, and the home country when the text says they are at home. */
function reachOf(reading: Reading, home: readonly string[]): Set<string> {
  const countries = new Set(reading.countries);
  const heldAtHome =
    reading.residentAtHome || reading.authorizedAtHome || (reading.needsSponsor && reading.abroad);
  if ((reading.citizenAtHome || heldAtHome) && !reading.sawVisa) {
    // A citizen with no country named is a citizen of the home country, so they reach its
    // free-movement area, as a named citizenship does. Residence and authorization stay at home.
    if (reading.citizenAtHome) {
      for (const code of citizenReach({ countries: [...home], areas: [] })) countries.add(code);
    }
    if (heldAtHome) for (const code of home) countries.add(code);
  }
  return countries;
}

/** A visa for a country the user is also a citizen or resident of: the text contradicts itself. */
function clashesWithVisa(reading: Reading, countries: ReadonlySet<string>): boolean {
  return reading.sawVisa && reading.visaCountries.some((code) => countries.has(code));
}

function profileText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Where the profile says the user can work: what `location.visa_status` (or
 * `matching.visa_status`) says, read with `location.country`, joined with the saved
 * `location.work_countries`. A saved list that names any country is known, and adds to the
 * countries a known visa status reaches (saved first): it never takes away what the status
 * grants, so a list saved before the visa status changed can't block a job the status allows.
 * When the status says nothing usable, the saved list stands alone. No profile gives
 * `{ countries: [], known: false }`.
 */
export function workRights(profile: Profile | null): WorkRights {
  if (!profile) return unknownRights();
  const saved = cleanCountryCodes(profile.location?.work_countries);
  const visaStatus =
    profileText(profile.location?.visa_status) || profileText(profile.matching?.visa_status);
  const inferred = inferWorkRights(visaStatus, profileText(profile.location?.country));
  if (saved.length === 0) return inferred;
  const countries = inferred.known ? [...new Set([...saved, ...inferred.countries])] : saved;
  return { countries, known: true };
}

/**
 * The countries the profile already grants, as a list to offer to the user: when `workRights`
 * knows where the user can work, those countries (the saved list joined with what the visa status
 * reaches; a work visa alone is known and reaches none: `[]`); else, or when the visa status is only
 * about somewhere else (`homeUnsaid`), the countries `location.country` names. No profile gives `[]`.
 * A new list every time.
 *
 * The last step is a guess: someone who says nothing about a visa is read as living and working at
 * home. That is fine for a form that offers the country and has the user add it by hand
 * (`workCountrySources` in web/lib/work-rights-options.ts), but nothing may show it as an answer or
 * save it without that step. The résumé merge in
 * `web/app/api/profile/resume/extract/route.ts` doesn't use this function: a saved right to work
 * at home would turn "unknown" into "ok" for a user who never stated a visa.
 */
export function impliedWorkCountries(profile: Profile | null): string[] {
  if (!profile) return [];
  const rights = workRights(profile);
  if (rights.known) return [...(rights.homeUnsaid ?? rights.countries)];
  return homeCountries(profileText(profile.location?.country));
}

/**
 * The countries the judge already counts as the user's: what `workRights` reads when it knows (the
 * saved `location.work_countries` joined with what the visa status reaches); else `[]`. Never the
 * home guess `impliedWorkCountries` adds, so a form can show it as chosen without inventing a
 * right. A new list every time.
 */
export function knownWorkCountries(profile: Profile | null): string[] {
  if (!profile) return [];
  const rights = workRights(profile);
  return rights.known ? [...rights.countries] : [];
}
