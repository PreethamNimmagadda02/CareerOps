/**
 * The short lists of the profile page's dropdowns, made in the browser from the app's own tables
 * and the names the browser knows (`Intl`): countries, languages, visa statuses, currencies and
 * years. Each is made on its first use.
 */
import { COUNTRY_CODES, COUNTRY_NAME_ALIASES, countryName } from "../../../src/lib/geo/countries";
import { DEMONYMS } from "../../../src/lib/geo/demonyms";
import { languageOptions } from "../../../src/lib/geo/languages";
import { COUNTRY_CURRENCY } from "../../../src/lib/geo/locale-data";
import { WORK_PERMITS, type WorkPermit } from "../../../src/lib/geo/work-permits";
import { countryOptions, EEA_SHORTCUT_LABEL } from "../work-rights-options";
import type { Option } from "./match";

/** The text `addCountry` reads as the shortcut. */
export const EEA_SHORTCUT = "EU/EEA";

/** `make`'s list, made once. */
function once(make: () => readonly Option[]): () => readonly Option[] {
  let made: readonly Option[] | undefined;
  return () => (made ??= make());
}

// ── Countries and languages ──────────────────────────────────────────────────

/** Other names of each country, and its code: "USA", "Holland". */
const otherNames = (code: string): string[] => [
  code,
  ...Object.entries(COUNTRY_NAME_ALIASES).flatMap(([name, its]) => (its === code ? [name] : [])),
];

export const countryList = once(() =>
  countryOptions().map(({ code, name }) => ({ value: name, also: otherNames(code).join("|") })),
);

/** The countries to add to a list, and the shortcut for the EU and EEA ones. */
export const workCountryList = once(() => [
  ...countryList(),
  {
    value: EEA_SHORTCUT,
    label: EEA_SHORTCUT_LABEL,
    also: "EU|EEA|European Union|European Economic Area|Schengen",
  },
]);

export const languageList = once(() => languageOptions().map(({ name }) => ({ value: name })));

// ── Visa status ──────────────────────────────────────────────────────────────

/** Countries whose people have no name the fit check knows, or share one with another country. */
const NO_CITIZEN = new Set(["GW", "KI", "VI", "VU"]);
const NO_RESIDENT = new Set(["CC", "CI", "GW", "TL", "UM", "VI", "AQ", "BV", "HM", "TF"]);

/** A permit as people say it: "H-1B visa", "Green card", "Stamp 4". */
function permitName(name: string, { kind, needsVisaWord }: WorkPermit): string {
  const says = /\b(visa|permit|pass|card|status|training|document|transfer)$/i.test(name);
  const text =
    needsVisaWord || (kind === "visa" && !says) || /^\d+$/.test(name) ? `${name} visa` : name;
  return text.replace(/^./, (first) => first.toUpperCase()).replace(/visa visa$/i, "visa");
}

const citizen = (code: string): Option[] => {
  const [people] = DEMONYMS[code] ?? [];
  if (!people || NO_CITIZEN.has(code)) return [];
  return [{ value: `${people} citizen`, detail: countryName(code), also: `${code}|passport` }];
};
const resident = (code: string): Option[] =>
  NO_RESIDENT.has(code)
    ? []
    : [{ value: `Permanent resident of ${countryName(code)}`, also: `PR|${code}` }];
const permitsOf = (countries: readonly (string | null)[]): Option[] =>
  WORK_PERMITS.filter(({ country }) => countries.includes(country)).flatMap((permit) => {
    const { names, country, region, kind } = permit;
    // "ILR" finds "Indefinite Leave to Remain", and isn't listed beside it.
    const short = names.filter((name) => /^[A-Z]{3,4}$/.test(name) && names.length > 1);
    const place = country ? countryName(country) : region;
    const tie = kind === "visa" ? "tied to a sponsor" : "any employer";
    return names
      .filter((name) => !short.includes(name))
      .map((name) => ({
        value: permitName(name, permit),
        detail: place ? `${place} · ${tie}` : tie,
        also: [...short, name.replaceAll("-", ""), "work permit"].join("|"),
      }));
  });
const NEEDS_SPONSOR: Option = {
  value: "Need visa sponsorship",
  detail: "No right to work there yet",
  also: "sponsor|work visa|none",
};

/**
 * What to pick for "Visa status", each worded the way the fit check reads it: first the ones for
 * the country the user lives in (`home`, its code), then everyone's.
 */
export function visaList(home: string | null): readonly Option[] {
  const codes = [...COUNTRY_CODES].sort((a, b) =>
    countryName(a).localeCompare(countryName(b), "en"),
  );
  const own = home ? [...citizen(home), ...resident(home), ...permitsOf([home])] : [];
  const all = [
    ...own,
    NEEDS_SPONSOR,
    ...codes.flatMap(citizen),
    ...permitsOf([...codes, null]),
    ...codes.flatMap(resident),
  ];
  const seen = new Set<string>();
  return all.filter(({ value }) => !seen.has(value) && seen.add(value));
}

// ── Money and years ──────────────────────────────────────────────────────────

/** The currencies most pay is in, in the order to list them. */
const MAIN_CURRENCIES = "USD EUR GBP INR CAD AUD SGD AED CHF JPY CNY HKD NZD SEK".split(" ");

export const currencyList = once(() => {
  const names = new Intl.DisplayNames(["en"], { type: "currency" });
  const users = new Map<string, string[]>(MAIN_CURRENCIES.map((code) => [code, []]));
  const rest = Object.entries(COUNTRY_CURRENCY).sort(([, a], [, b]) =>
    (a ?? "").localeCompare(b ?? ""),
  );
  for (const [country, code] of rest) {
    if (code) users.set(code, [...(users.get(code) ?? []), countryName(country)]);
  }
  return [...users].map(([code, countries]) => ({
    value: code,
    detail: names.of(code) ?? code,
    also: countries.join("|"),
  }));
});

/** The currencies, the user's own (`own`, its code) first. */
export function currenciesFor(own: string | null): readonly Option[] {
  const all = currencyList();
  return own ? [...all].sort((a, b) => Number(b.value === own) - Number(a.value === own)) : all;
}

/** The years a certificate can carry, this one first. */
export const yearList = once(() => {
  const now = new Date().getFullYear();
  return Array.from({ length: 50 }, (_, i) => ({ value: String(now - i) }));
});
