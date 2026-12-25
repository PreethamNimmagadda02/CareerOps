/**
 * The lists behind the "where can you work" and "languages" fields in onboarding and on the
 * profile page: country and language names to pick from, adding what the user types, the EU/EEA
 * shortcut and the free-movement partners to offer, what to pre-fill, and which of the two lists a
 * save sends.
 *
 * Pure and synchronous, with no Node or DOM API: client components import this file.
 */
import { COUNTRY_CODES, countryFromName, countryName } from "../../src/lib/geo/countries";
import { nameKey } from "../../src/lib/geo/fold";
import { FREE_MOVEMENT_AREAS, type FreeMovementArea } from "../../src/lib/geo/free-movement";
import { languageCode, languageItems, languageKey, orList } from "../../src/lib/geo/languages";
import { regionMembers } from "../../src/lib/geo/regions";
import type { Profile } from "../../src/lib/profile-store";
import { cleanCountryCodes, impliedWorkCountries } from "../../src/lib/work-rights";

/** What the profile page shows and edits from: the saved list, else what the visa status gives; never the home guess. */
export { knownWorkCountries } from "../../src/lib/work-rights";

export const EEA_SHORTCUT_LABEL = "All EU/EEA countries and Switzerland";

/** The free-movement area the shortcut adds: the EEA and Switzerland. */
const SHORTCUT_AREA = "EEA and Switzerland";
/** What an offer to add the rest of the shortcut's area says. */
const SHORTCUT_REST_LABEL = "Also add the other EU/EEA countries and Switzerland";
/** Names people type for the shortcut that the region table doesn't hold. */
const SHORTCUT_WORDS: readonly string[] = ["schengen", "schengen area", "eu eea"];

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
function eeaCodes(): readonly string[] {
  return FREE_MOVEMENT_AREAS.find((area) => area.name === SHORTCUT_AREA)?.members ?? [];
}

/**
 * True when `input` names the shortcut rather than a country: a region whose members all lie in
 * the shortcut's area ("EU", "EEA", "European Union"), or "Schengen" or "EU/EEA".
 */
function namesShortcut(input: string): boolean {
  if (SHORTCUT_WORDS.includes(nameKey(input))) return true;
  const members = regionMembers(input);
  const area = eeaCodes();
  return members !== null && members.length > 1 && members.every((code) => area.includes(code));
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
 * (`addAllEea`). A country already listed or a blank input leaves `codes` as it is; a name no
 * country has leaves it too, with an error to show.
 */
export function addCountry(
  codes: string[],
  input: string,
): { codes: string[]; error: string | null } {
  if (input.trim() === "") return { codes, error: null };
  const code = countryFromName(input);
  if (code === null) {
    return namesShortcut(input)
      ? { codes: addAllEea(codes), error: null }
      : { codes, error: COUNTRY_ERROR };
  }
  return { codes: codes.includes(code) ? codes : [...codes, code], error: null };
}

/** `codes` with each of `more` not yet listed added at the end. */
export function withCodes(codes: string[], more: readonly string[]): string[] {
  return [...new Set([...codes, ...more])];
}

/** `codes` with every country of the shortcut (the EEA and Switzerland) not yet listed added at the end. */
export function addAllEea(codes: string[]): string[] {
  return withCodes(codes, eeaCodes());
}

/** An offer to add the rest of a free-movement area the list already has a member of. */
export interface AreaOffer {
  /** The area's name. */
  key: string;
  /** The button's text: "Also add Ireland", "Also add the other EU/EEA countries and Switzerland". */
  label: string;
  /** The area's countries not listed yet. */
  codes: string[];
}

/** What an offer for `area` says: the one country left by name, else the shortcut's rest, else every name. */
function offerLabel(area: FreeMovementArea, missing: readonly string[]): string {
  if (missing.length > 1 && area.name === SHORTCUT_AREA) return SHORTCUT_REST_LABEL;
  const names = missing.map((code) => countryName(code));
  const last = names.pop();
  return `Also add ${names.length > 0 ? `${names.join(", ")} and ${last}` : last}`;
}

/**
 * For each free-movement area (`FREE_MOVEMENT_AREAS`) the list has some members of but not all,
 * an offer to add the rest, in the table's order. Citizens of one member can work in all of them;
 * a permit or residence holder can't, so the rest is offered, never added on its own.
 *
 * A member that another area listed whole brings along doesn't count: Ireland in a full EU/EEA
 * list offers no UK, and Ireland beside the UK offers no EU/EEA, since a German or a British
 * citizen may have added it so. Areas in `kept` (the offers the field has already shown) skip that
 * rule, so an Irish citizen who takes one of Ireland's two offers still sees the other.
 */
export function areaOffers(codes: string[], kept: readonly string[] = []): AreaOffer[] {
  const listed = cleanCountryCodes(codes);
  const whole = FREE_MOVEMENT_AREAS.filter((area) =>
    area.members.every((code) => listed.includes(code)),
  );
  return FREE_MOVEMENT_AREAS.flatMap((area) => {
    const missing = area.members.filter((code) => !listed.includes(code));
    const counted = area.members.filter(
      (code) =>
        listed.includes(code) &&
        (kept.includes(area.name) ||
          !whole.some((other) => other !== area && other.members.includes(code))),
    );
    return counted.length > 0 && missing.length > 0
      ? [{ key: area.name, label: offerLabel(area, missing), codes: [...missing] }]
      : [];
  });
}

/**
 * The areas a field keeps offering (`areaOffers`' `kept`): those it offers now, and those it
 * offered before that still have a member listed. An area whose members are all removed drops out.
 */
export function keptAreas(codes: string[], kept: readonly string[]): string[] {
  const listed = cleanCountryCodes(codes);
  const still = kept.filter((name) =>
    FREE_MOVEMENT_AREAS.some(
      (area) => area.name === name && area.members.some((code) => listed.includes(code)),
    ),
  );
  return [...new Set([...still, ...areaOffers(codes, kept).map((offer) => offer.key)])];
}

/** One chip for the shortcut when all 31 of its countries are present, then one per other country, A–Z. */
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

/**
 * The lists a save sends, each only when the user changed it. An untouched field sends nothing,
 * so a pre-filled guess (the onboarding home country, what the visa status implies) is never saved
 * as something the user didn't confirm, and a saved list stays as it is. The résumé upload saves
 * its own languages before this, its list plus the language it is written in
 * (`normalizeExtraction` in resume-extract.ts), so those reach the field as the saved list.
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
