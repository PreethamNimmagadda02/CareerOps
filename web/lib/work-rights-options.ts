/**
 * The lists behind the "where can you work" and "languages" fields in onboarding and on the
 * profile page: country and language names to pick from, adding what the user types, the EU/EEA
 * shortcut, and what to pre-fill.
 *
 * Pure and synchronous, with no Node or DOM API: client components import this file.
 */
import { COUNTRY_CODES, countryFromName, countryName } from "../../src/lib/geo/countries";
import { nameKey } from "../../src/lib/geo/fold";
import { languageCode } from "../../src/lib/geo/languages";
import { regionMembers } from "../../src/lib/geo/regions";
import type { Profile } from "../../src/lib/profile-store";
import { cleanCountryCodes, impliedWorkCountries } from "../../src/lib/work-rights";

export const EEA_SHORTCUT_LABEL = "All EU/EEA countries";

const COUNTRY_ERROR = "We don't know that country. Pick one from the list.";
const LANGUAGE_ERROR = "We don't know that language. Try its English name.";

/** A language the user works in, as `candidate.languages` stores it. */
export interface WorkLanguage {
  name: string;
  level?: string;
}

let countries: Array<{ code: string; name: string }> | undefined;
let eea: readonly string[] | undefined;

/** The 30 EEA members (the 27 EU members, Iceland, Liechtenstein and Norway), A–Z. */
function eeaCodes(): readonly string[] {
  eea ??= regionMembers("European Economic Area") ?? [];
  return eea;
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
 * the end. A country already listed or a blank input leaves `codes` as it is; a name no country
 * has leaves it too, with an error to show.
 */
export function addCountry(
  codes: string[],
  input: string,
): { codes: string[]; error: string | null } {
  if (input.trim() === "") return { codes, error: null };
  const code = countryFromName(input);
  if (code === null) return { codes, error: COUNTRY_ERROR };
  return { codes: codes.includes(code) ? codes : [...codes, code], error: null };
}

/** `codes` with every EEA member not yet listed added at the end. */
export function addAllEea(codes: string[]): string[] {
  return [...new Set([...codes, ...eeaCodes()])];
}

/** One chip for the whole EEA when all 30 members are present, then one per other country, A–Z. */
export function workCountryChips(
  codes: string[],
): Array<{ key: string; label: string; codes: string[] }> {
  const listed = cleanCountryCodes(codes);
  const members = eeaCodes();
  const wholeEea = members.length > 0 && members.every((code) => listed.includes(code));
  const singles = listed
    .filter((code) => !(wholeEea && members.includes(code)))
    .map((code) => ({ key: code, label: countryName(code), codes: [code] }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
  return wholeEea
    ? [{ key: "EEA", label: EEA_SHORTCUT_LABEL, codes: [...members] }, ...singles]
    : singles;
}

/** `codes` without the chip's countries. */
export function removeChip(codes: string[], chip: { codes: string[] }): string[] {
  return codes.filter((code) => !chip.codes.includes(code));
}

/** Saved list; else inferred countries when the inference is known; else home countries (Ruling 13). */
export function prefillWorkCountries(profile: Profile | null): string[] {
  return impliedWorkCountries(profile);
}

/** The key two entries for the same language share: its code, or for a name with none, the folded name. */
function languageKey(name: string): string {
  return languageCode(name) ?? `name:${nameKey(name)}`;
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
 * `{ name, level }`. An empty saved list counts as none, as it does for the fit check, which then
 * assumes English.
 */
export function prefillLanguages(
  profile: Profile | null,
  cvLanguages: Array<{ language: string; proficiency?: string }>,
): WorkLanguage[] {
  const saved: unknown = profile?.candidate?.languages;
  const fromProfile = Array.isArray(saved) ? distinctLanguages(saved.filter(isRecord)) : [];
  if (fromProfile.length > 0) return fromProfile;
  return distinctLanguages(
    cvLanguages.map((entry) => ({ name: entry.language, level: entry.proficiency })),
  );
}

/**
 * `languages` with the language `input` names added, kept as typed. One already listed under any
 * name, or a blank input, leaves `languages` as it is; a name no language has leaves it too, with
 * an error to show.
 */
export function addLanguage(
  languages: WorkLanguage[],
  input: string,
): { languages: WorkLanguage[]; error: string | null } {
  const name = input.trim();
  if (name === "") return { languages, error: null };
  const code = languageCode(name);
  if (code === null) return { languages, error: LANGUAGE_ERROR };
  const listed = languages.some((language) => languageCode(language.name) === code);
  return { languages: listed ? languages : [...languages, { name }], error: null };
}
