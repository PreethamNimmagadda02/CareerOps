/**
 * The question "Where do you want to work?", which also asks for the right to work there: the rows
 * the form shows for the places picked, what each click changes, and the two lists a save sends.
 *
 * The checks count a country as asked about by the same places (`askedCountries`). Pure, with no
 * Node or DOM API: client components import this file.
 */
import { countryName } from "../../src/lib/geo/countries";
import { nameKey } from "../../src/lib/geo/fold";
import { REGIONS } from "../../src/lib/geo/regions";
import { ownCountry, pickedPlaces } from "../../src/lib/picked-places";
import type { LocationPrefs, MatchingPrefs, Profile } from "../../src/lib/profile-store";
import {
  askedCountries,
  cleanCountryCodes,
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
}

/** A picked place, as stored and as people write it. */
export interface PlaceChip {
  key: string;
  label: string;
}

export type AnswerRow =
  | {
      kind: "country";
      code: string;
      label: string;
      /** The picked places in it; none when only a saved answer brought it. */
      places: PlaceChip[];
      /** For a row without a place: the picked region it is in ("Europe"). */
      within: string | null;
      answer: Answer | null;
    }
  | {
      kind: "region";
      /** As picked: "europe". */
      name: string;
      places: PlaceChip[];
      /** Its countries, without those that have a row of their own. */
      members: string[];
      ticked: string[];
      shortcut: { label: string; codes: string[] } | null;
    }
  /** Places with nothing to answer: no table puts them in a country, or other rows ask for it all. */
  | { kind: "places"; places: PlaceChip[] }
  /** The EU/EEA and Switzerland, all answered yes. */
  | { kind: "eea"; label: string; codes: string[] };

const NO_ANSWERS: Answers = { yes: [], no: [] };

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
  return { yes, no: without(no, yes) };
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
 * The rows, in order: each country a picked place is in, each picked region, the places that ask
 * nothing, then every other country with a saved answer, A–Z. Each place is in one of them. A no has
 * a row even inside a picked region, whose own row only shows what is ticked: with no row it would
 * be lost at the next save.
 */
export function answerRows(answers: Answers, places: readonly string[]): AnswerRow[] {
  const picked = pickedPlaces(places);
  const asked = picked.countries.map(({ code }) => code);
  const own = withCodes(asked, answers.no);

  const chip = (place: string): PlaceChip => ({ key: place, label: placeLabel(place) });
  const regionOf = (code: string): string | null => {
    const region = picked.regions.find(({ members }) => members.includes(code));
    return region ? placeLabel(region.name) : null;
  };
  const countryRow = (code: string, chips: PlaceChip[] = []): AnswerRow => ({
    kind: "country",
    code,
    label: countryName(code),
    places: chips,
    within: chips.length > 0 ? null : regionOf(code),
    answer: answers.yes.includes(code) ? "yes" : answers.no.includes(code) ? "no" : null,
  });
  const read = places.map((place) => ({ place, ...pickedPlaces([place]) }));
  const countries = asked.map((code) => {
    const here = read.filter(({ countries }) => countries.some((country) => country.code === code));
    return countryRow(
      code,
      here.map(({ place, countries }) => {
        const itself = countries.some((c) => c.code === code && c.places.length === 0);
        // With a city in it picked too, the search looks in the city: "Anywhere" would be wrong.
        const name = here.length > 1 ? countryName(code) : "Anywhere";
        if (itself) return { key: place, label: name };
        // The row is the country's: "Toronto, Canada" is "Toronto" in it.
        const end = `, ${countryName(code)}`;
        const repeated = place.toLowerCase().endsWith(end.toLowerCase());
        return { key: place, label: placeLabel(repeated ? place.slice(0, -end.length) : place) };
      }),
    );
  });

  const regions = picked.regions.flatMap(({ name, members: all }): AnswerRow[] => {
    const members = without(all, own);
    if (members.length === 0) return [];
    const ticked = members.filter((code) => answers.yes.includes(code));
    const chips = read
      .filter(({ regions: [region] }) => region?.members.join() === all.join())
      .map(({ place }) => chip(place));
    const shortcut = regionShortcut(all, members);
    return [{ kind: "region", name, places: chips, members, ticked, shortcut }];
  });

  const shown = [...countries, ...regions].flatMap((row) =>
    "places" in row ? row.places.map(({ key }) => key) : [],
  );
  const loose = without(places, shown).map(chip);

  const inRegion = picked.regions.flatMap(({ members }) => members);
  const rest = without(answers.yes, [...own, ...inRegion]);
  const wholeEea = eeaCodes().every((code) => answers.yes.includes(code));
  const grouped = wholeEea ? rest.filter((code) => eeaCodes().includes(code)) : [];
  const single = [...without(answers.no, asked), ...without(rest, grouped)].sort((a, b) =>
    countryName(a).localeCompare(countryName(b), "en"),
  );
  return [
    ...countries,
    ...regions,
    ...(loose.length > 0 ? [{ kind: "places" as const, places: loose }] : []),
    ...single.map((code) => countryRow(code)),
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
  return { yes, no: without(answers.no, codes) };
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

export function removeAnswers(answers: Answers, codes: readonly string[]): Answers {
  return { yes: without(answers.yes, codes), no: without(answers.no, codes) };
}

/**
 * The places without `gone`, and the answers without those of the countries only `gone` was in. A
 * yes stays while a picked region still shows it, and so does every answer in `unplaced`: taking a
 * place back mustn't take one that was there before it.
 */
export function removePlaces(
  answers: Answers,
  places: readonly string[],
  gone: readonly string[],
  unplaced: readonly string[] = [],
): { places: string[]; answers: Answers } {
  const codes = (picked: ReturnType<typeof pickedPlaces>) => picked.countries.map((c) => c.code);
  const members = (picked: ReturnType<typeof pickedPlaces>) =>
    picked.regions.flatMap((region) => region.members);
  const left = without(places, gone);
  const [went, stays] = [pickedPlaces(gone), pickedPlaces(left)];
  const freed = without([...codes(went), ...members(went)], [...codes(stays), ...unplaced]);
  return {
    places: left,
    answers: {
      yes: without(answers.yes, without(freed, members(stays))),
      no: without(answers.no, freed),
    },
  };
}

/** The countries with an answer and no picked place, not even a region they are in. */
export function unplacedAnswers(answers: Answers, places: readonly string[]): string[] {
  const { countries, regions } = pickedPlaces(places);
  const placed = [...countries.map(({ code }) => code), ...regions.flatMap((r) => r.members)];
  return without([...answers.yes, ...answers.no], placed);
}

/** What a row says while the form isn't edited; null for one that asks nothing. */
export function rowAnswer(row: AnswerRow): string | null {
  if (row.kind === "places") return null;
  if (row.kind === "eea") return "No visa sponsor needed";
  if (row.kind === "country") {
    if (row.answer === null) return "Not answered";
    return row.answer === "yes" ? "No visa sponsor needed" : "Needs a visa sponsor";
  }
  const { shortcut, ticked, name } = row;
  if (ticked.length === 0) return "Not answered";
  const whole = shortcut?.codes.every((code) => ticked.includes(code)) ? shortcut : null;
  const all =
    whole?.label === EEA_SHORTCUT_LABEL
      ? `all ${EEA_SHORTCUT_LABEL.replace(/^All /, "")}`
      : `all of ${placeLabel(name)}`;
  const names = without(ticked, whole?.codes ?? []).map(countryName);
  return `No visa sponsor needed in ${andList([...(whole ? [all] : []), ...names.sort()])}`;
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
    if (row.kind === "places") return [];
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
