/**
 * What a stored profile says about where the user is and what they are paid: their country,
 * currency, time zone and target salary.
 *
 * Every reader takes the profile as stored, so each field may be missing or damaged (old profiles
 * predate some fields; DynamoDB hands back whatever was written). Nothing here throws, and
 * "unknown" is `null`, which callers read as "do what we did before".
 *
 * Pure: no I/O. `Compensation` comes in with `import type`, so a client bundle that imports this
 * file never pulls in the DynamoDB store.
 */
import { COUNTRY_CODES } from "./geo/countries.js";
import { CURRENCY_CODE_WORDS, currencyForCountry, isCurrencyCode } from "./geo/locale-data.js";
import { PAY_PERIODS, type PayPeriod, type Salary } from "./money.js";
import { validTimeZone } from "./dates.js";
import type { Compensation } from "./profile-store.js";
import { homeCountries } from "./work-rights.js";

/** The parts of a stored profile these read; every field may be missing or damaged. */
export interface ProfileLocaleFields {
  location?: Partial<Record<"country" | "timezone", unknown>> | null;
  compensation?: Partial<Record<keyof Compensation, unknown>> | null;
}

let countryCodes: ReadonlySet<string> | undefined;

/**
 * ISO code of the one country `location.country` names; null for none, several or a placeholder.
 * A field that is exactly a two-letter ISO code counts in any case ("ca", "In"), except "NA",
 * which is "not applicable" here, as in homeCountries.
 */
export function profileCountry(profile: ProfileLocaleFields | null | undefined): string | null {
  const country = profile?.location?.country;
  if (typeof country !== "string") return null;
  const code = country.trim().toUpperCase();
  countryCodes ??= new Set(COUNTRY_CODES);
  if (code !== "NA" && countryCodes.has(code)) return code;
  const named = homeCountries(country);
  return named.length === 1 ? (named[0] ?? null) : null;
}

/**
 * The structured currency code, else the old free-text currency when it is a code, else the
 * country's. A free-text code that is also an English word ("All", "Top") counts only when it is
 * written in capitals.
 */
export function profileCurrency(profile: ProfileLocaleFields | null | undefined): string | null {
  const compensation = profile?.compensation;
  const structured = compensation?.currency_code;
  if (isCurrencyCode(structured)) return structured;
  const text = compensation?.currency;
  if (typeof text === "string") {
    const written = text.trim();
    const code = written.toUpperCase();
    if (isCurrencyCode(code) && (written === code || !CURRENCY_CODE_WORDS.includes(code))) {
      return code;
    }
  }
  return currencyForCountry(profileCountry(profile));
}

/** The profile's time zone, trimmed, when Intl knows it. */
export function profileTimeZone(profile: ProfileLocaleFields | null | undefined): string | null {
  const zone = profile?.location?.timezone;
  return typeof zone === "string" ? validTimeZone(zone.trim()) : null;
}

/** A stored amount: a finite number that isn't negative. */
function amount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function isPayPeriod(value: unknown): value is PayPeriod {
  return PAY_PERIODS.includes(value as PayPeriod);
}

/** The structured target salary, or null when no amount is stored. */
export function profileSalary(profile: ProfileLocaleFields | null | undefined): Salary | null {
  const compensation = profile?.compensation;
  if (!compensation) return null;
  const min = amount(compensation.min_amount);
  const max = amount(compensation.max_amount);
  if (min === undefined && max === undefined) return null;

  const salary: Salary = {};
  if (min !== undefined) salary.min = min;
  if (max !== undefined) salary.max = max;
  if (isCurrencyCode(compensation.currency_code)) salary.currency = compensation.currency_code;
  if (isPayPeriod(compensation.period)) salary.period = compensation.period;
  return salary;
}
