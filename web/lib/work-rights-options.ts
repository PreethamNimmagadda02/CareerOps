/**
 * The lists behind the "where can you work" and "languages" fields in onboarding and on the
 * profile page: country and language names to pick from, adding what the user types, the EU/EEA
 * shortcut, what to pre-fill, and which of the two lists a save sends.
 *
 * Pure and synchronous, with no Node or DOM API: client components import this file.
 */
import { languageItems } from "../../src/lib/eligibility";
import { COUNTRY_CODES, countryFromName, countryName } from "../../src/lib/geo/countries";
import { nameKey } from "../../src/lib/geo/fold";
import { languageCode } from "../../src/lib/geo/languages";
import { regionMembers } from "../../src/lib/geo/regions";
import type { Profile } from "../../src/lib/profile-store";
import { cleanCountryCodes, impliedWorkCountries } from "../../src/lib/work-rights";

/** What the profile page shows and edits from: the saved list, else what the visa status gives; never the home guess. */
export { knownWorkCountries } from "../../src/lib/work-rights";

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

/** "A", "A or B", "A, B or C". */
function orList(names: readonly string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

/**
 * `languages` with each language `input` names added, kept as typed. The input is split the way
 * the judge splits a list (`languageItems`: commas, semicolons, slashes, "and", "or", never inside
 * brackets), so "English, Spanish" is two languages and "English (C1 or higher)" one. A language
 * already listed under any name is skipped. A blank input changes nothing. A part no language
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
    const code = languageCode(name);
    if (code === null) unknown.push(name);
    else if (!next.some((language) => languageCode(language.name) === code)) {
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

/**
 * The lists a save sends, each only when the user changed it. An untouched field sends nothing,
 * so a pre-filled guess (the onboarding home country, the CV's languages, what the visa status
 * implies) is never saved as something the user didn't confirm, and a saved list stays as it is.
 */
export function workPrefsPatch(
  countries: FieldEdit<string[]>,
  languages: FieldEdit<WorkLanguage[]>,
): { work_countries?: string[]; languages?: WorkLanguage[] } {
  return {
    ...(countries.changed ? { work_countries: [...countries.value] } : {}),
    ...(languages.changed
      ? { languages: languages.value.map((language) => ({ ...language })) }
      : {}),
  };
}
