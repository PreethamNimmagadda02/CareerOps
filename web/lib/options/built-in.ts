/**
 * The short lists of the profile page's dropdowns, made in the browser from the app's own tables
 * and the names the browser knows (`Intl`): countries, languages, currencies and
 * years. Each is made on its first use.
 */
import { COUNTRY_NAME_ALIASES, countryName } from "../../../src/lib/geo/countries";
import { languageOptions } from "../../../src/lib/geo/languages";
import { COUNTRY_CURRENCY } from "../../../src/lib/geo/locale-data";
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
