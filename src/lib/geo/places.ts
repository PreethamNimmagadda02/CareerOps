/**
 * Reading places: a job or user location, in any language or script, → ISO country codes and
 * city keys, offline.
 * Pure and synchronous: web client components import this file. Only literal data exists at
 * import; the name index is built on the first call.
 *
 * A location is split into parts at ";", "|" and line breaks outside brackets, and each part is
 * read on its own:
 * - Tokens are runs of letters, marks and digits. Every punctuation mark between two tokens
 *   starts a new segment, so "Austin, TX" has two.
 * - Mentions are found left to right: the longest run of tokens that is a country, region,
 *   subdivision or city name; inside Han, kana or Thai text, the longest name anywhere; else a
 *   2–3 letter capitals code that has its segment to itself, or a 2-letter one that ends its
 *   segment right after a city ("Dublin OH"). A country name after a capitalised "New" names
 *   another place ("New Britain").
 * - Rules R1–R6 (see `readPart`) turn mentions into countries. When a name or code could mean
 *   two countries and nothing in the part settles it, it gives none: a wrong country is worse
 *   than no country.
 * - A part with a remote word is a remote part. It is limited to the countries it names, else
 *   open to "anywhere" when nothing in it but filler is left over, else limited to nothing ([]).
 *   Time zones ("Eastern Time", "PT", "GMT+1") are never a place and never leave a part open. A
 *   country or region right before a time zone or an hours or preference word ("US hours", "EU
 *   time zones", "UK preferred") is a note about working hours, not a place: it adds no country
 *   and no limit. A remote word right after a negation ("no remote", "non-remote") isn't remote.
 * - Places in the clause of an exclusion word ("Worldwide except Russia", "Remote (outside the
 *   EU)") are left out of the answer, and the rest of the part decides. In brackets the clause
 *   runs to the end of the group; outside, to the next remote word or the end of the part, and
 *   the word counts only when a place starts in it ("Outside IR35" doesn't).
 *
 * Answers are remembered and frozen, so a caller must not change them.
 */
import {
  EXCLUSION_BUT_AFTER_WORDS,
  EXCLUSION_LEAD_WORDS,
  EXCLUSION_WORDS,
  LIST_ARTICLE_WORDS,
  LIST_JOINING_WORDS,
  NEGATION_AFTER_WORDS,
  NEGATION_WORDS,
  NEW_PREFIX_WORDS,
  HYPHENATED_WORK_WORDS,
  PLACE_FILLER_WORDS,
  PLACE_QUALIFIER_WORDS,
  PLACE_SIDE_WORDS,
  REMOTE_WORDS,
  REMOTE_WORDS_THAT_ARE_PLACES,
  STREET_DIRECTION_WORDS,
  STREET_PREFIX_WORDS,
  STREET_WORDS,
  TIME_ZONE_CODES,
  TIME_ZONE_WORDS,
  WEAK_REMOTE_WORDS,
  WORK_WORDS,
  WORLDWIDE_WORDS,
} from "../world-words.js";
import {
  CITIES,
  CITY_CODES,
  CITY_CODES_BESIDE_A_CITY,
  HUB_NAMESAKES,
  type City,
} from "./cities.js";
import {
  ALPHA3_CODES,
  COUNTRY_CODES,
  countryName,
  countryNameIndex,
  WRITTEN_WITH_COUNTRY,
} from "./countries.js";
import { foldText, foldTextKeepingCase, nameKey, unicodeWordPattern } from "./fold.js";
import { REGIONS, type Region } from "./regions.js";
import {
  SHARED_SUBDIVISION_NAMES,
  SUBDIVISIONS,
  subdivisionCountriesForCode,
  subdivisionId,
  subdivisionIdForCode,
  subdivisionIdsWritten,
  US_TOWNS_NAMED_AFTER_STATES,
} from "./subdivisions.js";

/** Frozen, and shared between callers: read it, don't change it. */
export interface PlaceInfo {
  /** ISO alpha-2 codes of every country the text names or implies through a city, a subdivision or a region, de-duplicated, in order of appearance. */
  readonly countries: readonly string[];
  /** Countries named directly or through a city or subdivision, never only through a region. */
  readonly namedCountries: readonly string[];
  /** Keys of every city the text names. Cities of one name in one country share a key: `citySubdivisions` tells them apart. */
  readonly cities: readonly string[];
  /** True when the text marks the role remote, in any supported language. */
  readonly remote: boolean;
  /** For a remote role: "anywhere" when unrestricted, else the ISO codes it is limited to ([] when the limit names nothing recognisable). null when not remote. */
  readonly remoteCountries: "anywhere" | readonly string[] | null;
}

type Entry =
  | { readonly kind: "country"; readonly country: string }
  | { readonly kind: "region"; readonly region: Region; readonly capitalsOnly: boolean }
  | { readonly kind: "subdivision"; readonly country: string; readonly id: string }
  | { readonly kind: "city"; readonly city: City };

interface PlaceIndex {
  /** nameKey → entries, for runs of tokens. A key may carry several entries ("georgia"). */
  readonly names: ReadonlyMap<string, readonly Entry[]>;
  /** The first word of every key, so a token no name starts with is skipped at once. */
  readonly firstWords: ReadonlySet<string>;
  /** The keys written wholly in Han, kana or Thai, searched for inside a run of those scripts. */
  readonly unspaced: ReadonlyMap<string, readonly Entry[]>;
  /** Every leading part of an unspaced key, so a search stops as soon as no key can match. */
  readonly unspacedPrefixes: ReadonlySet<string>;
  /** MAX_NAME_WORDS: the most words any key has. */
  readonly maxNameWords: number;
}

interface StreetWords {
  /** Whole words that come after a name ("Rd", "Street"). */
  readonly after: ReadonlySet<string>;
  /** Han and kana words that come after a name (路, 街); matched at the start of the rest. */
  readonly afterUnspaced: readonly string[];
  /** Words that come before a name ("Avenida", "Rue"). */
  readonly before: ReadonlySet<string>;
  readonly directions: ReadonlySet<string>;
}

interface Token {
  /** The text as written (NFC). */
  readonly raw: string;
  /** nameKey of the text. */
  readonly fold: string;
  /** Goes up by one at every punctuation mark between tokens. */
  readonly segment: number;
  /** The text between the previous token and this one; "" when a change of script split them. */
  readonly gap: string;
  /** Written in Han, kana or Thai, which put no spaces between words. */
  readonly unspaced: boolean;
  /** A filler, remote or worldwide word, or only digits. */
  readonly filler: boolean;
  /** A word for a side or stretch of a country ("East", "Coast", "Continental"). */
  readonly side: boolean;
  /** Part of a time-zone phrase or code ("Eastern Time", "GMT", "PT"): never a place. */
  readonly timeZone: boolean;
}

interface Mention {
  /** First and last token, inclusive. */
  readonly first: number;
  readonly last: number;
  /** Where a name found inside a run of Han, kana or Thai starts in its token; 0 otherwise. */
  readonly offset: number;
  /** The index entries of a name; [] for a code. */
  readonly entries: readonly Entry[];
  /** The capitals of a code; null for a name. */
  readonly code: string | null;
  /** A code that ends its segment right after a city in it ("Dublin OH"). */
  readonly afterCityInSegment: boolean;
  /**
   * A code read in prose only because it is joined to a country name ("US and Canada Offices")
   * or follows "the" ("must reside in the US"): it is that country, whatever the rules say.
   */
  readonly asCountry: boolean;
  /** Countries the name could mean, regions aside, in entry order. R2 and R5 narrow them. */
  candidates: string[];
  /** Members of the regions the name is, A–Z. */
  readonly regionMembers: readonly string[];
  /** Countries the mention resolved to; [] while unresolved or ambiguous. */
  countries: string[];
  /** A name with several candidate countries that nothing has settled. */
  ambiguous: boolean;
  dropped: boolean;
  /**
   * A place the job may be, never one it is pinned to: a country listed with a run of codes that
   * could each be a country or a US state ("GA, AL, or Canada"; Part 1 NB-5); a code that overrules
   * the city or state before it ("Milano (MI)", "Paris, TX"), or that follows an unknown place in
   * brackets ("Cagliari (CA)"); a state and its country's code that is also a US state code
   * ("Ontario, CA", which reads the US too where a US town of that name is in that state); a city
   * name that is a guess on its own (`City.guess`).
   */
  unpinned: boolean;
}

/** Phrases as words, by their first word. */
type PhraseIndex = ReadonlyMap<string, ReadonlyArray<readonly string[]>>;

/** What one part says besides its places. */
interface PartReading {
  readonly readings: readonly Reading[];
  /** Some token outside the mentions that name a country is neither filler nor a single letter. A country that only qualifies hours or a time zone counts as such a token. */
  readonly unrecognised: boolean;
  /** As `unrecognised`, but the qualifying countries and the words after them don't count. */
  readonly unrecognisedBesideQualifiers: boolean;
}

/** The tokens of a country or region that only qualifies hours or a time zone, and the words after it. */
interface Qualifier {
  readonly first: number;
  readonly last: number;
}

/** What one mention of a part adds to the answer. */
interface Reading {
  /** Countries named directly or through a city, code or subdivision. */
  readonly countries: readonly string[];
  /** Countries implied by a region, A–Z. */
  readonly regionCountries: readonly string[];
  /**
   * Countries an unpinned mention names (`Mention.unpinned`): counted with a region's, never as
   * named outright.
   */
  readonly unpinnedCountries: readonly string[];
  readonly cities: readonly string[];
  /** For each of `cities`, the subdivisions it is written with (`citySubdivisions`). */
  readonly citySubdivisions: ReadonlyArray<readonly string[]>;
  /** The ids of the subdivisions the mention names by itself (`namedSubdivisions`). */
  readonly subdivisions: readonly string[];
  /** The mention names a country itself, as "Brazil" or "BR" does and "São Paulo" or "Texas" doesn't. */
  readonly namesCountry: boolean;
}

const TOKEN = /[\p{L}\p{N}\p{M}]+/gu;
const UNSPACED_CHARACTER = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]/u;
const UNSPACED_KEY = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]+$/u;
const KATAKANA = /[\p{Script=Katakana}\u30FC]/u;
const MARK = /^\p{M}$/u;
const DIGITS = /^\p{N}+$/u;
const CAPITALS_CODE = /^[A-Z]{2,3}$/;
/** Joiners and soft hyphens sit inside words; zero-width spaces and BOMs separate them. */
const INSIDE_WORD_INVISIBLES = /\u200C|\u200D|\u00AD/g;
const INVISIBLE_SPACES = /[\u200B\uFEFF]/g;
/** What may sit between a place name and a street word: spaces and full stops ("Nanjing E. Rd."). */
const STREET_GAP = /^[\s.]*$/u;
/** Filler words allowed between a street word and the name after it ("Avenue of the Americas"). */
const MAX_LINKING_WORDS = 2;
/** The country whose subdivision code is read first after an unknown place (R3, R4). */
const FIRST_COUNTRY_FOR_CODE = "US";
/** What may sit between two words of one name or phrase ("New Britain", "Eastern Time"): spaces or a hyphen. */
const WORD_GAP = /^[\s-]+$/u;
const STARTS_UPPERCASE = /^\p{Lu}/u;
const TRAILING_SEPARATOR = /[\s,;]/u;
const SINGLE_LETTER = /^\p{L}$/u;
const HAS_LOWERCASE = /\p{Ll}/u;
const BRACKET = /[()[\]（）［］【】]/u;
const OPENING_BRACKET = /[([（［【]/u;
/** The last character of a text is a letter, mark or digit. */
const ENDS_IN_WORD_CHARACTER = /[\p{L}\p{M}\p{N}]$/u;
/** What may sit between two items of a list: spaces and list marks. */
const LIST_GAP = /^[\s,/&+]*$/u;
const LIST_MARK = /[,/&+]/u;
/** Two items joined by a comma alone: "XX, K", as in an address. */
const COMMA_GAP = /^\s*,\s*$/u;
/** What an address puts between a place and its country: spaces, commas, colons, dashes and brackets. */
const ADDRESS_GAP = /^[\s,:\-–—()[\]（）［］【】]*$/u;
const SPACES = /^\s+$/u;
/**
 * The most joining words and articles between a code and the country name it is listed with
 * ("US or the UK").
 */
const MAX_LIST_LINKS = 3;
/**
 * The capitals codes English writes after "the", and the country each is ("the US", "the UK",
 * "the UAE"). Any other code after "the" is more often an acronym ("the IT team", "the PR agency").
 */
const CODES_AFTER_THE: Readonly<Record<string, string>> = {
  US: "US",
  USA: "US",
  UK: "GB",
  UAE: "AE",
};
/** Longest input that placeInfo remembers, and most answers it holds before it forgets them all. */
const MAX_REMEMBERED_LENGTH = 500;
const MAX_REMEMBERED = 5000;

let index: PlaceIndex | undefined;
let fillerWords: ReadonlySet<string> | undefined;
let remoteWords: ReadonlySet<string> | undefined;
let countryCodes: ReadonlySet<string> | undefined;
let streets: StreetWords | undefined;
let listJoiners: ReadonlySet<string> | undefined;
let listArticles: ReadonlySet<string> | undefined;
let negationCodeWords: ReadonlySet<string> | undefined;
let citiesByKey: ReadonlyMap<string, City> | undefined;
let newPrefixes: ReadonlySet<string> | undefined;
let timeZones: ReadonlySet<string> | undefined;
let countryStateCodes: ReadonlySet<string> | undefined;
let timeZonePhrases: PhraseIndex | undefined;
let qualifierPhrases: PhraseIndex | undefined;
let exclusionPhrases: PhraseIndex | undefined;
let sideWords: ReadonlySet<string> | undefined;
let exclusionButAfter: ReadonlySet<string> | undefined;
let exclusionLead: ReadonlySet<string> | undefined;
let worldwideTokens: ReadonlySet<string> | undefined;
let remotePhrases: PhraseIndex | undefined;
let remotePattern: RegExp | undefined;
let weakRemotePattern: RegExp | undefined;
let weakUnspacedPattern: RegExp | undefined;
let workPhrases: PhraseIndex | undefined;
let weakRemotePhrases: PhraseIndex | undefined;
let unspacedFiller: ReadonlyMap<string, readonly string[]> | undefined;
let worldwidePattern: RegExp | undefined;

// ——— Lazy data ———

function sameEntry(a: Entry, b: Entry): boolean {
  if (a.kind === "city" && b.kind === "city") return a.city === b.city;
  if (a.kind === "region" && b.kind === "region") {
    return a.region === b.region && a.capitalsOnly === b.capitalsOnly;
  }
  if (a.kind === "country" && b.kind === "country") return a.country === b.country;
  if (a.kind === "subdivision" && b.kind === "subdivision") return a.id === b.id;
  return false;
}

/** The keys a name is indexed under: "&" read as "and", and the same without "and". */
function variantKeys(name: string): string[] {
  const key = nameKey(name.replace(/&/g, " and "));
  const withoutAnd = key
    .split(" ")
    .filter((word) => word !== "and")
    .join(" ");
  return [...new Set([key, withoutAnd])].filter((each) => each !== "");
}

function buildIndex(): PlaceIndex {
  const names = new Map<string, Entry[]>();
  const add = (key: string, entry: Entry): void => {
    const entries = names.get(key);
    if (entries === undefined) names.set(key, [entry]);
    else if (!entries.some((each) => sameEntry(each, entry))) entries.push(entry);
  };
  for (const [key, country] of countryNameIndex()) add(key, { kind: "country", country });
  for (const region of REGIONS) {
    for (const name of region.names) {
      for (const key of variantKeys(name)) {
        add(key, { kind: "region", region, capitalsOnly: false });
      }
    }
    for (const acronym of [...region.capitalsOnly, ...(region.capitalsEverywhere ?? [])]) {
      add(nameKey(acronym), { kind: "region", region, capitalsOnly: true });
    }
  }
  for (const subdivision of [...SUBDIVISIONS, ...SHARED_SUBDIVISION_NAMES]) {
    for (const name of subdivision.names) {
      for (const key of variantKeys(name)) {
        add(key, {
          kind: "subdivision",
          country: subdivision.country,
          id: subdivisionId(subdivision),
        });
      }
    }
  }
  for (const city of CITIES) {
    for (const name of city.names) {
      for (const key of variantKeys(name)) add(key, { kind: "city", city });
    }
  }

  const unspaced = new Map<string, readonly Entry[]>();
  const unspacedPrefixes = new Set<string>();
  let maxNameWords = 1;
  for (const [key, entries] of names) {
    maxNameWords = Math.max(maxNameWords, key.split(" ").length);
    const characters = Array.from(key);
    if (characters.length < 2 || !UNSPACED_KEY.test(key)) continue;
    unspaced.set(key, entries);
    for (let length = 1; length <= characters.length; length += 1) {
      unspacedPrefixes.add(characters.slice(0, length).join(""));
    }
  }
  const firstWords = new Set([...names.keys()].map((key) => key.split(" ")[0] ?? key));
  return { names, firstWords, unspaced, unspacedPrefixes, maxNameWords };
}

function placeIndex(): PlaceIndex {
  index ??= buildIndex();
  return index;
}

/** Folded words that sit around a place without naming one: filler, remote and worldwide words. */
function placeFillerWords(): ReadonlySet<string> {
  fillerWords ??= new Set([...PLACE_FILLER_WORDS, ...remoteAndWorldwideWords()]);
  return fillerWords;
}

/** Folded words of the remote and worldwide phrases ("wfh", "work", "from", "home"). */
function remoteAndWorldwideWords(): ReadonlySet<string> {
  // A phrase's short words aren't any by themselves: "pa" is from "pa distans", but "Remote PA" is
  // in Pennsylvania. Nor is "mobile": "Mobile, AL" is a city.
  remoteWords ??= new Set(
    [...REMOTE_WORDS, ...WORLDWIDE_WORDS].flatMap((entry) => {
      const words = entry.match(TOKEN) ?? [];
      return words.length === 1
        ? words
        : words.filter((word) => word.length > 3 && !REMOTE_WORDS_THAT_ARE_PLACES.includes(word));
    }),
  );
  return remoteWords;
}

/** A country's code, two or three letters long, or a subdivision's. */
function isPlaceCode(code: string): boolean {
  return (
    isCountryCode(code) ||
    Object.hasOwn(ALPHA3_CODES, code) ||
    subdivisionCountriesForCode(code).length > 0
  );
}

/** The words and phrases of a line about remote work, by first word. */
function workPhraseWords(): PhraseIndex {
  workPhrases ??= phraseIndex([...REMOTE_WORDS, ...WEAK_REMOTE_WORDS, ...WORK_WORDS]);
  return workPhrases;
}

function weakRemotePhraseWords(): PhraseIndex {
  weakRemotePhrases ??= phraseIndex(WEAK_REMOTE_WORDS);
  return weakRemotePhrases;
}

/** Every word written without spaces that names no place, by its first character. */
function unspacedFillerWords(): ReadonlyMap<string, readonly string[]> {
  if (unspacedFiller === undefined) {
    const byFirst = new Map<string, string[]>();
    const lists = [
      REMOTE_WORDS,
      WEAK_REMOTE_WORDS,
      WORK_WORDS,
      WORLDWIDE_WORDS,
      PLACE_FILLER_WORDS,
    ];
    for (const word of new Set(lists.flat())) {
      if (!UNSPACED_KEY.test(word)) continue;
      const first = word.charAt(0);
      byFirst.set(first, [...(byFirst.get(first) ?? []), word]);
    }
    unspacedFiller = byFirst;
  }
  return unspacedFiller;
}

/**
 * Whether a run of Han, kana or Thai is made up of filler words only: 在宅勤務可 is, 在宅医療 and
 * 在宅勤務不可 aren't. One pass, so it is linear in the run's length.
 */
function isFillerRun(run: string): boolean {
  const words = unspacedFillerWords();
  const reached = new Array<boolean>(run.length + 1).fill(false);
  reached[0] = true;
  for (let at = 0; at < run.length; at += 1) {
    if (!reached[at]) continue;
    for (const word of words.get(run.charAt(at)) ?? []) {
      if (run.startsWith(word, at)) reached[at + word.length] = true;
    }
  }
  return reached[run.length] === true;
}

function isCountryCode(code: string): boolean {
  countryCodes ??= new Set(COUNTRY_CODES);
  return countryCodes.has(code);
}

function streetWords(): StreetWords {
  streets ??= {
    after: new Set(STREET_WORDS.filter((word) => !UNSPACED_KEY.test(word))),
    afterUnspaced: STREET_WORDS.filter((word) => UNSPACED_KEY.test(word)),
    before: new Set(STREET_PREFIX_WORDS),
    directions: new Set(STREET_DIRECTION_WORDS),
  };
  return streets;
}

function listJoiningWords(): ReadonlySet<string> {
  listJoiners ??= new Set(LIST_JOINING_WORDS);
  return listJoiners;
}

function listArticleWords(): ReadonlySet<string> {
  listArticles ??= new Set(LIST_ARTICLE_WORDS);
  return listArticles;
}

/** Negation words that are also a country or subdivision code when written in capitals ("NO", "SIN"). */
function negationCodes(): ReadonlySet<string> {
  negationCodeWords ??= new Set(
    NEGATION_WORDS.filter((word) => !word.includes(" ") && isPlaceCode(word.toUpperCase())),
  );
  return negationCodeWords;
}

function newPrefixWords(): ReadonlySet<string> {
  newPrefixes ??= new Set(NEW_PREFIX_WORDS);
  return newPrefixes;
}

function isTimeZone(code: string): boolean {
  timeZones ??= new Set(TIME_ZONE_CODES);
  return timeZones.has(code);
}

/** Codes that are both a country code and a US state code ("GA", "PA", "CA"). */
function isCountryAndStateCode(code: string): boolean {
  countryStateCodes ??= new Set(
    SUBDIVISIONS.filter((record) => record.country === FIRST_COUNTRY_FOR_CODE)
      .flatMap((record) => record.codes)
      .filter(isCountryCode),
  );
  return countryStateCodes.has(code);
}

function phraseIndex(phrases: readonly string[]): PhraseIndex {
  const byFirstWord = new Map<string, string[][]>();
  for (const phrase of phrases) {
    const words = phrase.split(" ");
    const first = words[0] ?? "";
    byFirstWord.set(first, [...(byFirstWord.get(first) ?? []), words]);
  }
  return byFirstWord;
}

function timeZonePhraseWords(): PhraseIndex {
  timeZonePhrases ??= phraseIndex(TIME_ZONE_WORDS);
  return timeZonePhrases;
}

function qualifierPhraseWords(): PhraseIndex {
  qualifierPhrases ??= phraseIndex(PLACE_QUALIFIER_WORDS);
  return qualifierPhrases;
}

/** The remote words and phrases, by first word: where an exclusion's clause ends. */
function remotePhraseWords(): PhraseIndex {
  remotePhrases ??= phraseIndex(REMOTE_WORDS);
  return remotePhrases;
}

function exclusionPhraseWords(): PhraseIndex {
  exclusionPhrases ??= phraseIndex(EXCLUSION_WORDS);
  return exclusionPhrases;
}

function placeSideWords(): ReadonlySet<string> {
  sideWords ??= new Set(PLACE_SIDE_WORDS);
  return sideWords;
}

/** The folded words of the worldwide phrases ("worldwide", "world", "wide", "global"). */
function worldwideTokenWords(): ReadonlySet<string> {
  worldwideTokens ??= new Set(WORLDWIDE_WORDS.flatMap((entry) => entry.match(TOKEN) ?? []));
  return worldwideTokens;
}

function exclusionButAfterWords(): ReadonlySet<string> {
  exclusionButAfter ??= new Set(EXCLUSION_BUT_AFTER_WORDS);
  return exclusionButAfter;
}

function exclusionLeadWords(): ReadonlySet<string> {
  exclusionLead ??= new Set(EXCLUSION_LEAD_WORDS);
  return exclusionLead;
}

/**
 * The pattern is global, so a text is read for every remote word, not just the first. Read with
 * exec, not matchAll: matchAll copies the pattern on every call, and a text can hold many parts.
 */
function isRemotePart(part: string, folded: string): boolean {
  return hasRemoteWord(part, folded) || hasWeakRemoteWord(part, folded);
}

function hasRemoteWord(part: string, folded: string): boolean {
  remotePattern ??= new RegExp(unicodeWordPattern(REMOTE_WORDS).source, "gu");
  // Read on first need, once for the whole part.
  let written: string | undefined;
  let lowercase: boolean | undefined;
  remotePattern.lastIndex = 0;
  for (let match = remotePattern.exec(folded); match !== null; match = remotePattern.exec(folded)) {
    if (negatedAfter(folded, match.index + match[0].length)) continue;
    const negation = negationBefore(folded, match.index);
    if (negation === null) return true;
    if (!negationCodes().has(negation.word)) continue;
    written ??= foldTextKeepingCase(part);
    lowercase ??= HAS_LOWERCASE.test(part);
    if (lowercase && writtenAsCode(negation, folded, written)) return true;
  }
  return false;
}

/** A negation word follows at `end`, maybe after a space or colon: リモート不可, 재택근무: 불가. */
function negatedAfter(folded: string, end: number): boolean {
  let at = end;
  while (at < end + 2 && /[\s:]/u.test(folded.charAt(at))) at += 1;
  return NEGATION_AFTER_WORDS.some((word) => folded.startsWith(word, at));
}

/**
 * A `WEAK_REMOTE_WORDS` entry with only filler before it in its segment and no negation right
 * before it: "Modalidad a distancia" and "Madrid (a distancia)", not "Educación a Distancia". One
 * in a run without spaces counts when the whole run is filler (在宅可, not 在宅医療).
 */
function hasWeakRemoteWord(part: string, folded: string): boolean {
  weakRemotePattern ??= unicodeWordPattern(WEAK_REMOTE_WORDS);
  weakUnspacedPattern ??= unicodeWordPattern(
    WEAK_REMOTE_WORDS.filter((word) => UNSPACED_KEY.test(word)),
  );
  if (!weakRemotePattern.test(folded)) return false;
  const tokens = tokenize(part);
  let segment = -1;
  let onlyFiller = true;
  for (const [at, token] of tokens.entries()) {
    if (token.segment !== segment) {
      segment = token.segment;
      onlyFiller = true;
    }
    if (!onlyFiller) continue;
    const found = token.unspaced
      ? token.filler && weakUnspacedPattern.test(token.fold)
      : phraseLengthAt(tokens, at, weakRemotePhraseWords()) > 0;
    const previous = tokens[at - 1];
    const negated = previous?.segment === segment && NEGATION_WORDS.includes(previous.fold);
    if (found && !negated) return true;
    onlyFiller = token.filler;
  }
  return false;
}

function hasWorldwideWord(folded: string): boolean {
  worldwidePattern ??= unicodeWordPattern(WORLDWIDE_WORDS);
  return worldwidePattern.test(folded);
}

/**
 * The negation word, as a whole word, that sits directly before `index`: separated from it by a
 * space or by a hyphen with no spaces ("no remote", "non-remote"), not by "no - remote".
 */
function negationBefore(folded: string, index: number): { start: number; word: string } | null {
  const separator = folded.charAt(index - 1);
  if (separator !== " " && separator !== "-") return null;
  const end = index - 1;
  for (const word of NEGATION_WORDS) {
    const start = end - word.length;
    if (
      start >= 0 &&
      folded.startsWith(word, start) &&
      (start === 0 || !ENDS_IN_WORD_CHARACTER.test(folded.slice(Math.max(0, start - 2), start)))
    ) {
      return { start, word };
    }
  }
  return null;
}

/**
 * "NO" and "SIN" in capitals are a code ("NO Remote"), not a negation. `written` is the folded
 * text with its capitals, which lines up with `folded` character by character. The caller has
 * checked that the part has a lowercase letter: in a part written wholly in capitals, capitals
 * say nothing, and "NO REMOTE" is a negation.
 */
function writtenAsCode(
  negation: { start: number; word: string },
  folded: string,
  written: string,
): boolean {
  const { start, word } = negation;
  return (
    written.length === folded.length &&
    written.slice(start, start + word.length) === word.toUpperCase()
  );
}

function cityWithKey(key: string): City | undefined {
  citiesByKey ??= new Map(CITIES.map((city) => [city.key, city]));
  return citiesByKey.get(key);
}

// ——— Tokens ———

/** Splits a run where it changes between Han, kana or Thai and any other letters or digits. */
function splitByScript(run: string): string[] {
  const pieces: string[] = [];
  let current = "";
  let currentUnspaced: boolean | null = null;
  for (const character of run) {
    // A combining mark belongs to the letter before it, whatever its script.
    const unspaced: boolean =
      MARK.test(character) && currentUnspaced !== null
        ? currentUnspaced
        : UNSPACED_CHARACTER.test(character);
    if (currentUnspaced !== null && unspaced !== currentUnspaced) {
      pieces.push(current);
      current = "";
    }
    current += character;
    currentUnspaced = unspaced;
  }
  if (current !== "") pieces.push(current);
  return pieces;
}

/** How many tokens the longest phrase that starts at token `at` takes; 0 when none does. */
function phraseLengthAt(
  tokens: ReadonlyArray<{ readonly fold: string; readonly gap: string }>,
  at: number,
  phrases: PhraseIndex,
): number {
  let longest = 0;
  for (const words of phrases.get(tokens[at]?.fold ?? "") ?? []) {
    const matches = words.every((word, step) => {
      const next = tokens[at + step];
      return next?.fold === word && (step === 0 || WORD_GAP.test(next.gap));
    });
    if (matches) longest = Math.max(longest, words.length);
  }
  return longest;
}

/** For each token, whether it is a time-zone code or sits inside a time-zone phrase. */
function timeZoneCoverage(tokens: ReadonlyArray<Omit<Token, "timeZone">>): boolean[] {
  const covered = tokens.map((token) => isTimeZone(token.raw));
  tokens.forEach((_token, at) => {
    const length = phraseLengthAt(tokens, at, timeZonePhraseWords());
    covered.fill(true, at, at + length);
  });
  return covered;
}

/** For each token, whether it is part of a phrase about work that names no place. */
function workCoverage(tokens: ReadonlyArray<Omit<Token, "timeZone">>): boolean[] {
  const covered = tokens.map((token) => token.unspaced && isFillerRun(token.fold));
  tokens.forEach((_token, at) => {
    const length = phraseLengthAt(tokens, at, workPhraseWords());
    covered.fill(true, at, at + length);
  });
  return covered;
}

function tokenize(part: string): Token[] {
  const text = part
    .normalize("NFC")
    .replace(INSIDE_WORD_INVISIBLES, "")
    .replace(INVISIBLE_SPACES, " ");
  const tokens: Array<Omit<Token, "timeZone">> = [];
  let segment = 0;
  let previousEnd = 0;
  for (const match of text.matchAll(TOKEN)) {
    const gap = text.slice(previousEnd, match.index);
    previousEnd = match.index + match[0].length;
    if (tokens.length > 0 && /\S/u.test(gap)) segment += 1;
    splitByScript(match[0]).forEach((raw, piece) => {
      const fold = nameKey(raw);
      tokens.push({
        raw,
        fold,
        segment,
        gap: piece === 0 ? gap : "",
        unspaced: UNSPACED_CHARACTER.test(raw),
        filler: fold === "" || placeFillerWords().has(fold) || DIGITS.test(raw),
        side: placeSideWords().has(fold),
      });
    });
  }
  const timeZone = timeZoneCoverage(tokens);
  const work = workCoverage(tokens);
  return tokens.map((token, at) => ({
    ...token,
    filler: token.filler || work[at] === true,
    timeZone: timeZone[at] === true,
  }));
}

/** An upper-case first letter ("Como", "COMO"). */
const STARTS_WITH_CAPITAL = /^\p{Lu}/u;

function isCapitals(raw: string): boolean {
  return raw === raw.toUpperCase() && raw !== raw.toLowerCase();
}

/** For each segment, its first and last token. Segments go up by one, so the ranges are contiguous. */
function segmentRanges(tokens: readonly Token[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  tokens.forEach((token, at) => {
    const range = ranges[token.segment];
    if (range === undefined) ranges[token.segment] = [at, at];
    else range[1] = at;
  });
  return ranges;
}

// ——— Street names ———

/** Han or kana text that starts with a street word, maybe after a compass word (東路, 南路). */
function startsWithStreetWord(text: string): boolean {
  const { afterUnspaced, directions } = streetWords();
  const [first = ""] = Array.from(text);
  const rests = directions.has(first) ? [text, text.slice(first.length)] : [text];
  return rests.some((rest) => afterUnspaced.some((word) => rest.startsWith(word)));
}

/** A street word, maybe after a compass word, starts at token `at` right after a name. */
function streetWordAt(tokens: readonly Token[], at: number): boolean {
  const { after, directions } = streetWords();
  const isStreetWord = (token: Token): boolean =>
    token.unspaced ? startsWithStreetWord(token.fold) : after.has(token.fold);
  const token = tokens[at];
  if (token === undefined || !STREET_GAP.test(token.gap)) return false;
  if (isStreetWord(token)) return true;
  const next = tokens[at + 1];
  return (
    directions.has(token.fold) &&
    next !== undefined &&
    STREET_GAP.test(next.gap) &&
    isStreetWord(next)
  );
}

/** A street word that comes before a name ("Avenida Brasil", "Rue de Paris") ends before token `first`. */
function streetWordBefore(tokens: readonly Token[], first: number): boolean {
  const { before } = streetWords();
  let at = first;
  for (let linking = 0; linking <= MAX_LINKING_WORDS; linking += 1) {
    const previous = tokens[at - 1];
    if (previous === undefined || !STREET_GAP.test(tokens[at]?.gap ?? "")) return false;
    if (before.has(previous.fold)) return true;
    // Linking words such as "de" or "of the" may sit between; a house number may not ("Calle 100 Bogotá").
    if (!previous.filler || DIGITS.test(previous.raw)) return false;
    at -= 1;
  }
  return false;
}

// ——— Mentions ———

function nameMention(
  first: number,
  last: number,
  offset: number,
  entries: readonly Entry[],
): Mention {
  const candidates = [
    ...new Set(
      entries.flatMap((entry) => {
        if (entry.kind === "region") return [];
        return [entry.kind === "city" ? entry.city.country : entry.country];
      }),
    ),
  ];
  const regionMembers = [
    ...new Set(entries.flatMap((entry) => (entry.kind === "region" ? entry.region.members : []))),
  ].sort();
  return {
    first,
    last,
    offset,
    entries,
    code: null,
    afterCityInSegment: false,
    asCountry: false,
    candidates,
    regionMembers,
    // R1: a name with one candidate country is certain.
    countries: candidates.length === 1 ? candidates : [],
    ambiguous: candidates.length > 1,
    dropped: false,
    unpinned:
      entries.length > 0 && entries.every((entry) => entry.kind === "city" && entry.city.guess),
  };
}

function codeMention(
  at: number,
  code: string,
  afterCityInSegment: boolean,
  asCountry = false,
): Mention {
  return {
    first: at,
    last: at,
    offset: 0,
    entries: [],
    code,
    afterCityInSegment,
    asCountry,
    candidates: [],
    regionMembers: [],
    countries: [],
    ambiguous: false,
    dropped: false,
    unpinned: false,
  };
}

function isCity(mention: Mention): boolean {
  return mention.entries.some((entry) => entry.kind === "city");
}

/** A city or a name that can be a subdivision: a code right after it reads against its countries (R2). */
function readsAgainstCode(mention: Mention): boolean {
  return mention.entries.some((entry) => entry.kind === "city" || entry.kind === "subdivision");
}

/** A name that is only a country, not written as a capitals code ("Peru", not "UK"). */
function isCountryName(mention: Mention, tokens: readonly Token[]): boolean {
  const writtenAsCode =
    mention.first === mention.last && CAPITALS_CODE.test(tokens[mention.first]?.raw ?? "");
  return (
    !writtenAsCode &&
    mention.entries.length > 0 &&
    mention.entries.every((entry) => entry.kind === "country")
  );
}

function isPureSubdivision(mention: Mention): boolean {
  return (
    mention.entries.length > 0 && mention.entries.every((entry) => entry.kind === "subdivision")
  );
}

/** The longest run of up to MAX_NAME_WORDS tokens from `start` that is a name, or null. */
function longestName(
  tokens: readonly Token[],
  start: number,
): { end: number; entries: readonly Entry[] } | null {
  const { names, firstWords, maxNameWords } = placeIndex();
  if (!firstWords.has(tokens[start]?.fold.split(" ")[0] ?? "")) return null;
  for (let length = Math.min(maxNameWords, tokens.length - start); length >= 1; length -= 1) {
    const run = tokens.slice(start, start + length);
    const entries = names.get(run.map((token) => token.fold).join(" "));
    if (entries === undefined) continue;
    // Region acronyms that are words ("SEA", "DACH") count only in capitals, and city names that
    // are words ("Como") only with a capital.
    const capitals = run.every((token) => isCapitals(token.raw));
    const capitalised = STARTS_WITH_CAPITAL.test(run[0]?.raw ?? "");
    const usable = entries.filter((entry) => {
      if (entry.kind === "region") return !entry.capitalsOnly || capitals;
      return entry.kind !== "city" || !entry.city.capitalOnly || capitalised;
    });
    if (usable.length > 0) return { end: start + length, entries: usable };
  }
  return null;
}

/** A katakana name with more katakana right before or after it is part of a longer word (タイ in フルタイム). */
function insideKatakanaWord(characters: readonly string[], start: number, end: number): boolean {
  const touches = (inside: string | undefined, outside: string | undefined): boolean =>
    inside !== undefined &&
    outside !== undefined &&
    KATAKANA.test(inside) &&
    KATAKANA.test(outside);
  return (
    touches(characters[start], characters[start - 1]) ||
    touches(characters[end - 1], characters[end])
  );
}

/**
 * Names inside one run of Han, kana or Thai: the longest name of at least 2 characters, then the
 * longest in what is left, and so on. A shorter name inside a longer one is not a separate
 * mention (京都 inside 東京都).
 */
function namesInsideRun(tokens: readonly Token[], at: number): Mention[] {
  const { unspaced, unspacedPrefixes } = placeIndex();
  const characters = Array.from(tokens[at]?.fold ?? "");
  const found: Array<{ start: number; end: number; entries: readonly Entry[] }> = [];
  for (let start = 0; start < characters.length; start += 1) {
    let key = "";
    for (let end = start + 1; end <= characters.length; end += 1) {
      key += characters[end - 1] ?? "";
      if (!unspacedPrefixes.has(key)) break;
      const entries = unspaced.get(key);
      if (entries !== undefined && !insideKatakanaWord(characters, start, end)) {
        found.push({ start, end, entries });
      }
    }
  }
  found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const used = new Array<boolean>(characters.length).fill(false);
  const taken = found.filter((name) => {
    if (used.slice(name.start, name.end).some(Boolean)) return false;
    used.fill(true, name.start, name.end);
    return true;
  });
  return taken
    .sort((a, b) => a.start - b.start)
    .filter((name) => {
      if (name.end === characters.length) return !streetWordAt(tokens, at + 1);
      // A compass word and a street word are a few characters at most.
      return !startsWithStreetWord(characters.slice(name.end, name.end + 8).join(""));
    })
    .map((name) => nameMention(at, at, name.start, name.entries));
}

/** A capitalised "New" (or "Nueva", "Neu", …) right before token `at` ("New Britain"). */
function afterNewPrefix(tokens: readonly Token[], at: number): boolean {
  const previous = tokens[at - 1];
  return (
    previous !== undefined &&
    newPrefixWords().has(previous.fold) &&
    STARTS_UPPERCASE.test(previous.raw) &&
    WORD_GAP.test(tokens[at]?.gap ?? "")
  );
}

/**
 * The city a capitals city code names when the code is nothing else ("NYC", "SF", "CHI"): it is
 * the city wherever it sits. A city code that is also a country or subdivision code ("LA") is read
 * by `withLeadingCityCode` instead.
 */
function freeCityCode(raw: string): City | undefined {
  if (
    !Object.hasOwn(CITY_CODES, raw) ||
    isCountryCode(raw) ||
    Object.hasOwn(ALPHA3_CODES, raw) ||
    subdivisionCountriesForCode(raw).length > 0
  ) {
    return undefined;
  }
  return cityWithKey(CITY_CODES[raw] ?? "");
}

/**
 * Every name mention, left to right, leaving out names that are part of a street name. A
 * country name after "New" names another place ("New Britain"), so it isn't that country; a
 * whole name such as "New Zealand" was matched first, as the longest name. A city code that is
 * nothing else ("NYC") is a city mention too.
 */
function findNames(tokens: readonly Token[]): Mention[] {
  const mentions: Mention[] = [];
  let at = 0;
  while (at < tokens.length) {
    // "Alaska Time" and "PT" are time zones, whatever else they could name.
    if (tokens[at]?.timeZone) {
      at += 1;
      continue;
    }
    const name = longestName(tokens, at);
    if (name !== null) {
      const inStreet = streetWordAt(tokens, name.end) || streetWordBefore(tokens, at);
      const entries = afterNewPrefix(tokens, at)
        ? name.entries.filter((entry) => entry.kind !== "country")
        : name.entries;
      if (!inStreet && entries.length > 0) {
        mentions.push(nameMention(at, name.end - 1, 0, entries));
      }
      at = name.end;
      continue;
    }
    const city = freeCityCode(tokens[at]?.raw ?? "");
    if (city !== undefined) mentions.push(nameMention(at, at, 0, [{ kind: "city", city }]));
    else if (tokens[at]?.unspaced) mentions.push(...namesInsideRun(tokens, at));
    at += 1;
  }
  return mentions;
}

/** For each token, the mention that holds it. */
function holders(tokenCount: number, mentions: readonly Mention[]): Array<Mention | undefined> {
  const result = new Array<Mention | undefined>(tokenCount).fill(undefined);
  for (const mention of mentions) {
    for (let at = mention.first; at <= mention.last; at += 1) result[at] = mention;
  }
  return result;
}

/**
 * A subdivision name is a weak hint ("Pará" is also "for" in Portuguese and Spanish), so a name
 * that is only a subdivision counts only as a whole location segment. Filler words may sit
 * around it, as may other subdivision names ("Texas or Florida") and a city right before it
 * ("Paris Texas").
 */
function keepWholeSegmentSubdivisions(
  tokens: readonly Token[],
  names: readonly Mention[],
): Mention[] {
  const holder = holders(tokens.length, names);
  const blocks = tokens.map(
    (token, at) =>
      !token.filler && !holder[at]?.entries.some((entry) => entry.kind === "subdivision"),
  );
  const blocking: number[] = [];
  tokens.forEach((token, at) => {
    blocking[token.segment] = (blocking[token.segment] ?? 0) + (blocks[at] ? 1 : 0);
  });
  return names.filter((mention, position) => {
    if (!isPureSubdivision(mention)) return true;
    const from = tokens[mention.first]?.segment ?? 0;
    const to = tokens[mention.last]?.segment ?? 0;
    let count = 0;
    for (let segment = from; segment <= to; segment += 1) count += blocking[segment] ?? 0;
    const before = names[position - 1];
    if (before !== undefined && before.last === mention.first - 1 && isCity(before)) {
      for (let at = before.first; at <= before.last; at += 1) {
        const segment = tokens[at]?.segment ?? -1;
        if (blocks[at] && segment >= from && segment <= to) count -= 1;
      }
    }
    return count === 0;
  });
}

/**
 * The capitals tokens that are items of a list joined by "or", "and", … ("DE OR NL",
 * "US or Canada"), or null when the segment is not such a list. A capitals joiner between two
 * items ("OR") joins them rather than being a code.
 */
function codeListItems(
  tokens: readonly Token[],
  [first, last]: readonly [number, number],
  holder: ReadonlyArray<Mention | undefined>,
): Set<number> | null {
  const units: Array<{ kind: "item" | "joiner" | "capitals"; at: number }> = [];
  for (let at = first; at <= last; at += 1) {
    const token = tokens[at];
    const mention = holder[at];
    if (token === undefined) continue;
    if (mention !== undefined) {
      if (mention !== holder[at - 1]) units.push({ kind: "item", at });
    } else if (listArticleWords().has(token.fold)) {
      // An article is no item, even in capitals ("THE"); the word before it is a preposition
      // ("IN THE US OR CANADA"), not a code.
      const previous = units.at(-1);
      if (previous?.kind === "capitals" && previous.at === at - 1 && tokens[previous.at]?.filler) {
        units.pop();
      }
    } else if (CAPITALS_CODE.test(token.raw)) {
      units.push({ kind: "capitals", at });
    } else if (listJoiningWords().has(token.fold)) {
      units.push({ kind: "joiner", at });
    } else if (!token.filler) {
      return null;
    }
  }
  for (let unit = 1; unit < units.length - 1; unit += 1) {
    const current = units[unit];
    if (
      current?.kind === "capitals" &&
      listJoiningWords().has(tokens[current.at]?.fold ?? "") &&
      units[unit - 1]?.kind !== "joiner" &&
      units[unit + 1]?.kind !== "joiner"
    ) {
      current.kind = "joiner";
    }
  }
  if (units.length < 3 || units.length % 2 === 0) return null;
  const alternates = units.every(
    (unit, position) => (unit.kind === "joiner") === (position % 2 === 1),
  );
  if (!alternates) return null;
  return new Set(units.filter((unit) => unit.kind === "capitals").map((unit) => unit.at));
}

/**
 * A city code ("LA") that is the first mention of its part, with only filler before it, is the
 * city ("LA, CA", "Remote - LA"). Anywhere else it stays a code ("New Orleans, LA").
 */
function withLeadingCityCode(tokens: readonly Token[], mentions: readonly Mention[]): Mention[] {
  const [lead, ...rest] = mentions;
  const code = lead?.code ?? null;
  if (lead === undefined || code === null || !Object.hasOwn(CITY_CODES, code)) return [...mentions];
  const city = cityWithKey(CITY_CODES[code] ?? "");
  const onlyFillerBefore = tokens.slice(0, lead.first).every((token) => token.filler);
  if (city === undefined || !onlyFillerBefore) return [...mentions];
  return [nameMention(lead.first, lead.last, 0, [{ kind: "city", city }]), ...rest];
}

/**
 * A code that usually means something else but can be a city ("SEA" is Southeast Asia, or
 * Seattle) is the city when its part names another city of that city's country, by name or code
 * ("SF, SEA, NYC"). Alone ("Remote - SEA") it keeps its usual meaning.
 */
function withCityCodesBesideCities(tokens: readonly Token[], mentions: Mention[]): Mention[] {
  const cityCountries = new Set(mentions.filter(isCity).flatMap((mention) => mention.candidates));
  if (cityCountries.size === 0) return mentions;
  return mentions.map((mention) => {
    const raw = tokens[mention.first]?.raw ?? "";
    if (mention.first !== mention.last || !Object.hasOwn(CITY_CODES_BESIDE_A_CITY, raw)) {
      return mention;
    }
    const city = cityWithKey(CITY_CODES_BESIDE_A_CITY[raw] ?? "");
    if (city === undefined || !cityCountries.has(city.country)) return mention;
    return nameMention(mention.first, mention.last, 0, [{ kind: "city", city }]);
  });
}

/** WRITTEN_WITH_COUNTRY's place a mention names alone, by name or code ("Hong Kong", "HK"), else undefined. */
function ownCodePlace(mention: Mention): string | undefined {
  const [place, ...others] = mention.code === null ? mention.candidates : ownCountry(mention.code);
  if (place === undefined || others.length > 0) return undefined;
  return Object.hasOwn(WRITTEN_WITH_COUNTRY, place) ? place : undefined;
}

/** The mention is that country and nothing else, by name or by its own code ("China", "CN"). */
function onlyCountry(mention: Mention, country: string): boolean {
  if (mention.code !== null) return ownCountry(mention.code).includes(country);
  return (
    mention.entries.length > 0 &&
    mention.entries.every((entry) => entry.kind === "country" && entry.country === country)
  );
}

/**
 * Two mentions written as a place and its country: next to each other, with nothing but spaces,
 * commas, colons, dashes or brackets between ("Hong Kong, China", "Macau - China", "Hong Kong
 * (China)"). Joining words and list marks make a list instead ("Hong Kong and China").
 */
function writtenAsAddress(tokens: readonly Token[], left: Mention, right: Mention): boolean {
  return right.first === left.last + 1 && ADDRESS_GAP.test(tokens[right.first]?.gap ?? "");
}

/**
 * A place with its own code written as an address with the country it belongs to, the place
 * first ("Hong Kong, China", "Hong Kong, CN", "Macau - China"): the country's mention reads as the
 * place, so the place's own code wins and no rule sets the two against each other. The country
 * first is two places ("China, Hong Kong", "Shanghai, China, Hong Kong").
 */
function withOwnCodePlaces(tokens: readonly Token[], mentions: readonly Mention[]): Mention[] {
  return mentions.map((mention, at) => {
    const before = mentions[at - 1];
    const place = before === undefined ? undefined : ownCodePlace(before);
    if (before === undefined || place === undefined) return mention;
    if (!onlyCountry(mention, WRITTEN_WITH_COUNTRY[place] ?? "")) return mention;
    if (!writtenAsAddress(tokens, before, mention)) return mention;
    return nameMention(mention.first, mention.last, mention.offset, [
      { kind: "country", country: place },
    ]);
  });
}

/**
 * The name mention a list joins to token `at` on one side (`step` 1 is after it, -1 before it):
 * past at most MAX_LIST_LINKS joining words or articles, over gaps of spaces and list marks
 * only, with at least one joining word or mark ("US and Canada", "US, Canada", "US or the UK").
 * Undefined when nothing is joined there.
 */
function joinedName(
  tokens: readonly Token[],
  holder: ReadonlyArray<Mention | undefined>,
  at: number,
  step: 1 | -1,
): Mention | undefined {
  let joined = false;
  let current = at;
  for (let links = 0; links <= MAX_LIST_LINKS; links += 1) {
    const next = current + step;
    const token = tokens[next];
    // The gap between the two tokens is written on the later one.
    const gap = tokens[Math.max(current, next)]?.gap;
    if (token === undefined || gap === undefined || !LIST_GAP.test(gap)) return undefined;
    if (LIST_MARK.test(gap)) joined = true;
    const mention = holder[next];
    if (mention !== undefined) return joined ? mention : undefined;
    if (listJoiningWords().has(token.fold)) joined = true;
    else if (!listArticleWords().has(token.fold)) return undefined;
    current = next;
  }
  return undefined;
}

/** Token `at` follows "the", with only spaces between. */
function afterThe(tokens: readonly Token[], at: number): boolean {
  return tokens[at - 1]?.fold === "the" && SPACES.test(tokens[at]?.gap ?? "");
}

/**
 * A capitals country code that the segment rules leave unread but that prose makes a country:
 * - one joined by "and", "or", ",", "&" or "/" to a country written as a name or an alias,
 *   whatever other words share its segment ("US and Canada Offices", "anywhere in the US or
 *   Canada", "REMOTE IN THE US OR THE UK"). The other item must be a name, so "IT or HR
 *   department" stays unread;
 * - in a part with lowercase letters, a code English writes after "the" (CODES_AFTER_THE), right
 *   after it ("must reside in the US"). Other codes after "the" are acronyms ("the IT team").
 * In a part written wholly in capitals, a code that is also a filler word ("IN", "DE") isn't
 * read this way.
 */
function readsAsCountryInProse(
  tokens: readonly Token[],
  holder: ReadonlyArray<Mention | undefined>,
  at: number,
  mixedCase: boolean,
): boolean {
  const token = tokens[at];
  if (token === undefined || (token.filler && !mixedCase)) return false;
  const code = token.raw;
  if (mixedCase && Object.hasOwn(CODES_AFTER_THE, code) && afterThe(tokens, at)) return true;
  const twoLetters = code.length === 2;
  if (twoLetters ? !isCountryCode(code) : !Object.hasOwn(ALPHA3_CODES, code)) return false;
  return ([1, -1] as const).some((step) =>
    joinedName(tokens, holder, at, step)?.entries.some((entry) => entry.kind === "country"),
  );
}

/**
 * A 2–3 letter capitals token that no name holds is a code when every other token in its
 * segment is filler. A code that is also a filler word ("IN", "OR", "DE", "NO") must be alone
 * in its segment, postal codes aside. Codes in a list ("DE OR NL") count too, as does a
 * 2-letter token that ends its segment right after a city ("Dublin OH", "Berlin DE"). A code
 * these rules leave unread is still a country when it reads as one in prose
 * (`readsAsCountryInProse`: "US and Canada Offices", "must reside in the US"). Right after "the",
 * only a code in CODES_AFTER_THE is read at all ("the HR team", "the IT team" name no country).
 */
function findCodes(tokens: readonly Token[], names: readonly Mention[]): Mention[] {
  const holder = holders(tokens.length, names);
  const mixedCase = tokens.some((token) => HAS_LOWERCASE.test(token.raw));
  const codes: Mention[] = [];
  for (const range of segmentRanges(tokens)) {
    const [first, last] = range;
    // Tokens that aren't only digits, and tokens that are neither filler nor free of a name. A
    // time zone beside a code doesn't block it ("US PT", "FR Eastern Time"); it is counted apart.
    // Nor does a word for a side of the country ("US East Coast"), except for a time-zone code.
    let words = 0;
    let blocking = 0;
    let zones = 0;
    let sides = 0;
    for (let at = first; at <= last; at += 1) {
      const token = tokens[at];
      if (token !== undefined && !DIGITS.test(token.raw)) words += 1;
      if (token !== undefined && (!token.filler || holder[at] !== undefined)) {
        if (token.timeZone && holder[at] === undefined) zones += 1;
        else {
          blocking += 1;
          if (token.side && holder[at] === undefined) sides += 1;
        }
      }
    }
    // Read on first need: undefined until then, null when the segment isn't a list.
    let listItems: Set<number> | null | undefined;
    for (let at = first; at <= last; at += 1) {
      const token = tokens[at];
      if (token === undefined || holder[at] !== undefined || !CAPITALS_CODE.test(token.raw)) {
        continue;
      }
      const next = tokens[at + 1];
      if (next?.gap === "-" && HYPHENATED_WORK_WORDS.includes(`${token.fold}-${next.fold}`)) {
        continue;
      }
      // After "the", only a code English writes there is a country: "the HR team" names none.
      if (afterThe(tokens, at) && !Object.hasOwn(CODES_AFTER_THE, token.raw)) continue;
      // The token counts itself: in `words` always, in `blocking` when it isn't filler or a time
      // zone, in `zones` when it is one. A time zone is alone only beside no other place or zone.
      const alone = token.filler
        ? words === 1
        : token.timeZone
          ? blocking === 0 && zones === 1
          : blocking - sides === 1;
      const previous = holder[at - 1];
      const afterCity =
        at === last &&
        at > first &&
        token.raw.length === 2 &&
        previous !== undefined &&
        previous.last === at - 1 &&
        isCity(previous);
      if (!alone && !afterCity && listItems === undefined) {
        listItems = codeListItems(tokens, range, holder);
      }
      if (alone || afterCity || listItems?.has(at)) {
        codes.push(codeMention(at, token.raw, afterCity));
      } else if (readsAsCountryInProse(tokens, holder, at, mixedCase)) {
        codes.push(codeMention(at, token.raw, false, true));
      }
    }
  }
  return codes;
}

// ——— Rules ———

/** The city takes its entries in these countries only. */
function narrow(mention: Mention, countries: readonly string[]): void {
  mention.candidates = [...countries];
  mention.ambiguous = countries.length > 1;
  mention.countries = mention.ambiguous ? [] : [...countries];
}

/** What reading one code needs to know about the mentions before it. */
interface CodeContext {
  readonly tokens: readonly Token[];
  /** The nearest mention before the code that is still standing. */
  readonly before: Mention | undefined;
  /** `before` and the code are the only places: none stands before `before` or comes after the code. */
  readonly onlyPair: boolean;
  /** An earlier segment holds a token that is neither filler nor part of a standing mention. */
  readonly unknownPlaceBefore: () => boolean;
  /** Drops the mention right before the code (R2). */
  readonly dropBefore: () => void;
}

/** R3: a code after an unknown place is a US state, else an unambiguous country or state. */
function readAfterUnknownPlace(
  code: string,
  country: boolean,
  withSubdivision: readonly string[],
): string[] {
  if (withSubdivision.includes(FIRST_COUNTRY_FOR_CODE)) return [FIRST_COUNTRY_FOR_CODE];
  if (country && withSubdivision.length === 0) return [code];
  if (!country && withSubdivision.length === 1) return [...withSubdivision];
  return [];
}

/** True when a US town with the state's name lies in the US state `code` names ("Ontario, CA"). */
function isUsTownNamedAfter(tokens: readonly Token[], state: Mention, code: string): boolean {
  const name = tokens
    .slice(state.first, state.last + 1)
    .map((token) => token.fold)
    .join(" ");
  return (
    Object.hasOwn(US_TOWNS_NAMED_AFTER_STATES, name) &&
    (US_TOWNS_NAMED_AFTER_STATES[name] ?? []).includes(code)
  );
}

/** R1 for alpha-3 codes, the "K-XX" exception, then R2–R4. Returns the code's countries. */
function readCode(mention: Mention, context: CodeContext): string[] {
  const { tokens, before } = context;
  const code = mention.code ?? "";
  const afterCity = before !== undefined && before.code === null && readsAgainstCode(before);
  // A time zone ("Remote (MT)") is a code only after a city (R2) or an unknown place (R3).
  if (isTimeZone(code) && !afterCity && !context.unknownPlaceBefore()) return [];

  // R1: an alpha-3 code is certain.
  if (code.length === 3 && Object.hasOwn(ALPHA3_CODES, code)) {
    const alpha3 = ALPHA3_CODES[code];
    return alpha3 === undefined ? [] : [alpha3];
  }

  const country = code.length === 2 && isCountryCode(code);
  const withSubdivision = subdivisionCountriesForCode(code);

  // "K-XX": a code, a hyphen with no spaces, then one of K's own subdivision codes ("US-CA").
  const [k] = before?.countries ?? [];
  if (
    before !== undefined &&
    k !== undefined &&
    before.countries.length === 1 &&
    before.first === before.last &&
    before.last === mention.first - 1 &&
    CAPITALS_CODE.test(tokens[before.first]?.raw ?? "") &&
    tokens[mention.first]?.gap === "-" &&
    withSubdivision.includes(k)
  ) {
    return [k];
  }

  // R2: a code after a city reads against the city's countries. A state name reads the same
  // way ("Indiana, IN" is Indiana, not India; "Victoria, BC" is not in Australia).
  if (before !== undefined && afterCity) {
    const matching = before.candidates.filter((each) => withSubdivision.includes(each));
    if (matching.length > 0) {
      narrow(before, matching);
      return matching.length === 1 ? matching : [];
    }
    if (country && before.candidates.includes(code)) {
      narrow(before, [code]);
      // A state followed by its country's code that is also a US state code may be a US town
      // named after the state ("Ontario, CA" is Ontario, California, or the province): unpinned.
      if (isPureSubdivision(before) && withSubdivision.includes(FIRST_COUNTRY_FOR_CODE)) {
        before.unpinned = true;
        mention.unpinned = true;
        // Where that US town is known and no other place settles which it is, both are read:
        // "Toronto, Ontario, CA" and "Ontario, CA, Canada" are the province.
        if (context.onlyPair && isUsTownNamedAfter(tokens, before, code)) {
          return [code, FIRST_COUNTRY_FOR_CODE];
        }
      }
      return [code];
    }
    // The code contradicts the place: drop it and read the code after an unknown place, which
    // the dropped place now is, even in the code's own segment ("Athens GA"). In that segment,
    // only a state code that names one place overrules the city: "Berlin IT" is a department in
    // Berlin, and AM in "Berlin AM" is Armenia or Amazonas.
    const afterUnknown = readAfterUnknownPlace(code, country, withSubdivision);
    if (mention.afterCityInSegment && (withSubdivision.length === 0 || afterUnknown.length === 0)) {
      return [];
    }
    context.dropBefore();
    // The code overrules the place, so its reading is a guess ("Milano (MI)" is no US town, though
    // "Paris, TX" is): its countries stay, but it pins none.
    mention.unpinned = true;
    return afterUnknown;
  }

  // A country name, then a code in the next segment: the country's own code or one of its
  // subdivision codes reads as that country ("India, TN", "Canada, ON"). Else a US state code
  // makes the pair a US town named after a country ("Peru, IN", "Lebanon, PA").
  if (
    before !== undefined &&
    isCountryName(before, tokens) &&
    (tokens[before.last]?.segment ?? -1) + 1 === tokens[mention.first]?.segment
  ) {
    const own = before.candidates.filter((each) => each === code || withSubdivision.includes(each));
    if (own.length > 0) {
      narrow(before, own);
      return own.length === 1 ? own : [];
    }
    if (withSubdivision.includes(FIRST_COUNTRY_FOR_CODE)) {
      context.dropBefore();
      return [FIRST_COUNTRY_FOR_CODE];
    }
  }

  if (context.unknownPlaceBefore()) {
    // A code in brackets after a place the reader doesn't know is a guess too: "Cagliari (CA)" is
    // the province of Cagliari, not California.
    if (OPENING_BRACKET.test(tokens[mention.first]?.gap ?? "")) mention.unpinned = true;
    return readAfterUnknownPlace(code, country, withSubdivision);
  }

  // R4: nothing place-like before it, or it follows a country, region or subdivision.
  if (country) return [code];
  if (withSubdivision.includes(FIRST_COUNTRY_FOR_CODE)) return [FIRST_COUNTRY_FOR_CODE];
  return withSubdivision.length === 1 ? withSubdivision : [];
}

/** R2–R4: reads every code, left to right. A code that names nothing is dropped. */
function readCodes(tokens: readonly Token[], mentions: readonly Mention[]): void {
  const standing: Mention[] = [];
  // The first segment holding a token that is neither filler nor part of a standing mention.
  let firstUnknownSegment = Number.POSITIVE_INFINITY;
  const holder = holders(tokens.length, mentions);
  const markUnknown = (first: number, last: number): void => {
    for (let at = first; at <= last; at += 1) {
      const token = tokens[at];
      // A time zone is not an unknown place ("Remote - Eastern Time (ET)" is not Ethiopia).
      if (token !== undefined && !token.filler && !token.timeZone) {
        firstUnknownSegment = Math.min(firstUnknownSegment, token.segment);
      }
    }
  };
  tokens.forEach((_token, at) => {
    if (holder[at] === undefined) markUnknown(at, at);
  });
  const drop = (mention: Mention): void => {
    mention.dropped = true;
    markUnknown(mention.first, mention.last);
  };
  // The first code with nothing place-like before it, when it is also a US state code.
  let lone: Mention | undefined;

  for (const [index, mention] of mentions.entries()) {
    if (mention.code === null) {
      standing.push(mention);
      continue;
    }
    const segment = tokens[mention.first]?.segment ?? 0;
    const before = standing.at(-1);
    const nothingBefore = before === undefined && !(firstUnknownSegment < segment);
    mention.countries = mention.asCountry
      ? proseCountry(mention.code)
      : readCode(mention, {
          tokens,
          before,
          onlyPair: standing.length === 1 && index === mentions.length - 1,
          unknownPlaceBefore: () => firstUnknownSegment < segment,
          dropBefore: () => {
            if (before !== undefined) drop(before);
            standing.pop();
          },
        });
    if (mention.countries.length === 0) {
      drop(mention);
      continue;
    }
    standing.push(mention);
    if (nothingBefore && !mention.asCountry && isCountryAndStateCode(mention.code)) lone = mention;
  }

  const settled = readCodeRuns(tokens, mentions);
  // "CA" alone could be Canada or California: it is the country only beside another country
  // ("CA, MX", "DE OR NL"), unless a run of codes already settled it.
  if (lone !== undefined && !settled.has(lone)) {
    const kept = lone;
    const besideCountry = mentions.some(
      (other) => other !== kept && !other.dropped && namesCountry(other),
    );
    if (!besideCountry) drop(kept);
  }
}

/** The country a code is when it is a country's own code ("US", "USA"); [] when it isn't. */
function ownCountry(code: string): string[] {
  const country = code.length === 3 ? ALPHA3_CODES[code] : isCountryCode(code) ? code : undefined;
  return country === undefined ? [] : [country];
}

/** The country a code read in prose is: the one English writes after "the" ("UK"), or its own. */
function proseCountry(code: string): string[] {
  const country = CODES_AFTER_THE[code];
  return country === undefined ? ownCountry(code) : [country];
}

/**
 * A member of a run of capitals codes: a code, a city code ("SF") or a country name written as a
 * code ("UK").
 */
interface RunMember {
  readonly mention: Mention;
  readonly kind: "code" | "city" | "country";
  /** The country a city code or a country name stands for; "" for a code. */
  readonly country: string;
}

/**
 * The run member a mention is, or null: a name counts only as one capitals token with one
 * country.
 */
function runMember(tokens: readonly Token[], mention: Mention): RunMember | null {
  if (mention.code !== null) return { mention, kind: "code", country: "" };
  if (mention.dropped || mention.first !== mention.last || mention.offset !== 0) return null;
  const [country, ...others] = mention.candidates;
  if (country === undefined || others.length > 0) return null;
  if (!CAPITALS_CODE.test(tokens[mention.first]?.raw ?? "")) return null;
  if (mention.entries.every((entry) => entry.kind === "city")) {
    return { mention, kind: "city", country };
  }
  if (mention.entries.every((entry) => entry.kind === "country")) {
    return { mention, kind: "country", country };
  }
  return null;
}

/**
 * How the mentions ending at token `from` and starting at token `to` are listed together: "comma"
 * when a comma alone joins them ("XX, K"), "list" when joining words or other list marks do
 * ("GA/PA", "IN or US", "US and the UK"), null when they aren't a list.
 */
function listedTogether(
  tokens: readonly Token[],
  from: number,
  to: number,
): "comma" | "list" | null {
  let joined = false;
  let words = false;
  for (let at = from + 1; at <= to; at += 1) {
    const token = tokens[at];
    if (token === undefined || !LIST_GAP.test(token.gap)) return null;
    if (LIST_MARK.test(token.gap)) joined = true;
    if (at === to) break;
    if (listJoiningWords().has(token.fold)) joined = true;
    else if (!listArticleWords().has(token.fold)) return null;
    words = true;
  }
  if (!joined) return null;
  return !words && COMMA_GAP.test(tokens[to]?.gap ?? "") ? "comma" : "list";
}

/** A name mention that names a country, listed together with the run member beside it. */
function listedWithCountryName(
  tokens: readonly Token[],
  name: Mention | undefined,
  member: Mention,
): boolean {
  if (name === undefined || name.code !== null || name.dropped) return false;
  if (!name.entries.some((entry) => entry.kind === "country")) return false;
  const [left, right] = name.first < member.first ? [name, member] : [member, name];
  return listedTogether(tokens, left.last, right.first) !== null;
}

/**
 * Runs of capitals codes listed together ("GA/PA", "IN, IL, OH", "Remote, CA, US"), read as one,
 * after every code was read on its own. Returns the codes whose reading a run settled.
 * - "XX, K", joined by commas alone and not part of a longer list of country names, where every
 *   code but K is one of K's subdivision codes: K alone, as in an address ("Remote, CA, US" is
 *   the US). "K, XX" reads K alone too, unless XX is also a country's own code: then both are
 *   read, erring open ("US, TX" is the US; "US, LA" is the US and Laos). The US is tried first.
 *   A pair "XX, K" that opens a bracket, with no city or state before it in the part, reads both
 *   too when XX is a country's own code ("Remote (IN, US)" is India and the US; Part 1 NB-3).
 * - Every member a subdivision code of FIRST_COUNTRY_FOR_CODE, or a city code of a city there:
 *   that country when one member is no country code ("IN, IL, OH", "TX, CA", "LA, SF"); none of
 *   them when every member is also a country code ("GA/PA" is Georgia and Pennsylvania or Gabon
 *   and Panama), so the limit is unknown, which never blocks. A country listed with such a run
 *   ("GA, AL, or Canada") is then a place the job may be, but never one it is pinned to
 *   (`Mention.unpinned`; Part 1 NB-5).
 * - Otherwise, a run that names a country that isn't a time zone ("ES, PT", "DE, NL") reads every
 *   code a rule left unread as its own country, a time zone's letters included ("PT").
 * Linear in the number of mentions.
 */
function readCodeRuns(tokens: readonly Token[], mentions: readonly Mention[]): Set<Mention> {
  const settled = new Set<Mention>();
  const members = mentions.map((mention) => runMember(tokens, mention));
  // Whether a city or state stands before a mention, read once over the part as the runs settle:
  // a mention behind `start` is settled for good.
  let scanned = 0;
  let cityOrStateSeen = false;
  const cityOrStateBefore = (at: number): boolean => {
    for (; scanned < at; scanned += 1) {
      const mention = mentions[scanned];
      if (mention !== undefined && isCityOrState(mention)) cityOrStateSeen = true;
    }
    return cityOrStateSeen;
  };
  let start = 0;
  while (start < mentions.length) {
    if (members[start] === null) {
      start += 1;
      continue;
    }
    let end = start;
    let commas = true;
    while (end + 1 < mentions.length && members[end + 1] !== null) {
      const link = listedTogether(tokens, mentions[end]?.last ?? 0, mentions[end + 1]?.first ?? 0);
      if (link === null) break;
      if (link === "list") commas = false;
      end += 1;
    }
    const first = mentions[start];
    const last = mentions[end];
    if (end > start && first !== undefined && last !== undefined) {
      const inList =
        listedWithCountryName(tokens, mentions[start - 1], first) ||
        listedWithCountryName(tokens, mentions[end + 1], last);
      const run = members.slice(start, end + 1).filter((member) => member !== null);
      const commaPair = commas && !inList;
      const bracketPair =
        commaPair &&
        end === start + 1 &&
        OPENING_BRACKET.test(tokens[first.first]?.gap ?? "") &&
        !cityOrStateBefore(start);
      if (settleRun(run, commaPair, bracketPair, settled)) {
        unpinListedNames(tokens, mentions, start, end);
      }
    }
    start = end + 1;
  }
  return settled;
}

/** A standing city or state, by name or by a code that read as no country's own. */
function isCityOrState(mention: Mention): boolean {
  if (mention.dropped) return false;
  return mention.code === null ? readsAgainstCode(mention) : !namesCountry(mention);
}

/**
 * Marks the country names listed with the run of mentions `start`–`end`, on either side and
 * along the list, as unpinned (Part 1 NB-5). Each name is walked to once from each side.
 */
function unpinListedNames(
  tokens: readonly Token[],
  mentions: readonly Mention[],
  start: number,
  end: number,
): void {
  for (const step of [-1, 1] as const) {
    let edge = step < 0 ? start : end;
    for (let next = edge + step; ; next += step) {
      const name = mentions[next];
      const member = mentions[edge];
      if (name === undefined || member === undefined) break;
      if (!listedWithCountryName(tokens, name, member)) break;
      name.unpinned = true;
      edge = next;
    }
  }
}

/**
 * Reads one run of two or more members (see `readCodeRuns`). Returns true when every member is
 * both a country's code and a US state's, so the run reads as none of them.
 */
function settleRun(
  run: readonly RunMember[],
  commaPair: boolean,
  bracketPair: boolean,
  settled: Set<Mention>,
): boolean {
  const codes = run.filter((member) => member.kind === "code");
  if (codes.length === 0) return false;
  const settle = (member: RunMember, countries: string[]): void => {
    member.mention.countries = countries;
    member.mention.dropped = countries.length === 0;
    settled.add(member.mention);
  };
  const country = commaPair ? runCountry(run) : null;
  if (country !== null) {
    for (const member of codes) {
      const own = bracketPair ? ownCountry(member.mention.code ?? "") : [];
      settle(member, own.length > 0 ? own : [country]);
    }
    return false;
  }
  const inFirstCountry = run.every((member) =>
    member.kind === "code"
      ? subdivisionCountriesForCode(member.mention.code ?? "").includes(FIRST_COUNTRY_FOR_CODE)
      : member.kind === "city" && member.country === FIRST_COUNTRY_FOR_CODE,
  );
  if (inFirstCountry) {
    const certain = run.some(
      (member) => member.kind === "city" || ownCountry(member.mention.code ?? "").length === 0,
    );
    for (const member of codes) settle(member, certain ? [FIRST_COUNTRY_FOR_CODE] : []);
    return !certain;
  }
  const namesACountry = run.some(
    (member) =>
      member.kind === "country" ||
      (member.kind === "code" &&
        ownCountry(member.mention.code ?? "").length > 0 &&
        !isTimeZone(member.mention.code ?? "")),
  );
  if (!namesACountry) return false;
  for (const member of codes) {
    const own = ownCountry(member.mention.code ?? "");
    if (member.mention.countries.length === 0 && own.length > 0) settle(member, own);
    else settled.add(member.mention);
  }
  return false;
}

/**
 * K in "XX, K" or "K, XX": a member that is a country's own code, or its name written as a code
 * ("USA"), such that every other member is a code that is one of K's subdivision codes, and no
 * member after K is also a country's own code ("CA, NL" is Canada and the Netherlands, though NL
 * is a Canadian province). FIRST_COUNTRY_FOR_CODE first, then the last such member; null when
 * there is none.
 */
function runCountry(run: readonly RunMember[]): string | null {
  // For each country, how many codes in the run are its subdivision codes.
  const subdivisionCodes = new Map<string, number>();
  let codeCount = 0;
  for (const member of run) {
    if (member.kind !== "code") continue;
    codeCount += 1;
    for (const country of subdivisionCountriesForCode(member.mention.code ?? "")) {
      subdivisionCodes.set(country, (subdivisionCodes.get(country) ?? 0) + 1);
    }
  }
  // Whether a member after each one is a country's own code, read from the end.
  const countryCodeAfter: boolean[] = [];
  let seen = false;
  for (let at = run.length - 1; at >= 0; at -= 1) {
    countryCodeAfter[at] = seen;
    const member = run[at];
    if (member?.kind === "code" && ownCountry(member.mention.code ?? "").length > 0) seen = true;
  }
  const others = run.length - 1;
  const found: string[] = [];
  for (const [at, member] of run.entries()) {
    if (member.kind === "city" || countryCodeAfter[at] === true) continue;
    const code = member.mention.code ?? "";
    const isCode = member.kind === "code";
    const [country] = isCode ? ownCountry(code) : [member.country];
    if (country === undefined) continue;
    const selfSubdivision = isCode && subdivisionCountriesForCode(code).includes(country) ? 1 : 0;
    // Every member but K is a code, and one of K's subdivision codes.
    if (
      codeCount - (isCode ? 1 : 0) === others &&
      (subdivisionCodes.get(country) ?? 0) - selfSubdivision === others
    ) {
      found.push(country);
    }
  }
  return found.includes(FIRST_COUNTRY_FOR_CODE) ? FIRST_COUNTRY_FOR_CODE : (found.at(-1) ?? null);
}

/**
 * A mention that names a country itself: a country name or a code read as a country. A state
 * or a city doesn't ("GA, Atlanta" is Georgia).
 */
function namesCountry(mention: Mention): boolean {
  if (mention.code === null) {
    return (
      mention.countries.length > 0 && mention.entries.some((entry) => entry.kind === "country")
    );
  }
  const own = mention.code.length === 3 ? ALPHA3_CODES[mention.code] : mention.code;
  return own !== undefined && mention.countries.includes(own);
}

/** A country or region name, or a code that is a country's: what "US hours" can qualify. */
function isCountryOrRegion(mention: Mention): boolean {
  const { code } = mention;
  if (code === null) {
    return mention.entries.some((entry) => entry.kind === "country" || entry.kind === "region");
  }
  return code.length === 3 ? Object.hasOwn(ALPHA3_CODES, code) : isCountryCode(code);
}

/** For each token, the last token of the run of time-zone tokens in its segment that starts there (itself minus one when it isn't one). */
function timeZoneRunEnds(tokens: readonly Token[]): number[] {
  const ends = new Array<number>(tokens.length).fill(-1);
  for (let at = tokens.length - 1; at >= 0; at -= 1) {
    const token = tokens[at];
    const next = tokens[at + 1];
    if (token?.timeZone !== true) ends[at] = at - 1;
    else if (next?.timeZone === true && next.segment === token.segment)
      ends[at] = ends[at + 1] ?? at;
    else ends[at] = at;
  }
  return ends;
}

/**
 * The last token of the hours or time-zone words directly after the mention, in its segment
 * ("US hours", "EU time zones", "Germany working hours", "US Eastern Time", "FR PT"); -1 when
 * none follow. Han, kana and Thai words have no spaces to tell where a name ends. `runEnds`
 * says where each run of time-zone tokens ends, so it is read once, not once per mention.
 */
function qualifierEnd(
  tokens: readonly Token[],
  mention: Mention,
  runEnds: readonly number[],
): number {
  const previous = tokens[mention.last];
  const at = mention.last + 1;
  const next = tokens[at];
  if (previous === undefined || next === undefined || previous.unspaced) return -1;
  if (next.segment !== previous.segment) return -1;
  const zoneEnd = next.timeZone ? (runEnds[at] ?? at) : at - 1;
  return Math.max(zoneEnd, at + phraseLengthAt(tokens, at, qualifierPhraseWords()) - 1);
}

/**
 * Only list-joining words ("and", "or") and punctuation other than brackets lie between token
 * `from` and token `to`: "US, Canada" and "UK/Ireland" are a list, "US (UK hours)" is not.
 */
function onlyJoinersBetween(tokens: readonly Token[], from: number, to: number): boolean {
  for (let at = from + 1; at <= to; at += 1) {
    const token = tokens[at];
    if (token === undefined || BRACKET.test(token.gap)) return false;
    if (at < to && !listJoiningWords().has(token.fold) && !listArticleWords().has(token.fold)) {
      return false;
    }
  }
  return true;
}

/**
 * A country or region right before hours, a time zone or a preference word ("US hours", "EU
 * time zones", "UK preferred") is a note, not a place; so is every country or region before it
 * in the same list ("US, Canada time zones", "UK/Ireland time zone"), joined by nothing but
 * punctuation and words such as "and". Their mentions are taken out before any rule reads them,
 * so "Berlin (US hours)" isn't a contradiction. Their tokens, and the words after them, become
 * time-zone words: never a place, and unrecognised for "anywhere" unless the part also says
 * "worldwide" (`qualifiers` tells where they are).
 */
function withoutQualifiers(
  tokens: readonly Token[],
  mentions: readonly Mention[],
): { tokens: readonly Token[]; mentions: Mention[]; qualifiers: Qualifier[] } {
  const qualifiers: Qualifier[] = [];
  const isQualifier = new Array<boolean>(mentions.length).fill(false);
  const runEnds = timeZoneRunEnds(tokens);
  mentions.forEach((mention, at) => {
    const end = isCountryOrRegion(mention) ? qualifierEnd(tokens, mention, runEnds) : -1;
    if (end <= mention.last) return;
    isQualifier[at] = true;
    qualifiers.push({ first: mention.first, last: end });
    // Each earlier mention walks back only over mentions not yet taken, so the walks don't overlap.
    for (let before = at - 1; before >= 0 && isQualifier[before] === false; before -= 1) {
      const earlier = mentions[before];
      const later = mentions[before + 1];
      if (earlier === undefined || later === undefined || !isCountryOrRegion(earlier)) break;
      if (!onlyJoinersBetween(tokens, earlier.last, later.first)) break;
      isQualifier[before] = true;
      qualifiers.push({ first: earlier.first, last: later.first - 1 });
    }
  });
  const kept = mentions.filter((_mention, at) => !isQualifier[at]);
  if (qualifiers.length === 0) return { tokens, mentions: kept, qualifiers };
  const inside = new Array<boolean>(tokens.length).fill(false);
  for (const { first, last } of qualifiers) inside.fill(true, first, last + 1);
  return {
    tokens: tokens.map((token, at) => (inside[at] === true ? { ...token, timeZone: true } : token)),
    mentions: kept,
    qualifiers,
  };
}

/** R5: a name with several candidates takes the ones other mentions resolved to. */
function settleAmbiguousNames(mentions: readonly Mention[]): void {
  const standing = mentions.filter((mention) => !mention.dropped);
  const settled = new Set(standing.flatMap((mention) => mention.countries));
  for (const name of standing) {
    if (!name.ambiguous) continue;
    const picked = name.candidates.filter((candidate) => settled.has(candidate));
    if (picked.length === 0) continue;
    name.candidates = picked;
    name.countries = picked;
    name.ambiguous = false;
  }
}

/** A country, a subdivision or a code, as opposed to a city or a region. */
function isCountryLike(mention: Mention): boolean {
  if (mention.code !== null) return true;
  if (isCity(mention)) return false;
  return mention.entries.some((entry) => entry.kind === "country" || entry.kind === "subdivision");
}

/**
 * R6: a city, or a name that is only a subdivision, directly followed by a country, subdivision
 * or code whose countries (or, unresolved, whose candidates) are none of its candidates, is
 * dropped ("Paris, Texas", "Victoria, BC", "Athens, Georgia"). Read right to left, so a dropped name never contradicts the one before it
 * ("Lahore, Punjab, Pakistan"). A place with its own code is not contradicted by the country it
 * belongs to ("Hong Kong and China" names both). A town that only shares a hub's name is dropped
 * too (`isNamesake`).
 */
function dropContradicted(tokens: readonly Token[], mentions: readonly Mention[]): void {
  let next: Mention | undefined;
  let afterNext: Mention | undefined;
  for (let position = mentions.length - 1; position >= 0; position -= 1) {
    const mention = mentions[position];
    if (mention === undefined || mention.dropped) continue;
    // An unresolved next place contradicts when none of its candidates fit ("Athens, Georgia").
    const nextCountries = next?.countries.length ? next.countries : (next?.candidates ?? []);
    const contradicted =
      mention.code === null &&
      (isCity(mention) || isPureSubdivision(mention)) &&
      next !== undefined &&
      isCountryLike(next) &&
      nextCountries.length > 0 &&
      !nextCountries.some((each) => mention.candidates.includes(each)) &&
      !nextCountries.some((each) => belongsTo(mention, each));
    if (contradicted || isNamesake(tokens, mention, next, afterNext)) {
      mention.dropped = true;
    } else {
      afterNext = next;
      next = mention;
    }
  }
}

/**
 * The mention is a town or district of `HUB_NAMESAKES`, written with its city and country: "San
 * Francisco, Córdoba, Argentina". Only commas may join it to the city, and the country must
 * follow: "San Francisco or Córdoba, Argentina" names two places.
 */
function isNamesake(
  tokens: readonly Token[],
  mention: Mention,
  next: Mention | undefined,
  afterNext: Mention | undefined,
): boolean {
  if (next === undefined || afterNext === undefined || !isCountryLike(afterNext)) return false;
  if (next.first !== mention.last + 1 || !COMMA_GAP.test(tokens[next.first]?.gap ?? "")) {
    return false;
  }
  const name = tokens
    .slice(mention.first, mention.last + 1)
    .map((token) => token.fold)
    .join(" ");
  return next.entries.some(
    (entry) =>
      entry.kind === "city" &&
      afterNext.countries.includes(entry.city.country) &&
      Object.hasOwn(HUB_NAMESAKES, entry.city.key) &&
      (HUB_NAMESAKES[entry.city.key] ?? []).some((each) => nameKey(each) === name),
  );
}

/** The mention is a place with its own code that belongs to `country` ("Hong Kong" to China). */
function belongsTo(mention: Mention, country: string): boolean {
  return mention.candidates.some(
    (each) => Object.hasOwn(WRITTEN_WITH_COUNTRY, each) && WRITTEN_WITH_COUNTRY[each] === country,
  );
}

function cityKeys(mention: Mention): string[] {
  const cities = mention.entries.flatMap((entry) => (entry.kind === "city" ? [entry.city] : []));
  // An ambiguous city keeps every candidate key, A–Z.
  if (mention.ambiguous) return cities.map((city) => city.key).sort();
  return cities.filter((city) => mention.countries.includes(city.country)).map((city) => city.key);
}

// ——— The state a city is written with ———

/** A subdivision of one country, as a text writes it. */
interface WrittenState {
  readonly id: string;
  readonly first: number;
  readonly last: number;
  /** Written as a code ("OR"), not a name ("Oregon"). */
  readonly coded: boolean;
  /** The name is also a city of that country ("New York", "São Paulo"). */
  readonly alsoCity: boolean;
}

/** What `writtenStates` knows about a part. */
interface StateContext {
  readonly tokens: readonly Token[];
  readonly holder: ReadonlyArray<Mention | undefined>;
  /** For each segment, how many of its tokens aren't only digits. */
  readonly words: readonly number[];
  /** The standing city mentions, left to right. */
  readonly cities: readonly Mention[];
  /** The state of a country written directly before the first of `cities`, read once each. */
  readonly beforeFirstCity: (country: string) => WrittenState | null;
}

/** The mention is, or can be, a city of that country. */
function isCityIn(mention: Mention, country: string): boolean {
  return mention.entries.some((entry) => entry.kind === "city" && entry.city.country === country);
}

/** The id of the subdivision of that country the mention's name is, if any. */
function namedStateIn(mention: Mention, country: string): string | undefined {
  for (const entry of mention.entries) {
    if (entry.kind === "subdivision" && entry.country === country) return entry.id;
  }
  return undefined;
}

/** Nothing but digits follows token `at` in its segment ("Melbourne VIC 3000"). */
function endsSegment(tokens: readonly Token[], at: number): boolean {
  const segment = tokens[at]?.segment;
  let next = at + 1;
  while (tokens[next]?.segment === segment && DIGITS.test(tokens[next]?.raw ?? "")) next += 1;
  return tokens[next]?.segment !== segment;
}

/**
 * The subdivision of `country` written at token `at`: a name, or one of its codes, in capitals at
 * the end of a segment ("Melbourne VIC") or in any case in one of its own ("austin, tx"). A code
 * reads as the state whatever the rules made of it, but the country's own code is none
 * ("Bengaluru, IN"), nor is a time zone in brackets ("Austin (CT)").
 */
function stateAt(context: StateContext, at: number, country: string): WrittenState | null {
  const { tokens, holder, words } = context;
  const token = tokens[at];
  if (token === undefined) return null;
  const mention = holder[at];
  if (mention !== undefined && mention.code === null) {
    const id = namedStateIn(mention, country);
    if (id === undefined) return null;
    const { first, last } = mention;
    return { id, first, last, coded: false, alsoCity: isCityIn(mention, country) };
  }
  const code = token.raw.toUpperCase();
  const id = subdivisionIdForCode(country, code);
  if (id === undefined || ownCountry(code).includes(country)) return null;
  if (isTimeZone(code) && OPENING_BRACKET.test(token.gap)) return null;
  const alone = mention !== undefined || words[token.segment] === 1;
  if (!alone && !(token.raw === code && endsSegment(tokens, at))) return null;
  return { id, first: at, last: at, coded: true, alsoCity: false };
}

/**
 * The subdivision written directly after (`step` 1) or before (-1) the tokens `first`–`last`, as in
 * an address: over spaces, commas, colons, dashes and brackets, past filler ("Portland (Hybrid),
 * OR") and the other words of the same segment ("Portland Office, OR"), or in "Portland, US-OR".
 */
function stateBeside(
  context: StateContext,
  { first, last }: { readonly first: number; readonly last: number },
  country: string,
  step: 1 | -1,
): WrittenState | null {
  const { tokens, holder } = context;
  const segment = tokens[step > 0 ? last : first]?.segment;
  for (let at = step > 0 ? last + 1 : first - 1; ; at += step) {
    const token = tokens[at];
    // The gap between two tokens is written on the later one.
    const gap = tokens[step > 0 ? at : at + 1]?.gap;
    if (token === undefined || gap === undefined || !ADDRESS_GAP.test(gap)) return null;
    const state = stateAt(context, at, country);
    if (state !== null) return state;
    const mention = holder[at];
    if (mention !== undefined) {
      const prefixed = step > 0 && tokens[mention.last + 1]?.gap === "-";
      return prefixed && onlyCountry(mention, country)
        ? stateAt(context, mention.last + 1, country)
        : null;
    }
    if (listJoiningWords().has(token.fold)) return null;
    if (!token.filler && token.segment !== segment) return null;
  }
}

/**
 * True when a state's name after a city is the city's state, not the next item of a list of cities
 * or states: neither name is both ("Portland, Oregon"), both are the same ("New York, New York"),
 * or the part is an address that ends in the country ("Rochester, New York, United States").
 */
function isStateOfCity(
  context: StateContext,
  city: Mention,
  state: WrittenState,
  country: string,
): boolean {
  if (state.coded) return true;
  const own = namedStateIn(city, country);
  if (own !== undefined) return own === state.id;
  if (!state.alsoCity) return true;
  const { tokens, holder, cities } = context;
  const next = holder[state.last + 1];
  return (
    cities.length === 2 &&
    cities[0] === city &&
    next !== undefined &&
    onlyCountry(next, country) &&
    ADDRESS_GAP.test(tokens[next.first]?.gap ?? "")
  );
}

/**
 * The ids of the subdivisions of `country` the part writes the city with: the one after it, and any
 * listed with that one ("Kansas City, MO/KS"). A part whose only city follows its only state reads
 * the other way round ("US, WA, Seattle"). `[]` when it writes none, or it isn't sure which is the
 * city's, as in a list of states ("New York, NJ, CT") or a state-first list of cities.
 */
function writtenStates(context: StateContext, city: Mention, country: string): string[] {
  const { tokens, cities } = context;
  const after = stateBeside(context, city, country, 1);
  const stateFirst = context.beforeFirstCity(country);
  if (stateFirst !== null && cities.length > 1) return [];
  if (after === null) {
    const sure =
      stateFirst !== null &&
      isStateOfCity(context, city, stateFirst, country) &&
      (namedStateIn(city, country) ?? stateFirst.id) === stateFirst.id &&
      stateBeside(context, stateFirst, country, -1) === null;
    return sure ? subdivisionIdsWritten(stateFirst.id) : [];
  }
  if (!isStateOfCity(context, city, after, country)) return [];
  const ids = [after.id];
  for (let { last } = after; ; ) {
    let at = last + 1;
    while (listJoiningWords().has(tokens[at]?.fold ?? "") && stateAt(context, at, country) === null)
      at += 1;
    const next = stateAt(context, at, country);
    if (next === null || next.alsoCity || listedTogether(tokens, last, next.first) === null) break;
    ids.push(next.id);
    last = next.last;
  }
  if (ids.length > 1 && namedStateIn(city, country) !== undefined) return [];
  return ids.flatMap(subdivisionIdsWritten);
}

/** What the states of a part are read with, once per part that names a city. */
function stateContext(tokens: readonly Token[], mentions: readonly Mention[]): StateContext {
  const words: number[] = [];
  for (const token of tokens) {
    words[token.segment] = (words[token.segment] ?? 0) + (DIGITS.test(token.raw) ? 0 : 1);
  }
  const cities = mentions.filter((mention) => !mention.dropped && cityKeys(mention).length > 0);
  const [first] = cities;
  const before = new Map<string, WrittenState | null>();
  const context: StateContext = {
    tokens,
    holder: holders(tokens.length, mentions),
    words,
    cities,
    beforeFirstCity: (country) => {
      let state = before.get(country);
      if (state === undefined) {
        state = first === undefined ? null : stateBeside(context, first, country, -1);
        before.set(country, state);
      }
      return state;
    },
  };
  return context;
}

/**
 * Whether a place the reader knows starts at token `at`: a worldwide word, a capitals country
 * code (alpha-2 or alpha-3) that isn't also a filler word, or the start of a country, region,
 * subdivision or city name, including a name inside a run of Han, kana or Thai. A time-zone
 * word is no place.
 */
function startsPlace(tokens: readonly Token[], at: number): boolean {
  const token = tokens[at];
  if (token === undefined) return false;
  if (worldwideTokenWords().has(token.fold)) return true;
  if (token.timeZone) return false;
  if (
    !token.filler &&
    CAPITALS_CODE.test(token.raw) &&
    (isCountryCode(token.raw) || Object.hasOwn(ALPHA3_CODES, token.raw))
  ) {
    return true;
  }
  return (
    longestName(tokens, at) !== null || (token.unspaced && namesInsideRun(tokens, at).length > 0)
  );
}

/**
 * For each token position, how many places start before it, so that "does a place start in this
 * range" is a subtraction. One pass over the part.
 */
function placeStartCounts(tokens: readonly Token[]): number[] {
  const counts = new Array<number>(tokens.length + 1).fill(0);
  tokens.forEach((_token, at) => {
    counts[at + 1] = (counts[at] ?? 0) + (startsPlace(tokens, at) ? 1 : 0);
  });
  return counts;
}

/**
 * For each token position, where the next remote word or phrase starts at or after it
 * (`tokens.length` when none does). A whole word or phrase only: "from" is not a break, "remote"
 * and "work from home" are.
 */
function nextRemoteStarts(tokens: readonly Token[]): number[] {
  const next = new Array<number>(tokens.length + 1).fill(tokens.length);
  for (let at = tokens.length - 1; at >= 0; at -= 1) {
    next[at] = phraseLengthAt(tokens, at, remotePhraseWords()) > 0 ? at : (next[at + 1] ?? at);
  }
  return next;
}

/**
 * Where an unbracketed exclusion's clause, whose first token is `from`, ends: at the next remote
 * word or phrase. A one-word remote word that only lead words ("for", "of", "workers", "hires",
 * …) separate from the exclusion word names who is excluded, so it doesn't end the clause
 * ("except for remote work from Russia", "excluding remote hires in Belarus"); a remote phrase of
 * several words ("work from home") still does. The walk stops at the first other word, so walks
 * for different exclusion words never cover the same tokens.
 */
function clauseEnd(
  tokens: readonly Token[],
  from: number,
  remoteStarts: readonly number[],
): number {
  let at = from;
  while (at < tokens.length) {
    const phrase = phraseLengthAt(tokens, at, remotePhraseWords());
    if (phrase === 1 || (phrase === 0 && exclusionLeadWords().has(tokens[at]?.fold ?? ""))) {
      at += 1;
    } else {
      break;
    }
  }
  return remoteStarts[at] ?? tokens.length;
}

/**
 * The tokens an exclusion word takes out of a part: the word itself ("except", "outside", "not
 * in", or "but" right after "anywhere") and its clause.
 * - Inside brackets, the clause runs to the end of the bracket group.
 * - Outside brackets, it runs to the next remote word or phrase (`clauseEnd`), or the end of the
 *   part, and the exclusion counts only when a place starts somewhere in it ("excluding
 *   sanctioned countries (Cuba, Iran)" does; "Outside IR35" and "Outside Sales" don't, and stay
 *   ordinary words).
 * Null when no exclusion counts. Linear in the part's length: an exclusion inside the previous
 * one's clause is skipped, and "does a place start in this range" is a subtraction.
 */
function exclusionRanges(
  tokens: readonly Token[],
): { words: readonly boolean[]; region: readonly boolean[] } | null {
  const found: Array<{ at: number; length: number }> = [];
  for (let at = 0; at < tokens.length; at += 1) {
    let length = phraseLengthAt(tokens, at, exclusionPhraseWords());
    const before = tokens[at - 1];
    if (
      length === 0 &&
      tokens[at]?.fold === "but" &&
      before !== undefined &&
      exclusionButAfterWords().has(before.fold) &&
      /^[\s,]*$/u.test(tokens[at]?.gap ?? "")
    ) {
      length = 1;
    }
    if (length > 0) {
      found.push({ at, length });
      at += length - 1;
    }
  }
  if (found.length === 0) return null;

  // Each token's bracket depth, and the lowest depth its gap went through (a ")" closes a group).
  const depth = new Array<number>(tokens.length).fill(0);
  const lowest = new Array<number>(tokens.length).fill(0);
  let current = 0;
  tokens.forEach((token, at) => {
    let low = current;
    if (BRACKET.test(token.gap)) {
      for (const character of token.gap) {
        if (OPENING_BRACKET.test(character)) current += 1;
        else if (BRACKET.test(character) && current > 0) current -= 1;
        low = Math.min(low, current);
      }
    }
    depth[at] = current;
    lowest[at] = low;
  });

  const words = new Array<boolean>(tokens.length).fill(false);
  const region = new Array<boolean>(tokens.length).fill(false);
  let regionEnd = -1;
  let any = false;
  // Read on first need, once per part.
  let remoteStarts: number[] | undefined;
  let placeCounts: number[] | undefined;
  for (const { at, length } of found) {
    if (at <= regionEnd) continue;
    const from = at + length;
    let end = from;
    if ((depth[at] ?? 0) === 0) {
      remoteStarts ??= nextRemoteStarts(tokens);
      end = clauseEnd(tokens, from, remoteStarts);
      placeCounts ??= placeStartCounts(tokens);
      if ((placeCounts[end] ?? 0) - (placeCounts[from] ?? 0) === 0) continue;
    } else {
      while (end < tokens.length && (lowest[end] ?? 0) >= (depth[at] ?? 0)) end += 1;
    }
    any = true;
    words.fill(true, at, from);
    region.fill(true, from, end);
    regionEnd = end - 1;
  }
  return any ? { words, region } : null;
}

/** The same tokens, with segment numbers that start at 0 and go up by one again. */
function renumbered(tokens: readonly Token[]): Token[] {
  let segment = -1;
  let previous = -1;
  return tokens.map((token) => {
    if (token.segment !== previous || segment < 0) {
      segment += 1;
      previous = token.segment;
    }
    return { ...token, segment };
  });
}

/** What reading a run of tokens gives, before any exclusion is applied. */
function readTokens(written: readonly Token[]): PartReading {
  if (written.length === 0) {
    return { readings: [], unrecognised: false, unrecognisedBesideQualifiers: false };
  }
  const names = keepWholeSegmentSubdivisions(written, findNames(written));
  const qualified = withoutQualifiers(
    written,
    withCityCodesBesideCities(
      written,
      withLeadingCityCode(
        written,
        [...names, ...findCodes(written, names)].sort(
          (a, b) => a.first - b.first || a.offset - b.offset,
        ),
      ),
    ),
  );
  const { tokens, qualifiers } = qualified;
  const mentions = withOwnCodePlaces(tokens, qualified.mentions);
  readCodes(tokens, mentions);
  settleAmbiguousNames(mentions);
  dropContradicted(tokens, mentions);
  let states: StateContext | undefined;
  const statesOf = (city: Mention, country: string): string[] =>
    writtenStates((states ??= stateContext(tokens, mentions)), city, country);
  return {
    readings: mentions
      .filter((mention) => !mention.dropped)
      .map((mention) => readingOf(mention, statesOf)),
    unrecognised: hasUnrecognisedToken(tokens, mentions, []),
    unrecognisedBesideQualifiers: hasUnrecognisedToken(tokens, mentions, qualifiers),
  };
}

/**
 * The ids of the subdivisions a mention is: a name that is no city or country ("Texas"; "New York"
 * may be the city), or a code read as a country's subdivision, not as a country ("TX").
 */
function subdivisionsOf(mention: Mention): string[] {
  const { code, countries } = mention;
  if (code === null) {
    if (isCity(mention)) return [];
    return mention.entries.flatMap((entry) =>
      entry.kind === "subdivision" && countries.includes(entry.country) ? [entry.id] : [],
    );
  }
  const own = ownCountry(code);
  return countries.flatMap((country) =>
    own.includes(country) ? [] : (subdivisionIdForCode(country, code) ?? []),
  );
}

/** What one standing mention adds to the answer. An unpinned country counts like a region's. */
function readingOf(
  mention: Mention,
  statesOf: (city: Mention, country: string) => string[],
): Reading {
  const { countries, regionMembers, unpinned } = mention;
  const cities = cityKeys(mention);
  return {
    countries: unpinned ? [] : countries,
    regionCountries: regionMembers,
    unpinnedCountries: unpinned ? countries : [],
    cities,
    citySubdivisions: cities.map((key) => statesOf(mention, cityWithKey(key)?.country ?? "")),
    subdivisions: subdivisionsOf(mention),
    namesCountry: namesCountry(mention),
  };
}

/**
 * One part, read with the rules applied in this order:
 * - Before any rule: what an exclusion word takes out ("except Russia", "outside the EU") is read
 *   on its own and left out of the part; the countries it names, and the members of the regions
 *   it names, are taken from every reading that is left. The word and what it excludes count as
 *   understood, so the rest of the part decides. A state, a city or a code that isn't a country's
 *   own ("except California") excludes no country.
 * - Before any rule: a country or region right before hours, a time zone or a preference word
 *   ("US hours", "EU time zones") is a note, not a place, and is taken out.
 * - Before any rule: a place with its own code written as an address with the country it belongs
 *   to ("Hong Kong, China", "Macau - China") is that place: the country's mention reads as it.
 * - R1: a country name, alias or alpha-3 code gives its country; a region gives its members.
 * - R2–R4, for codes left to right: after a city or a state name, the code reads against that
 *   place's countries, and a place it contradicts is dropped (R2); right after a country name,
 *   the country's own code or subdivision code is that country, and another US state code is a
 *   US town ("Peru, IN"); after an unknown place, a US state code, else an unambiguous country
 *   or state code (R3); otherwise a country code, else a US state code, else the one country
 *   with that state code (R4). "US-CA" is one place. A city code that leads its part is the
 *   city ("LA, CA"). A time zone ("Remote (MT)") is a code only under R2 or R3. The first
 *   code, with nothing before it, that is both a country and a US state code ("CA") is the
 *   country only when another mention names a country ("CA, US"); else it gives none.
 * - R5: a name several countries share takes the one another mention resolved to, else none.
 * - R6: a city or state that the next place contradicts, under every reading of that place, is
 *   dropped.
 */
function readPart(part: string): PartReading {
  const written = tokenize(part);
  const exclusion = exclusionRanges(written);
  if (exclusion === null) return readTokens(written);

  const kept = readTokens(
    renumbered(written.filter((_token, at) => !exclusion.words[at] && !exclusion.region[at])),
  );
  const excluded = readTokens(renumbered(written.filter((_token, at) => exclusion.region[at])));
  const removed = new Set(
    excluded.readings.flatMap((reading) => [
      ...(reading.namesCountry ? [...reading.countries, ...reading.unpinnedCountries] : []),
      ...reading.regionCountries,
    ]),
  );
  return {
    ...kept,
    readings: kept.readings.map((reading) => ({
      ...reading,
      countries: reading.countries.filter((country) => !removed.has(country)),
      regionCountries: reading.regionCountries.filter((country) => !removed.has(country)),
      unpinnedCountries: reading.unpinnedCountries.filter((country) => !removed.has(country)),
    })),
  };
}

/**
 * A token that no mention naming a country holds, and that is neither filler nor a single
 * letter. A name that settled on no country ("Cambridge", "Georgia") and a code that named
 * nothing ("EST", "DE") hold theirs even when the word is also filler: they are something the
 * reader didn't understand. So is a time zone. A remote word that reads as a code ("WFH") is
 * not. The `excused` tokens are left out of the count.
 */
function hasUnrecognisedToken(
  tokens: readonly Token[],
  mentions: readonly Mention[],
  excused: readonly Qualifier[],
): boolean {
  const isNamed = (mention: Mention): boolean =>
    !mention.dropped && (mention.countries.length > 0 || mention.regionMembers.length > 0);
  const named = holders(tokens.length, mentions.filter(isNamed));
  const excusedAt = new Array<boolean>(tokens.length).fill(false);
  for (const { first, last } of excused) excusedAt.fill(true, first, last + 1);
  const unsettled = holders(
    tokens.length,
    mentions.filter((mention) => !isNamed(mention)),
  );
  return tokens.some((token, at) => {
    if (named[at] !== undefined || excusedAt[at]) return false;
    if (token.timeZone) return true;
    const filler =
      token.filler && (unsettled[at] === undefined || remoteAndWorldwideWords().has(token.fold));
    return !filler && !(!token.unspaced && SINGLE_LETTER.test(token.fold));
  });
}

/** The text cut at ";", "|" and line breaks that are outside "()" and "[]". */
function splitParts(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if (character === "(" || character === "[") depth += 1;
    else if ((character === ")" || character === "]") && depth > 0) depth -= 1;
    const separator =
      character === ";" || character === "|" || character === "\n" || character === "\r";
    if (depth === 0 && separator) {
      parts.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  parts.push(current);
  return parts.filter((each) => each.trim() !== "");
}

function frozenInfo(
  countries: string[],
  namedCountries: string[],
  cities: string[],
  remote: boolean,
  remoteCountries: "anywhere" | string[] | null,
): PlaceInfo {
  return Object.freeze({
    countries: Object.freeze(countries),
    namedCountries: Object.freeze(namedCountries),
    cities: Object.freeze(cities),
    remote,
    remoteCountries: Array.isArray(remoteCountries)
      ? Object.freeze(remoteCountries)
      : remoteCountries,
  });
}

const NOTHING = frozenInfo([], [], [], false, null);

/** Answers by the raw text read. Emptied when full, as `matching.ts` empties its `regexCache`. */
const remembered = new Map<string, PlaceInfo>();

/** The countries each answer read from an unpinned mention; built on first use. */
let unpinnedByInfo: WeakMap<PlaceInfo, readonly string[]> | undefined;

/** The subdivisions each answer names by themselves; built on first use. */
let namedSubdivisionsByInfo: WeakMap<PlaceInfo, readonly string[]> | undefined;

/** The subdivisions each answer's cities are written with, by city key; built on first use. */
let subdivisionsByInfo: WeakMap<PlaceInfo, ReadonlyMap<string, readonly string[]>> | undefined;

/** A place written country, state, town in one word: "US-CA-Dublin". */
const CODES_BEFORE_TOWN =
  /(?<![\p{L}\p{N}-])([A-Z]{2})-([A-Z]{2,3})-(?![Rr]emote\b|REMOTE\b)(\p{Lu}[\p{L}\p{M}'. ]*)/gu;

/** The text with each `CODES_BEFORE_TOWN` in the usual order, where the codes say which Dublin it is. */
function withTownsFirst(text: string): string {
  return text.replace(CODES_BEFORE_TOWN, (whole, country: string, state: string, town: string) =>
    subdivisionIdForCode(country, state) === undefined ? whole : `${town}, ${state}, ${country}`,
  );
}

function readText(raw: string): PlaceInfo {
  const text = withTownsFirst(raw);
  const countries = new Set<string>();
  const namedCountries = new Set<string>();
  const cities = new Map<string, readonly string[]>();
  const limit = new Set<string>();
  const unpinned = new Set<string>();
  const subdivisions = new Set<string>();
  let remote = false;
  let anywhere = false;
  for (const part of splitParts(text)) {
    const { readings, unrecognised, unrecognisedBesideQualifiers } = readPart(part);
    const named = new Set<string>();
    for (const reading of readings) {
      const { regionCountries, unpinnedCountries, countries: own } = reading;
      for (const country of [...regionCountries, ...unpinnedCountries, ...own]) named.add(country);
      for (const country of unpinnedCountries) unpinned.add(country);
      for (const country of reading.countries) namedCountries.add(country);
      for (const id of reading.subdivisions) subdivisions.add(id);
      for (const [at, city] of reading.cities.entries()) {
        const written = reading.citySubdivisions[at] ?? [];
        cities.set(city, eitherSubdivisions(cities.get(city), written));
      }
    }
    for (const country of named) countries.add(country);
    const folded = foldText(part);
    if (!isRemotePart(part, folded)) continue;
    remote = true;
    // Limited to the countries it names; else open to anywhere only when nothing else is left.
    // "Worldwide (US hours)" is open: the only countries it names are notes about hours.
    if (named.size > 0) for (const country of named) limit.add(country);
    else if (!unrecognised) anywhere = true;
    else if (!unrecognisedBesideQualifiers && hasWorldwideWord(folded)) anywhere = true;
  }
  const remoteCountries = !remote ? null : anywhere ? "anywhere" : [...limit];
  const info = frozenInfo(
    [...countries],
    [...namedCountries],
    [...cities.keys()],
    remote,
    remoteCountries,
  );
  if ([...cities.values()].some((written) => written.length > 0)) {
    subdivisionsByInfo ??= new WeakMap();
    subdivisionsByInfo.set(info, cities);
  }
  if (subdivisions.size > 0) {
    namedSubdivisionsByInfo ??= new WeakMap();
    namedSubdivisionsByInfo.set(info, Object.freeze([...subdivisions]));
  }
  const notNamed = [...unpinned].filter((country) => !namedCountries.has(country));
  if (notNamed.length > 0) {
    unpinnedByInfo ??= new WeakMap();
    unpinnedByInfo.set(info, Object.freeze(notNamed));
  }
  return info;
}

/**
 * The countries and cities a location names, and whether it is remote and where from. Never
 * throws; junk gives an empty answer. The answer is frozen and remembered: the same text gives
 * the same object, except text over 500 characters, which is read anew each time.
 */
export function placeInfo(text: string): PlaceInfo {
  if (typeof text !== "string") return NOTHING;
  const known = remembered.get(text);
  if (known !== undefined) return known;
  const info = readText(text);
  if (text.length <= MAX_REMEMBERED_LENGTH) {
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(text, info);
  }
  return info;
}

/**
 * The countries `info` read from a place it doesn't pin ("Paris, TX", where the code overrules the
 * city; "Ontario, CA"), in `info.countries` but not `info.namedCountries`. `[]` for an answer
 * `placeInfo` didn't give. Matching counts them beside the named ones, as it did before they were
 * unpinned: a Canadian still matches "London, ON | Berlin".
 */
export function unpinnedCountries(info: PlaceInfo): readonly string[] {
  return unpinnedByInfo?.get(info) ?? [];
}

/**
 * The ids of the subdivisions ("US-TX") `info` names by name or code, whatever stands beside them:
 * `["US-TX"]` for "Texas", "Remote - TX" and "Cedar Park, TX". A name that is also a city's gives none
 * ("New York"), and `citySubdivisions` may still know it as the state of another city.
 */
export function namedSubdivisions(info: PlaceInfo): readonly string[] {
  return namedSubdivisionsByInfo?.get(info) ?? [];
}

/**
 * The ids of the subdivisions ("US-OR") `info` writes a city of `info.cities` with: `["US-OR"]` for
 * "Portland, Oregon", both for "Portland, OR; Portland, ME". `[]` when they aren't known, for
 * every mention of the city or for one ("Portland, OR; Portland"): it may then be any of them.
 */
export function citySubdivisions(info: PlaceInfo, city: string): readonly string[] {
  return subdivisionsByInfo?.get(info)?.get(city) ?? [];
}

/**
 * The subdivisions a city may be in when it is written with these and with those: `[]`, for not
 * known, wins over any. `known` is undefined before the first.
 */
export function eitherSubdivisions(
  known: readonly string[] | undefined,
  written: readonly string[],
): readonly string[] {
  if (known === undefined || written.length === 0) return written;
  return known.length === 0 ? known : [...new Set([...known, ...written])];
}

/** Forget remembered answers (tests only; the index stays built). */
export function clearPlaceCache(): void {
  remembered.clear();
}

/** The text without spaces, commas and semicolons at its end, in linear time. */
function withoutTrailingSeparators(text: string): string {
  let end = text.length;
  while (end > 0 && TRAILING_SEPARATOR.test(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/**
 * A part that says outright that it is open to anywhere: a worldwide word ("Remote
 * (Worldwide)") or an exclusion ("Remote (outside the EU)"), not just a remote word.
 */
function saysOpenToAnywhere(part: string): boolean {
  return hasWorldwideWord(foldText(part)) || exclusionRanges(tokenize(part)) !== null;
}

/**
 * `location` plus ", <English country name>" unless it already names that country (by country,
 * code, city or subdivision; a region doesn't count) or a place with its own code that belongs to
 * it ("Hong Kong" on a Chinese board, which ", China" would not change). A remote location that says it is open to
 * anywhere comes back unchanged: the board's country would narrow it to that one country
 * ("Remote (Worldwide)" on a US board is still open to everyone). A bare remote word ("Remote")
 * still takes the board's country.
 */
export function locationWithCountry(location: string | null | undefined, code: string): string {
  const text = location ?? "";
  const upper = code.toUpperCase();
  if (!isCountryCode(upper)) return text;
  const name = countryName(upper);
  const trimmed = withoutTrailingSeparators(text).trimStart();
  if (trimmed === "") return name;
  const parts = splitParts(trimmed);
  const named = parts.some((part) =>
    readPart(part).readings.some((reading) =>
      [...reading.countries, ...reading.unpinnedCountries].some(
        (country) =>
          country === upper ||
          (Object.hasOwn(WRITTEN_WITH_COUNTRY, country) && WRITTEN_WITH_COUNTRY[country] === upper),
      ),
    ),
  );
  if (named) return text;
  const open = parts.some(saysOpenToAnywhere) && placeInfo(trimmed).remoteCountries === "anywhere";
  return open ? text : `${trimmed}, ${name}`;
}
