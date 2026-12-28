/**
 * What a job title says: the job itself, and the language or country it asks for.
 *
 * Pure and synchronous: the scan matchers and the web forms share it.
 */
import { citiesNamed } from "./geo/cities.js";
import { countryFromName } from "./geo/countries.js";
import { foldText } from "./geo/fold.js";
import { languageCode, languageOptions } from "./geo/languages.js";
import { regionMembers } from "./geo/regions.js";
import { subdivisionIdForCode, subdivisionsNamed } from "./geo/subdivisions.js";

// ─── One spelling ────────────────────────────────────────────────────────────

/** Ways to write one thing, on folded text, each with the spelling it is compared in. */
const SPELLINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bfront[\s-]end\b/g, "frontend"],
  [/\bback[\s-]end\b/g, "backend"],
  [/\bfull[\s-]stack\b/g, "fullstack"],
  [/\bdev[\s-]?sec[\s-]?ops\b/g, "devsecops"],
  [/\bdev[\s-]ops\b/g, "devops"],
  [/\bml[\s-]ops\b/g, "mlops"],
  [/\bmachine[\s-]learning\b/g, "ml"],
  [/\bartificial intelligence\b/g, "ai"],
  [/\bcyber[\s-]security\b/g, "cybersecurity"],
  [/\be-commerce\b/g, "ecommerce"],
  [/\buser experience\b/g, "ux"],
  [/\buser interface\b/g, "ui"],
  [/\bqual(?:ity)? assurance\b/g, "qa"],
  [/\bsite[\s-]reliability engineer(?:ing)?\b/g, "sre"],
  // A building full of servers, not a job with data.
  [/\bdata[\s-](cent(?:er|re))s?\b/g, "datacenter"],
  // "Sr.Staff Engineer" has no space to keep.
  [/\bsr\.(?=\p{L})/gu, "senior "],
  [/\bjr\.(?=\p{L})/gu, "junior "],
  [/\bsr\b\.?/g, "senior"],
  [/\bjr\b\.?/g, "junior"],
];

/** Folded text with each thing in `SPELLINGS` written one way, for titles and the words sought in them. */
export function oneSpelling(folded: string): string {
  return SPELLINGS.reduce((text, [pattern, spelling]) => text.replace(pattern, spelling), folded);
}

/**
 * A posting's title as the words sought in it are written. "SoC" in mixed case is a chip (a system
 * on a chip); the security operations centre is "SOC".
 */
export function titleText(title: string): string {
  return oneSpelling(foldText(title.replace(/\bSoCs?\b/g, "system-on-chip")));
}

// ─── Field and noun ──────────────────────────────────────────────────────────

/** Common trailing "role noun" words used to split a title into domain + noun. */
const ROLE_NOUN_WORDS = new Set([
  "engineer",
  "engineering",
  "developer",
  "architect",
  "scientist",
  "analyst",
  "manager",
  "designer",
  "specialist",
  "consultant",
  "administrator",
  "technician",
  "strategist",
  "lead",
  "director",
]);

/**
 * Seniority markers that can prefix a title. These describe the *level*, not
 * the discipline, so they must not leak into the domain phrase: left in,
 * "Staff Machine Learning Engineer" yields the domain "staff machine learning",
 * whose word-boundary regex then fails to match a plain "Machine Learning
 * Engineer" posting — the funnel silently matches almost nothing.
 *
 * Only stripped from the words *before* the trailing role noun, so a title
 * where the marker is itself the noun (e.g. "Tech Lead") keeps working.
 */
const SENIORITY_WORDS = new Set([
  "junior",
  "jr",
  "entry",
  "entry-level",
  "associate",
  "mid",
  "mid-level",
  "senior",
  "sr",
  "staff",
  "principal",
  "distinguished",
  "fellow",
  "lead",
]);

/**
 * Split a free-form job title into a domain phrase + a role noun, e.g.
 * "Machine Learning Engineer" → { domain: "machine learning", noun: "engineer" }.
 * Seniority prefixes are dropped from the domain, so "Senior Backend Engineer"
 * and "Backend Engineer" both yield the domain "backend".
 * Returns `{}` when the title doesn't end in a recognized role noun (e.g.
 * "Founder", "CTO") — such titles still count via `include_titles`, which is
 * also how noun-first and compound titles in other languages ("Ingeniero de
 * Software", "Softwareentwickler") match, as one whole phrase. Letters in any
 * script are kept and accents stay in the stored prefs; matching folds them.
 */
export function splitTitle(title: string): { domain?: string; noun?: string } {
  const words = title
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s-]/gu, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) return {};
  const last = words[words.length - 1] as string;
  if (!ROLE_NOUN_WORDS.has(last)) return {};
  const domain = words
    .slice(0, -1)
    .filter((w) => !SENIORITY_WORDS.has(w))
    .join(" ")
    .trim();
  return { domain: domain || undefined, noun: last };
}

/** A title as held, without its level or team: "Senior Software Engineer II, Payments" → "Software Engineer". */
export function withoutLevel(title: string): string {
  const [job = ""] = title.split(/[,;:|()[\]]|\s[-–—]+\s/u);
  const words = job.trim().split(/\s+/);
  while (words.length > 1 && /^(?:[IV]+|\d+)$/.test(words.at(-1) ?? "")) words.pop();
  return words
    .filter((word, at) => {
      const plain = word.toLowerCase().replace(/\.$/, "");
      return at === words.length - 1 || !SENIORITY_WORDS.has(plain);
    })
    .join(" ");
}

/** Nouns employers use for the same job. */
const SAME_NOUN: readonly (readonly string[])[] = [
  ["engineer", "developer", "programmer"],
  ["scientist", "researcher"],
];

/** The words that name the same kind of job as `noun`, itself included. */
export function sameNouns(noun: string): readonly string[] {
  return SAME_NOUN.find((group) => group.includes(noun)) ?? [noun];
}

/** True when the title only names the work, as "Software Engineering, Backend" does. */
export function namesWorkAlone(folded: string): boolean {
  const words = folded.split(/[^\p{L}\p{N}-]+/u);
  return (
    words.includes("engineering") &&
    !words.some((word) => word !== "engineering" && ROLE_NOUN_WORDS.has(word)) &&
    !words.some((word) => /^(?:head|vp|president|chief|recruiter|partner|executive)$/.test(word))
  );
}

/** Nouns that say how much someone runs, not what they do: the word before them says that. */
const RUNS_THINGS = new Set(["manager", "director", "lead"]);
/** Work that is a job of its own beside the field: a "Product Marketing Manager" is in marketing. */
const OTHER_WORK =
  /\b(?:sales|marketing|support|recruit(?:ing|ment)|materials|mechanical|electrical|propulsion|structural|thermal|optical|manufacturing|industrialization|hall)\b/;
const OTHER_WORK_TO_RUN =
  /\b(?:sales|marketing|support|recruit(?:ing|ment)|talent|operations|ops|programs?|projects?|product|accounts?|engineering|design|verification|research|enablement|development|policy|finance|legal|compliance|procurement|partnerships?|partners?|communications|brand|success|(?:engineer|developer|architect|scientist|analyst|designer|specialist|consultant|representative|executive)s?)\b/;

/**
 * True when a title holds a wanted field and noun, but other work stands between them: "Product
 * Marketing Manager", "Manager, Product Design" and "Marketing Manager, Product" aren't jobs for a
 * product manager. Words before the field only narrow it: "Manager, Revenue Operations" is an
 * operations manager's. `text` is a title as `titleText` gives it.
 */
export function namesOtherWork(text: string, field: RegExp, noun: RegExp): boolean {
  const parts = text.split(/[,;:|()[\]]|\s[-–—]+|[-–—]+\s/u);
  const afterField = (part: string): string | null => {
    const found = field.exec(part);
    return found && part.slice(found.index + found[0].length);
  };
  const apart = parts.map(afterField).find((rest) => rest !== null) ?? "";
  const readings = parts.flatMap((part) => {
    const found = noun.exec(part);
    if (found === null) return [];
    const other = RUNS_THINGS.has(found[0].trim()) ? OTHER_WORK_TO_RUN : OTHER_WORK;
    const before = part.slice(0, found.index);
    const between = afterField(before);
    return [between !== null ? other.test(between) : other.test(before) || other.test(apart)];
  });
  return readings.length > 0 && readings.every(Boolean);
}

// ─── What the title asks for ─────────────────────────────────────────────────

/** The parts of a title: "AE (German) - DACH" is "AE", "German", "DACH". */
function segments(title: string): string[] {
  return title
    .split(/\s+[-–—]+\s+|\s[-–—]|[-–—]\s|[()[\],|;:]/u)
    .map((part) => part.trim())
    .filter(Boolean);
}

const SPEAKS =
  /\b(?:speak(?:ing|ers?)|fluen(?:t|cy)|bilingual|trilingual|native(?: level)?|mother tongue|language)\b/i;
const AND_OR = /\s*(?:[/&+]|\band\b|\bor\b|(?<=\p{L})-(?=\p{L})|\s)\s*/iu;

let languageWords: ReadonlySet<string> | undefined;

/** Folded one-word language names long enough not to be something else ("Go", "Ga"). */
function isLanguageWord(word: string): boolean {
  languageWords ??= new Set(
    languageOptions()
      .map(({ name }) => foldText(name))
      .filter((name) => /^\p{L}{4,}$/u.test(name) && name !== "latin")
      .concat("mandarin", "cantonese", "flemish", "farsi", "tagalog", "castilian"),
  );
  return languageWords.has(foldText(word));
}

/**
 * ISO codes of the languages a title asks for besides English: "Account Executive (German
 * speaking)", "BDR - French", "Bilingual Spanish". English is left out: nearly every posting is
 * written in it. A language named inside other words ("Spanish Market Insights") doesn't count.
 */
export function titleLanguages(title: string): string[] {
  const codes = new Set<string>();
  for (const part of segments(title)) {
    const words = part.split(AND_OR).filter(Boolean);
    const named = words.filter(isLanguageWord);
    if (named.length === 0) continue;
    if (!SPEAKS.test(part) && named.length < words.length) continue;
    for (const word of named) {
      const code = languageCode(word);
      if (code !== null && code !== "en") codes.add(code);
    }
  }
  return [...codes];
}

/** Words around a place in a title that say nothing about where: "US Remote", "based in Germany". */
const AROUND_PLACE =
  /\b(?:remote|only|based(?: in)?|hybrid|region|territory|wide|m\/[wf]\/[dx]|[wf]\/m\/[dx]|all genders)\b/giu;
/** The side of a place: "North Eastern USA", "South China". Part of the name in "South Africa". */
const SIDE_OF_PLACE = /^(?:(?:north|south|east|west|central)(?:ern|east|west)?[\s-]+)+/i;
/** Codes read as places in a title; any other two capitals may be a state or a team. */
const TITLE_CODES: Readonly<Record<string, readonly string[]>> = {
  US: ["US"],
  USA: ["US"],
  UK: ["GB"],
  UKI: ["GB", "IE"],
  UAE: ["AE"],
  ANZ: ["AU", "NZ"],
  SoCal: ["US"],
  NorCal: ["US"],
  PacNW: ["US"],
  // State, local and education: what US sales teams call their public sector.
  SLED: ["US"],
};
/** Names a country shares with a US state. */
const ALSO_A_STATE: Readonly<Record<string, string>> = { GE: "US" };

/** ISO codes of the countries a name stands for, itself or through a region, state or city. */
function countriesOfName(name: string): readonly string[] {
  const codes = TITLE_CODES[name.replace(/\./g, "")];
  if (codes !== undefined) return codes;
  if (name.length < 4) return [];
  const country = countryFromName(name);
  if (country !== null) return [country, ALSO_A_STATE[country] ?? country];
  const members = regionMembers(name);
  if (members !== null) return members;
  const states = subdivisionsNamed(name).map((id) => id.slice(0, id.indexOf("-")));
  // A name that is also a word, or shared by towns elsewhere, is too little to go on in a title.
  const cities = citiesNamed(name).filter((city) => !city.guess && !city.capitalOnly);
  return [...states, ...cities.map((city) => city.country)];
}

/**
 * ISO codes of the countries a title says the job is for, or null when it names none: "Account
 * Executive - USA (Chicago)" is the US, "Engineer (EMEA)" every country in it, "AE - Austin/Dallas"
 * and "SLED (IL/MO)" the US. A part of the title counts only when it is nothing but places.
 */
export function titleCountries(title: string): string[] | null {
  const found = new Set<string>();
  for (const part of segments(title)) {
    if (/\btime\b/i.test(part)) continue; // "PT time zone" is a clock, not Portugal.
    const place = part.replace(AROUND_PLACE, " ").replace(/\s+/g, " ").trim();
    const names = place.split(/\s*(?:[/&+]|\band\b|\bor\b)\s*/iu);
    if (names.length > 1 && names.every((name) => isUsStateCode(name))) found.add("US");
    for (const name of [place, ...names]) {
      const whole = countriesOfName(name);
      const countries = whole.length > 0 ? whole : countriesOfName(name.replace(SIDE_OF_PLACE, ""));
      for (const country of countries) found.add(country);
    }
  }
  return found.size > 0 ? [...found] : null;
}

function isUsStateCode(name: string): boolean {
  return /^[A-Z]{2}$/.test(name) && subdivisionIdForCode("US", name) !== undefined;
}
