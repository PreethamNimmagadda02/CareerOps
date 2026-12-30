/**
 * The question "Can you work there without a visa sponsor?": which rows the form shows for the
 * places picked, what each click changes, and the two lists a save sends.
 *
 * The rows and the checks must ask about the same countries, so both use `askedCountries`. Pure,
 * with no Node or DOM API: client components import this file.
 */
import { countryName } from "../../src/lib/geo/countries";
import { nameKey } from "../../src/lib/geo/fold";
import { REGIONS } from "../../src/lib/geo/regions";
import { ownCountry, pickedPlaces } from "../../src/lib/picked-places";
import type { LocationPrefs, MatchingPrefs, Profile } from "../../src/lib/profile-store";
import {
  askedCountries,
  cleanCountryCodes,
  homeCountries,
  MAX_HOMES,
  visaNeeds,
  visaText,
  workRights,
} from "../../src/lib/work-rights";
import {
  addCountry,
  andList,
  EEA_SHORTCUT_LABEL,
  eeaCodes,
  withCodes,
} from "./work-rights-options";

export type Answer = "yes" | "no";

/** What the form holds, as country codes. */
export interface Answers {
  yes: string[];
  no: string[];
  /** Added with "Another country": each keeps a row of its own, answered or not. */
  added: string[];
}

/** Where the user lives and the places picked, as the form has them now. */
export interface Where {
  country: string;
  places: readonly string[];
}

export type AnswerRow =
  | {
      kind: "country";
      code: string;
      label: string;
      /** The picked places that brought it: "you chose Berlin". */
      because: string | null;
      answer: Answer | null;
      /** False when the home country or a picked place asks about it. */
      removable: boolean;
    }
  | {
      kind: "region";
      /** As picked: "europe". */
      name: string;
      /** Its countries, without those that have a row of their own. */
      members: string[];
      ticked: string[];
      shortcut: { label: string; codes: string[] } | null;
    }
  /** The EU/EEA and Switzerland, all answered yes. */
  | { kind: "eea"; label: string; codes: string[] };

const NO_ANSWERS: Answers = { yes: [], no: [], added: [] };

const without = (codes: readonly string[], gone: readonly string[]): string[] =>
  codes.filter((code) => !gone.includes(code));

/**
 * The answers a profile opens with: the saved ones, or else what the older fields count as today,
 * so that saving them changes nothing. A visa needed in a whole region ("Need a visa to work in
 * Europe") gives no answers: it would fill the form with rows.
 */
export function openAnswers(
  profile: { location?: Partial<LocationPrefs>; matching?: Partial<MatchingPrefs> } | null,
): Answers {
  if (!profile) return NO_ANSWERS;
  // It reads these two parts, and takes any field of them as missing.
  const rights = workRights(profile as Profile);
  const yes = rights.countries;
  if (Array.isArray(profile.location?.sponsor_countries)) {
    return {
      yes,
      no: without(cleanCountryCodes(profile.location.sponsor_countries), yes),
      added: [],
    };
  }
  if (!rights.known) return NO_ANSWERS;
  const country = profile.location?.country ?? "";
  const needs = visaNeeds(visaText(profile), country);
  const asked = without(
    askedCountries(country, profile.matching?.preferred_locations),
    (rights.unsaid ?? []).map(ownCountry),
  );
  const no = withCodes(asked, needs.length > MAX_HOMES ? [] : needs);
  return { yes, no: without(no, yes), added: [] };
}

/** What one click ticks in a region: the EU/EEA and Switzerland, or every country of a region inside it. */
function regionShortcut(
  region: readonly string[],
  members: readonly string[],
): { label: string; codes: string[] } | null {
  const eea = eeaCodes();
  if (region.every((code) => eea.includes(code)))
    return { label: "All of them", codes: [...members] };
  return eea.every((code) => region.includes(code))
    ? { label: EEA_SHORTCUT_LABEL, codes: members.filter((code) => eea.includes(code)) }
    : null;
}

/**
 * The rows, in order: the home country, each country behind a picked place, each picked region,
 * then any other country with an answer or added by hand, A–Z. A no has a row even inside a picked
 * region, whose own row only shows what is ticked: with no row it would be lost at the next save.
 */
export function answerRows(answers: Answers, where: Where): AnswerRow[] {
  // "Europe" as the home is asked about as a picked region is.
  const homeIsRegion = homeCountries(where.country).length > MAX_HOMES;
  const picked = pickedPlaces(homeIsRegion ? [where.country, ...where.places] : where.places);
  const asked = askedCountries(where.country, where.places);
  const home = askedCountries(where.country, []);
  const answerOf = (code: string): Answer | null =>
    answers.yes.includes(code) ? "yes" : answers.no.includes(code) ? "no" : null;
  const countryRow = (code: string): AnswerRow => {
    const places = home.includes(code)
      ? []
      : (picked.countries.find((country) => country.code === code)?.places ?? []);
    return {
      kind: "country",
      code,
      label: countryName(code),
      because: places.length > 0 ? `you chose ${andList(places.map(placeLabel))}` : null,
      answer: answerOf(code),
      removable: !asked.includes(code),
    };
  };

  const others = without(withCodes(answers.added, answers.no), asked);
  const own = [...asked, ...others];
  const regions = picked.regions.flatMap(({ name, members: all }): AnswerRow[] => {
    const members = without(all, own);
    if (members.length === 0) return [];
    const ticked = members.filter((code) => answers.yes.includes(code));
    return [{ kind: "region", name, members, ticked, shortcut: regionShortcut(all, members) }];
  });

  const inRegion = picked.regions.flatMap(({ members }) => members);
  const rest = without(answers.yes, [...own, ...inRegion]);
  const wholeEea = eeaCodes().every((code) => answers.yes.includes(code));
  const grouped = wholeEea ? rest.filter((code) => eeaCodes().includes(code)) : [];
  const single = [...others, ...without(rest, grouped)].sort((a, b) =>
    countryName(a).localeCompare(countryName(b), "en"),
  );
  return [
    ...asked.map(countryRow),
    ...regions,
    ...single.map(countryRow),
    ...(grouped.length > 0
      ? [{ kind: "eea" as const, label: EEA_SHORTCUT_LABEL, codes: grouped }]
      : []),
  ];
}

export function setAnswer(answers: Answers, code: string, answer: Answer): Answers {
  const other = answer === "yes" ? "no" : "yes";
  return {
    ...answers,
    [answer]: withCodes(answers[answer], [code]),
    [other]: without(answers[other], [code]),
  };
}

/** Several countries ticked, which is a yes, or unticked, which is no answer. */
export function tickCountries(answers: Answers, codes: readonly string[], on: boolean): Answers {
  const yes = on ? withCodes(answers.yes, codes) : without(answers.yes, codes);
  return { ...answers, yes, no: without(answers.no, codes) };
}

/**
 * The country typed in "Another country", with a row to answer it; "EU" and the like answer yes
 * for them all. A name no country has changes nothing and gives the error to show.
 */
export function addCountryRow(
  answers: Answers,
  input: string,
): { answers: Answers; error: string | null } {
  const { codes, error } = addCountry([], input);
  if (codes.length === 0) return { answers, error };
  return codes.length > 1
    ? { answers: tickCountries(answers, codes, true), error }
    : { answers: { ...answers, added: withCodes(answers.added, codes) }, error };
}

/** The country typed in a region's box, ticked. `members` are the ones that box can tick. */
export function tickTyped(
  answers: Answers,
  members: readonly string[],
  input: string,
): { answers: Answers; error: string | null } {
  const { codes, error } = addCountry([], input);
  const inside = codes.filter((code) => members.includes(code));
  if (inside.length > 0) return { answers: tickCountries(answers, inside, true), error: null };
  const [other] = codes;
  return {
    answers,
    error: other === undefined ? error : `${countryName(other)} isn't in this list.`,
  };
}

export function removeCountries(answers: Answers, codes: readonly string[]): Answers {
  return {
    yes: without(answers.yes, codes),
    no: without(answers.no, codes),
    added: without(answers.added, codes),
  };
}

/** The ticked countries of a region, as one name when its shortcut is ticked. */
function tickedNames(row: Extract<AnswerRow, { kind: "region" }>): string[] {
  const { shortcut, ticked } = row;
  if (shortcut === null || !shortcut.codes.every((code) => ticked.includes(code))) {
    return ticked.map(countryName);
  }
  const all =
    shortcut.label === EEA_SHORTCUT_LABEL ? shortcut.label : `all of ${placeLabel(row.name)}`;
  return [all, ...without(ticked, shortcut.codes).map(countryName)];
}

/** "Yes: India, Ireland. No: Germany. Not answered: France." */
export function answersText(rows: readonly AnswerRow[]): string {
  const labels = (answer: Answer | null): string[] =>
    rows.flatMap((row) => {
      if (row.kind === "country") return row.answer === answer ? [row.label] : [];
      if (answer !== "yes") return [];
      return row.kind === "eea" ? [row.label] : tickedNames(row);
    });
  const groups = [
    ["Yes", labels("yes")],
    ["No", labels("no")],
    ["Not answered", labels(null)],
  ] as const;
  const said = groups.filter(([, names]) => names.length > 0);
  if (said.length === 0) return "Not set";
  return said.map(([group, names]) => `${group}: ${[...new Set(names)].join(", ")}.`).join(" ");
}

/**
 * The two lists to save; null when no row has an answer. A region's unticked countries are in
 * neither, since they count as a no only while the region is picked.
 */
export function answersToSave(
  rows: readonly AnswerRow[],
): { work_countries: string[]; sponsor_countries: string[] } | null {
  const yes = rows.flatMap((row) => {
    if (row.kind === "region") return row.ticked;
    if (row.kind === "eea") return row.codes;
    return row.answer === "yes" ? [row.code] : [];
  });
  const no = rows.flatMap((row) =>
    row.kind === "country" && row.answer === "no" ? [row.code] : [],
  );
  if (yes.length === 0 && no.length === 0) return null;
  return { work_countries: [...new Set(yes)], sponsor_countries: no };
}

/** Words inside a place name that stay small: "Rio de Janeiro", "Frankfurt am Main". */
const SMALL_WORDS: ReadonlySet<string> = new Set(
  "a am an and da das de del der di do dos du e el en la le of on sur the upon y".split(" "),
);

/**
 * A stored place as people write it, since places are saved in small letters: "berlin" is
 * "Berlin", "austin, tx" is "Austin, TX", "dach" is "DACH". Any capital, and it stays as it is.
 */
export function placeLabel(place: string): string {
  if (/\p{Lu}/u.test(place)) return place;
  const region = REGIONS.flatMap(({ names, capitalsOnly }) => [...names, ...capitalsOnly]).find(
    (name) => nameKey(name) === nameKey(place),
  );
  if (region !== undefined) return region;
  return place
    .replace(/[\p{L}\p{M}'’]+/gu, (word, at: number) =>
      at > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .replace(/, *\p{L}{2}$/u, (code) => code.toUpperCase());
}
