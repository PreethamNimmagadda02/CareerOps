/**
 * The lists behind the country and language boxes in onboarding and on the profile page: country
 * names to pick from, adding what the user types, the EU/EEA shortcut, and the languages to
 * pre-fill.
 *
 * Pure and synchronous, with no Node or DOM API: client components import this file.
 */
import { COUNTRY_CODES, countryFromName, countryName } from "../../src/lib/geo/countries";
import { nameKey } from "../../src/lib/geo/fold";
import { FREE_MOVEMENT_AREAS } from "../../src/lib/geo/free-movement";
import { languageCode, languageItems, languageKey, orList } from "../../src/lib/geo/languages";
import type { Profile } from "../../src/lib/profile-store";

export const EEA_SHORTCUT_LABEL = "All EU/EEA countries and Switzerland";

/** The free-movement area the shortcut adds: the EEA and Switzerland. */
const SHORTCUT_AREA = "EEA and Switzerland";
/** What people type for the shortcut, by `nameKey` ("EU/EEA" is "eu eea"). */
const SHORTCUT_WORDS: readonly string[] = [
  "eu",
  "eea",
  "eu eea",
  "european union",
  "european economic area",
  "schengen",
  "schengen area",
  "schengen zone",
];

const COUNTRY_ERROR = "We don't know that country. Pick one from the list.";
const LANGUAGE_ERROR = "We don't know that language. Try its English name.";

/** A language the user works in, as `candidate.languages` stores it. */
export interface WorkLanguage {
  name: string;
  level?: string;
}

let countries: Array<{ code: string; name: string }> | undefined;

/**
 * The shortcut's 31 countries, A–Z: the "EEA and Switzerland" free-movement area (the 27 EU
 * members, Iceland, Liechtenstein, Norway and Switzerland), as a citizen of one reaches them.
 */
export function eeaCodes(): readonly string[] {
  return FREE_MOVEMENT_AREAS.find((area) => area.name === SHORTCUT_AREA)?.members ?? [];
}

/** True when `input` names the shortcut rather than a country: the EU, the EEA or Schengen. */
function namesShortcut(input: string): boolean {
  return SHORTCUT_WORDS.includes(nameKey(input.replace(/\./g, "")).replace(/^the /, ""));
}

/** Every country, with Intl's English name, A–Z by that name; a new array each call. */
export function countryOptions(): Array<{ code: string; name: string }> {
  countries ??= COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) =>
    a.name.localeCompare(b.name, "en"),
  );
  return countries.map((country) => ({ ...country }));
}

/**
 * `codes` with the country `input` names (in English, another language, or as a code) added at
 * the end; "EU", "EEA", "European Union" or "Schengen" adds the shortcut's countries
 * A country already listed or a blank input leaves `codes` as it is; a name no
 * country has leaves it too, with an error to show. A country the visa status gives is listed all
 * the same: the user named it, so it stays when that text changes.
 */
export function addCountry(
  codes: string[],
  input: string,
): { codes: string[]; error: string | null } {
  if (input.trim() === "") return { codes, error: null };
  const code = countryFromName(input);
  if (code === null) {
    return namesShortcut(input)
      ? { codes: withCodes(codes, eeaCodes()), error: null }
      : { codes, error: COUNTRY_ERROR };
  }
  return { codes: withCodes(codes, [code]), error: null };
}

/** `codes` with each of `more` not yet listed added at the end; `codes` itself when all are. */
export function withCodes(codes: string[], more: readonly string[]): string[] {
  const added = [...new Set(more)].filter((code) => !codes.includes(code));
  return added.length > 0 ? [...codes, ...added] : codes;
}

/** "A", "A and B", "A, B and C". */
export function andList(names: readonly string[]): string {
  const last = names[names.length - 1] ?? "";
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${last}` : last;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Entries with a name, trimmed, the first for each language kept; a level only when one is given. */
function distinctLanguages(
  entries: ReadonlyArray<{ name?: unknown; level?: unknown }>,
): WorkLanguage[] {
  const seen = new Set<string>();
  const out: WorkLanguage[] = [];
  for (const entry of entries) {
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    if (name === "") continue;
    const key = languageKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    const level = typeof entry.level === "string" ? entry.level.trim() : "";
    out.push(level === "" ? { name } : { name, level });
  }
  return out;
}

/**
 * The languages to offer: `candidate.languages` when it lists any; else the CV's languages as
 * `{ name, level }`, a CV entry that lists several ("English, Spanish") split the way the judge
 * splits a list (`languageItems`), each part with the entry's level. An empty saved list counts as
 * none, as it does for the fit check, which then assumes English.
 */
export function prefillLanguages(
  profile: Profile | null,
  cvLanguages: Array<{ language: string; proficiency?: string }>,
): WorkLanguage[] {
  const saved: unknown = profile?.candidate?.languages;
  const fromProfile = Array.isArray(saved) ? distinctLanguages(saved.filter(isRecord)) : [];
  if (fromProfile.length > 0) return fromProfile;
  return distinctLanguages(
    cvLanguages.flatMap((entry) =>
      typeof entry.language === "string"
        ? languageItems(entry.language).map((name) => ({ name, level: entry.proficiency }))
        : [],
    ),
  );
}

/**
 * `languages` with each language `input` names added, kept as typed. The input is split the way
 * the judge splits a list (`languageItems`: commas, semicolons, slashes, "&", "+", "and", "or",
 * never inside brackets), so "English, Spanish" is two languages and "English (C1 or higher)"
 * one. A language already listed under any name (`languageKey`) is skipped. A blank input changes nothing. A part no language
 * has is left out, with an error that names it; the known parts are still added. One name on its
 * own that no language has gets the plain error.
 */
export function addLanguage(
  languages: WorkLanguage[],
  input: string,
): { languages: WorkLanguage[]; error: string | null } {
  if (input.trim() === "") return { languages, error: null };
  const parts = languageItems(input);
  if (parts.length === 0) return { languages, error: LANGUAGE_ERROR };
  const unknown: string[] = [];
  let next = languages;
  for (const name of parts) {
    const key = languageKey(name);
    if (languageCode(name) === null) unknown.push(name);
    else if (!next.some((language) => languageKey(language.name) === key)) {
      next = [...next, { name }];
    }
  }
  let error: string | null = null;
  if (parts.length === 1 && unknown.length === 1) error = LANGUAGE_ERROR;
  else if (unknown.length === 1) error = `We don't know ${orList(unknown)}. Try its English name.`;
  else if (unknown.length > 1) error = `We don't know ${orList(unknown)}. Try their English names.`;
  return { languages: next, error };
}

/** A field's list, and whether the user changed it: added or removed a chip, or used the EU/EEA button. */
export interface FieldEdit<T> {
  value: T;
  changed: boolean;
}
