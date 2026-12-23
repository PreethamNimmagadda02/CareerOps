/**
 * Languages: ISO 639-1 codes, English names, names in 40 languages, each language's own name,
 * and the other English names people use.
 * Pure and synchronous: web client components import this file. Only literal data exists at
 * import; the code list and the name index are built on first use.
 */
import { NAME_LOCALES } from "./countries.js";
import { nameKey } from "./fold.js";

/**
 * Other names people use, keyed by nameKey → ISO 639-1 code. Each is a name Intl doesn't give, or
 * gives to another code: "Mandarin" and "Cantonese" are read as Chinese (so are their names in
 * Chinese), "Tagalog" and "Filipino" as "tl" (Intl files Filipino under "fil", a three-letter code),
 * "Twi" as "ak" (the one code the options list keeps for Akan).
 */
export const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  mandarin: "zh",
  cantonese: "zh",
  putonghua: "zh",
  farsi: "fa",
  tagalog: "tl",
  filipino: "tl",
  pilipino: "tl",
  bengali: "bn",
  castilian: "es",
  castellano: "es",
  flemish: "nl",
  "bahasa indonesia": "id",
  "bahasa malaysia": "ms",
  "bahasa melayu": "ms",
  kiswahili: "sw",
  panjabi: "pa",
  pushto: "ps",
  oriya: "or",
  sinhalese: "si",
  valencian: "ca",
  moldovan: "ro",
  letzeburgesch: "lb",
  chichewa: "ny",
  "scots gaelic": "gd",
  uighur: "ug",
  kirghiz: "ky",
  ossetian: "os",
  luganda: "lg",
  valenciano: "ca",
  frisian: "fy",
  greenlandic: "kl",
  dari: "fa",
  普通话: "zh",
  国语: "zh",
  國語: "zh",
  华语: "zh",
  粤语: "zh",
  廣東話: "zh",
  ภาษาไทย: "th",
  twi: "ak",
};

/**
 * Folded words that say how well, not which language: "native", "fluent", "business", "c1".
 * One word each, and none of them is part of a language's name, so dropping one never loses a name.
 */
export const LANGUAGE_LEVEL_WORDS: readonly string[] = [
  "native",
  "mother",
  "tongue",
  "bilingual",
  "fluent",
  "fluency",
  "proficient",
  "proficiency",
  "professional",
  "business",
  "working",
  "conversational",
  "intermediate",
  "advanced",
  "basic",
  "beginner",
  "elementary",
  "limited",
  "full",
  "good",
  "fair",
  "excellent",
  "spoken",
  "written",
  "speaking",
  "reading",
  "writing",
  "level",
  "a1",
  "a2",
  "b1",
  "b2",
  "c1",
  "c2",
];

/**
 * A short name in Latin, Cyrillic or Greek letters can read as an English word, so those need 4
 * characters; names in other scripts need 2. The same rule Part 1 applies to country names.
 */
const LATIN_CYRILLIC_OR_GREEK = /[\p{scx=Latin}\p{scx=Cyrillic}\p{scx=Greek}]/u;
const TWO_LETTERS = /^[a-z]{2}$/;

interface Language {
  code: string;
  name: string;
}

let languageList: readonly Language[] | undefined;
let knownCodes: ReadonlySet<string> | undefined;
let englishNames: Intl.DisplayNames | undefined;
let nameIndex: ReadonlyMap<string, string> | undefined;
let levelWords: ReadonlySet<string> | undefined;
let options: readonly Language[] | undefined;

function languageNames(locale: string): Intl.DisplayNames {
  return new Intl.DisplayNames([locale], { type: "language", fallback: "none" });
}

/**
 * Every two-letter code Intl names in English, other than the code itself, that is its own
 * canonical form. That drops the deprecated codes (iw, in, ji, mo, tl, …), A–Z.
 */
function twoLetterLanguages(): readonly Language[] {
  if (languageList === undefined) {
    const english = languageNames("en");
    const found: Language[] = [];
    for (const first of "abcdefghijklmnopqrstuvwxyz") {
      for (const second of "abcdefghijklmnopqrstuvwxyz") {
        const code = first + second;
        const name = english.of(code);
        if (name === undefined || name === code) continue;
        if (Intl.getCanonicalLocales(code)[0] !== code) continue;
        found.push({ code, name });
      }
    }
    languageList = found;
  }
  return languageList;
}

/** The codes this file reads and names: the list above, and every code an alias gives ("tl"). */
function knownCodeSet(): ReadonlySet<string> {
  knownCodes ??= new Set([
    ...twoLetterLanguages().map((language) => language.code),
    ...Object.values(LANGUAGE_ALIASES),
  ]);
  return knownCodes;
}

/**
 * The keys a name is indexed under: the name as given, and without any "(…)" part
 * ("Serbian (Latin)" also gives "Serbian").
 */
function nameVariantKeys(name: string): string[] {
  const names = [name, name.replace(/\s*\([^)]*\)/g, "")];
  return [...new Set(names.map(nameKey))].filter((key) => key !== "");
}

/** A name only another language gives is kept unless it is too short to trust. */
function keepsOtherLanguageName(key: string): boolean {
  const minimumLength = LATIN_CYRILLIC_OR_GREEK.test(key) ? 4 : 2;
  return Array.from(key).length >= minimumLength;
}

function buildNameIndex(): Map<string, string> {
  const index = new Map<string, string>();
  const languages = twoLetterLanguages();
  // English first, and always. Two codes with one English name ("Akan": ak, tw) keep the first.
  for (const { code, name } of languages) {
    for (const key of nameVariantKeys(name)) {
      if (!index.has(key)) index.set(key, code);
    }
  }
  // Any other name is kept only when it names one language: in a NAME_LOCALES language, or in
  // the language's own (when Intl has that language's names, so the result doesn't depend on the
  // machine's default locale).
  const otherLanguageCodes = new Map<string, Set<string>>();
  const note = (name: string | undefined, code: string): void => {
    if (name === undefined) return;
    for (const key of nameVariantKeys(name)) {
      const codes = otherLanguageCodes.get(key) ?? new Set<string>();
      codes.add(code);
      otherLanguageCodes.set(key, codes);
    }
  };
  for (const locale of NAME_LOCALES) {
    if (locale === "en") continue;
    const names = languageNames(locale);
    for (const { code } of languages) note(names.of(code), code);
  }
  for (const { code } of languages) {
    if (Intl.DisplayNames.supportedLocalesOf([code]).length === 0) continue;
    note(languageNames(code).of(code), code);
  }
  for (const [key, codes] of otherLanguageCodes) {
    const [code] = [...codes];
    if (index.has(key) || codes.size > 1 || code === undefined) continue;
    if (keepsOtherLanguageName(key)) index.set(key, code);
  }
  for (const [alias, code] of Object.entries(LANGUAGE_ALIASES)) index.set(nameKey(alias), code);
  return index;
}

function languageNameIndex(): ReadonlyMap<string, string> {
  nameIndex ??= buildNameIndex();
  return nameIndex;
}

/** A "(…)" part, in plain or full-width brackets, with the space before it. */
const PARENTHETICAL = /\s*[(（][^)）]*[)）]/g;
/** A dash with a space on each side: "Spanish – Latin America". "Serbo-Croatian" has none. */
const SPACED_DASH = /\s[-–—]\s/;

function joined(words: readonly string[]): string {
  return words.join(" ");
}

/** The words of a text that name a language: nameKey's words, level words dropped. */
function languageWords(text: string): string[] {
  levelWords ??= new Set(LANGUAGE_LEVEL_WORDS);
  const levels = levelWords;
  return nameKey(text)
    .split(" ")
    .filter((word) => word !== "" && !levels.has(word));
}

/**
 * The ISO 639-1 code a language name or code means, in English or any NAME_LOCALES language, or the
 * language's own name; null when unknown.
 *
 * 1. A trimmed two-letter text that is a known code is that code, in any case.
 * 2. Otherwise the name is folded, its level words dropped, and the rest looked up whole.
 *    Then the same with any "(…)" part removed, and then with only the part before a spaced dash.
 *    So "Spanish (Latin America)" and "Spanish – Latin America" read as Spanish, not as Latin.
 * 3. Otherwise every run of the words is looked up, longest first, the run at the end before the
 *    run at the start: "brazilian portuguese" finds "portuguese", "serbo croatian" finds "croatian".
 *    The shortest reading goes first, so a trailing region in brackets is never taken for a language.
 * 4. Otherwise null.
 */
export function languageCode(name: string): string | null {
  const trimmed = name.trim().toLowerCase();
  if (TWO_LETTERS.test(trimmed) && knownCodeSet().has(trimmed)) return trimmed;

  const withoutBrackets = name.replace(PARENTHETICAL, "");
  const beforeDash = withoutBrackets.split(SPACED_DASH)[0] ?? "";
  const readings = [...new Set([name, withoutBrackets, beforeDash].map(languageWords).map(joined))]
    .filter((key) => key !== "")
    .map((key) => key.split(" "));
  if (readings.length === 0) return null;

  const index = languageNameIndex();
  for (const words of readings) {
    const whole = index.get(joined(words));
    if (whole !== undefined) return whole;
  }
  for (const words of readings.reverse()) {
    for (let length = words.length - 1; length >= 1; length -= 1) {
      for (let start = words.length - length; start >= 0; start -= 1) {
        const code = index.get(joined(words.slice(start, start + length)));
        if (code !== undefined) return code;
      }
    }
  }
  return null;
}

/** Intl's English name ("German"); the input unchanged when it isn't a known code. Case-insensitive. */
export function languageName(code: string): string {
  const lower = code.toLowerCase();
  if (!knownCodeSet().has(lower)) return code;
  englishNames ??= languageNames("en");
  return englishNames.of(lower) ?? code;
}

/** Every known language, A–Z by English name; a new array each call. */
export function languageOptions(): Array<{ code: string; name: string }> {
  if (options === undefined) {
    // Intl names two codes "Akan" (ak and tw): the list keeps the first of each name.
    const seen = new Set<string>();
    options = twoLetterLanguages()
      .filter((language) => !seen.has(language.name) && seen.add(language.name))
      .sort((a, b) => a.name.localeCompare(b.name, "en"));
  }
  return options.map((language) => ({ ...language }));
}
