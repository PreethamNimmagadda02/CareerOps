/**
 * Money and paper conventions per country. Pure data plus lookups; client components import this file.
 * Only literal data exists at import; the lookup sets are built on first use.
 */
import { COUNTRY_CODES } from "./countries.js";

export type PaperSize = "Letter" | "A4";

/**
 * ISO 4217 code for every code in COUNTRY_CODES, keyed by ISO alpha-2, A–Z. null only for AQ.
 * A territory without a currency of its own uses its sovereign country's. A country with a
 * currency of its own maps to it, even where US dollars also circulate (KH: KHR, LB: LBP,
 * LR: LRD, ZW: ZWG). The one exception is PA: USD, not the balboa, since the balboa exists only
 * as coins and prices and salaries are quoted in dollars.
 */
export const COUNTRY_CURRENCY: Readonly<Record<string, string | null>> = Object.freeze({
  AD: "EUR",
  AE: "AED",
  AF: "AFN",
  AG: "XCD",
  AI: "XCD",
  AL: "ALL",
  AM: "AMD",
  AO: "AOA",
  AQ: null,
  AR: "ARS",
  AS: "USD",
  AT: "EUR",
  AU: "AUD",
  AW: "AWG",
  AX: "EUR",
  AZ: "AZN",
  BA: "BAM",
  BB: "BBD",
  BD: "BDT",
  BE: "EUR",
  BF: "XOF",
  BG: "EUR",
  BH: "BHD",
  BI: "BIF",
  BJ: "XOF",
  BL: "EUR",
  BM: "BMD",
  BN: "BND",
  BO: "BOB",
  BQ: "USD",
  BR: "BRL",
  BS: "BSD",
  BT: "BTN",
  BV: "NOK",
  BW: "BWP",
  BY: "BYN",
  BZ: "BZD",
  CA: "CAD",
  CC: "AUD",
  CD: "CDF",
  CF: "XAF",
  CG: "XAF",
  CH: "CHF",
  CI: "XOF",
  CK: "NZD",
  CL: "CLP",
  CM: "XAF",
  CN: "CNY",
  CO: "COP",
  CR: "CRC",
  CU: "CUP",
  CV: "CVE",
  CW: "XCG",
  CX: "AUD",
  CY: "EUR",
  CZ: "CZK",
  DE: "EUR",
  DJ: "DJF",
  DK: "DKK",
  DM: "XCD",
  DO: "DOP",
  DZ: "DZD",
  EC: "USD",
  EE: "EUR",
  EG: "EGP",
  EH: "MAD",
  ER: "ERN",
  ES: "EUR",
  ET: "ETB",
  FI: "EUR",
  FJ: "FJD",
  FK: "FKP",
  FM: "USD",
  FO: "DKK",
  FR: "EUR",
  GA: "XAF",
  GB: "GBP",
  GD: "XCD",
  GE: "GEL",
  GF: "EUR",
  GG: "GBP",
  GH: "GHS",
  GI: "GIP",
  GL: "DKK",
  GM: "GMD",
  GN: "GNF",
  GP: "EUR",
  GQ: "XAF",
  GR: "EUR",
  GS: "GBP",
  GT: "GTQ",
  GU: "USD",
  GW: "XOF",
  GY: "GYD",
  HK: "HKD",
  HM: "AUD",
  HN: "HNL",
  HR: "EUR",
  HT: "HTG",
  HU: "HUF",
  ID: "IDR",
  IE: "EUR",
  IL: "ILS",
  IM: "GBP",
  IN: "INR",
  IO: "USD",
  IQ: "IQD",
  IR: "IRR",
  IS: "ISK",
  IT: "EUR",
  JE: "GBP",
  JM: "JMD",
  JO: "JOD",
  JP: "JPY",
  KE: "KES",
  KG: "KGS",
  KH: "KHR",
  KI: "AUD",
  KM: "KMF",
  KN: "XCD",
  KP: "KPW",
  KR: "KRW",
  KW: "KWD",
  KY: "KYD",
  KZ: "KZT",
  LA: "LAK",
  LB: "LBP",
  LC: "XCD",
  LI: "CHF",
  LK: "LKR",
  LR: "LRD",
  LS: "LSL",
  LT: "EUR",
  LU: "EUR",
  LV: "EUR",
  LY: "LYD",
  MA: "MAD",
  MC: "EUR",
  MD: "MDL",
  ME: "EUR",
  MF: "EUR",
  MG: "MGA",
  MH: "USD",
  MK: "MKD",
  ML: "XOF",
  MM: "MMK",
  MN: "MNT",
  MO: "MOP",
  MP: "USD",
  MQ: "EUR",
  MR: "MRU",
  MS: "XCD",
  MT: "EUR",
  MU: "MUR",
  MV: "MVR",
  MW: "MWK",
  MX: "MXN",
  MY: "MYR",
  MZ: "MZN",
  NA: "NAD",
  NC: "XPF",
  NE: "XOF",
  NF: "AUD",
  NG: "NGN",
  NI: "NIO",
  NL: "EUR",
  NO: "NOK",
  NP: "NPR",
  NR: "AUD",
  NU: "NZD",
  NZ: "NZD",
  OM: "OMR",
  PA: "USD",
  PE: "PEN",
  PF: "XPF",
  PG: "PGK",
  PH: "PHP",
  PK: "PKR",
  PL: "PLN",
  PM: "EUR",
  PN: "NZD",
  PR: "USD",
  PS: "ILS",
  PT: "EUR",
  PW: "USD",
  PY: "PYG",
  QA: "QAR",
  RE: "EUR",
  RO: "RON",
  RS: "RSD",
  RU: "RUB",
  RW: "RWF",
  SA: "SAR",
  SB: "SBD",
  SC: "SCR",
  SD: "SDG",
  SE: "SEK",
  SG: "SGD",
  SH: "SHP",
  SI: "EUR",
  SJ: "NOK",
  SK: "EUR",
  SL: "SLE",
  SM: "EUR",
  SN: "XOF",
  SO: "SOS",
  SR: "SRD",
  SS: "SSP",
  ST: "STN",
  SV: "USD",
  SX: "XCG",
  SY: "SYP",
  SZ: "SZL",
  TC: "USD",
  TD: "XAF",
  TF: "EUR",
  TG: "XOF",
  TH: "THB",
  TJ: "TJS",
  TK: "NZD",
  TL: "USD",
  TM: "TMT",
  TN: "TND",
  TO: "TOP",
  TR: "TRY",
  TT: "TTD",
  TV: "AUD",
  TW: "TWD",
  TZ: "TZS",
  UA: "UAH",
  UG: "UGX",
  UM: "USD",
  US: "USD",
  UY: "UYU",
  UZ: "UZS",
  VA: "EUR",
  VC: "XCD",
  VE: "VES",
  VG: "USD",
  VI: "USD",
  VN: "VND",
  VU: "VUV",
  WF: "XPF",
  WS: "WST",
  YE: "YER",
  YT: "EUR",
  ZA: "ZAR",
  ZM: "ZMW",
  ZW: "ZWG",
});

/** CLDR's Letter-paper countries. Everywhere else prints on A4. */
export const LETTER_COUNTRIES: readonly string[] = Object.freeze([
  "US",
  "CA",
  "MX",
  "PH",
  "CL",
  "CO",
  "CR",
  "GT",
  "NI",
  "PA",
  "PR",
  "SV",
  "VE",
  "BZ",
]);

/**
 * Currencies that may be missing from older ICU builds (Caribbean Guilder, Zimbabwe Gold). They
 * are real ISO 4217 codes, so a runtime that doesn't list them still has to accept them.
 */
export const RECENT_CURRENCIES: readonly string[] = Object.freeze(["XCG", "ZWG"]);

/**
 * Ways people write a currency that Intl's English symbols don't cover → the codes each can mean,
 * most likely first. Keys are stored folded (foldText), the way the text they're matched in is.
 */
export const CURRENCY_MARK_EXTRAS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  rs: Object.freeze(["INR", "PKR", "LKR", "NPR", "MUR"]),
  "rs.": Object.freeze(["INR", "PKR", "LKR", "NPR", "MUR"]),
  us$: Object.freeze(["USD"]),
  s$: Object.freeze(["SGD"]),
  c$: Object.freeze(["CAD"]),
  cdn$: Object.freeze(["CAD"]),
  au$: Object.freeze(["AUD"]),
  // Written as two words, these count only with their capital and as words of their own (money.ts).
  "cdn $": Object.freeze(["CAD"]),
  "au $": Object.freeze(["AUD"]),
  rmb: Object.freeze(["CNY"]),
  "fr.": Object.freeze(["CHF"]),
  sfr: Object.freeze(["CHF"]),
  // Written straight after the amount: "500万円", "2万元", "5000만원". Taiwan's dollar is also
  // counted in 元, and North Korea's won in 원.
  円: Object.freeze(["JPY"]),
  元: Object.freeze(["CNY", "TWD"]),
  원: Object.freeze(["KRW", "KPW"]),
});

/**
 * The currency a CURRENCY_MARK_EXTRAS mark means by itself, as Intl's "¥" means JPY and "₩" KRW.
 * A mark not listed here ("Rs", "kr") means none without a default currency.
 */
export const CURRENCY_MARK_EXTRA_PRIMARY: Readonly<Record<string, string>> = Object.freeze({
  元: "CNY",
  원: "KRW",
});

/**
 * ISO codes that are also capitalised English words ("ALL 50 states", "Senior PHP developer",
 * "TOP 10"). In salary text they count only next to an amount, and give way to any other mark or
 * code that is next to one.
 */
export const CURRENCY_CODE_WORDS: readonly string[] = Object.freeze([
  "ALL",
  "BAM",
  "BOB",
  "CUP",
  "GEL",
  "MAD",
  "MOP",
  "NIO",
  "PEN",
  "PHP",
  "SOS",
  "TOP",
  "TRY",
]);

/** Trimmed, upper-cased country code; "" for anything that isn't a string. */
function code(cc: string | null | undefined): string {
  return typeof cc === "string" ? cc.trim().toUpperCase() : "";
}

let letterCountries: ReadonlySet<string> | undefined;
let countryCodes: ReadonlySet<string> | undefined;
let currencyCodes: ReadonlySet<string> | undefined;

/** The currency a country uses (ISO 4217), or null for an unknown country, junk, or Antarctica. */
export function currencyForCountry(cc: string | null | undefined): string | null {
  const key = code(cc);
  return Object.hasOwn(COUNTRY_CURRENCY, key) ? (COUNTRY_CURRENCY[key] ?? null) : null;
}

/** Letter in the CLDR Letter countries; A4 everywhere else, including unknown and missing codes. */
export function paperForCountry(cc: string | null | undefined): PaperSize {
  letterCountries ??= new Set(LETTER_COUNTRIES);
  return letterCountries.has(code(cc)) ? "Letter" : "A4";
}

/** "en-<CC>" for a known country code, else "en". */
export function moneyLocale(cc: string | null | undefined): string {
  countryCodes ??= new Set(COUNTRY_CODES);
  const key = code(cc);
  return countryCodes.has(key) ? `en-${key}` : "en";
}

/** Three capitals that Intl (or RECENT_CURRENCIES) knows as a currency. */
export function isCurrencyCode(value: unknown): value is string {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) return false;
  currencyCodes ??= new Set([...Intl.supportedValuesOf("currency"), ...RECENT_CURRENCIES]);
  return currencyCodes.has(value);
}
