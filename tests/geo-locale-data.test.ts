import { describe, expect, it } from "vitest";

import { COUNTRY_CODES } from "../src/lib/geo/countries.js";
import { foldText } from "../src/lib/geo/fold.js";
import {
  COUNTRY_CURRENCY,
  CURRENCY_CODE_WORDS,
  CURRENCY_MARK_EXTRA_PRIMARY,
  CURRENCY_MARK_EXTRAS,
  LETTER_COUNTRIES,
  RECENT_CURRENCIES,
  currencyForCountry,
  isCurrencyCode,
  moneyLocale,
  paperForCountry,
} from "../src/lib/geo/locale-data.js";
import { parseSalary } from "../src/lib/money.js";

describe("geo/locale-data", () => {
  it("has a currency for every country code, and only Antarctica has none", () => {
    expect(Object.keys(COUNTRY_CURRENCY).sort()).toEqual([...COUNTRY_CODES].sort());
    const known = new Set([...Intl.supportedValuesOf("currency"), ...RECENT_CURRENCIES]);
    for (const [code, currency] of Object.entries(COUNTRY_CURRENCY)) {
      if (code === "AQ") continue;
      expect(typeof currency, code).toBe("string");
      expect(known.has(currency as string), `${code} → ${currency}`).toBe(true);
    }
    expect(COUNTRY_CURRENCY.AQ).toBeNull();
  });

  it.each([
    ["IN", "INR"],
    ["US", "USD"],
    ["GB", "GBP"],
    ["DE", "EUR"],
    ["FR", "EUR"],
    ["BG", "EUR"],
    ["HR", "EUR"],
    ["ME", "EUR"],
    ["JP", "JPY"],
    ["CN", "CNY"],
    ["KR", "KRW"],
    ["BR", "BRL"],
    ["MX", "MXN"],
    ["CA", "CAD"],
    ["AU", "AUD"],
    ["NZ", "NZD"],
    ["SG", "SGD"],
    ["AE", "AED"],
    ["SA", "SAR"],
    ["NG", "NGN"],
    ["KE", "KES"],
    ["ZA", "ZAR"],
    ["EG", "EGP"],
    ["CH", "CHF"],
    ["LI", "CHF"],
    ["SE", "SEK"],
    ["NO", "NOK"],
    ["DK", "DKK"],
    ["GL", "DKK"],
    ["PL", "PLN"],
    ["CZ", "CZK"],
    ["HU", "HUF"],
    ["RO", "RON"],
    ["TR", "TRY"],
    ["IL", "ILS"],
    ["PS", "ILS"],
    ["PK", "PKR"],
    ["BD", "BDT"],
    ["LK", "LKR"],
    ["NP", "NPR"],
    ["BT", "BTN"],
    ["ID", "IDR"],
    ["MY", "MYR"],
    ["PH", "PHP"],
    ["TH", "THB"],
    ["VN", "VND"],
    ["AR", "ARS"],
    ["CL", "CLP"],
    ["CO", "COP"],
    ["PE", "PEN"],
    ["EC", "USD"],
    ["SV", "USD"],
    ["PA", "USD"],
    ["PR", "USD"],
    ["ZW", "ZWG"],
    ["CW", "XCG"],
    ["SX", "XCG"],
    ["SN", "XOF"],
    ["CM", "XAF"],
    ["PF", "XPF"],
    ["GG", "GBP"],
    ["IM", "GBP"],
    ["HK", "HKD"],
    ["TW", "TWD"],
    ["VE", "VES"],
    ["SL", "SLE"],
  ])("pins the currencies that are easy to get wrong: %s → %s", (cc, currency) => {
    expect(COUNTRY_CURRENCY[cc]).toBe(currency);
    expect(currencyForCountry(cc)).toBe(currency);
  });

  it("reads codes in any case and ignores junk", () => {
    expect(currencyForCountry("in")).toBe("INR");
    expect(currencyForCountry(" de ")).toBe("EUR");
    for (const junk of ["ZZ", "", "India", null, undefined, "__proto__"]) {
      expect(currencyForCountry(junk), String(junk)).toBeNull();
    }
  });

  it("prints on Letter in the CLDR Letter countries and on A4 elsewhere", () => {
    expect(LETTER_COUNTRIES).toEqual([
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
    for (const cc of LETTER_COUNTRIES) expect(paperForCountry(cc), cc).toBe("Letter");
    expect(paperForCountry("us")).toBe("Letter");
    expect(paperForCountry("mx")).toBe("Letter");
    for (const cc of ["IN", "GB", "DE", "JP", "BR", "AU", "ZA", "NG"]) {
      expect(paperForCountry(cc), cc).toBe("A4");
    }
    for (const junk of ["", "ZZ", null, undefined]) {
      expect(paperForCountry(junk), String(junk)).toBe("A4");
    }
  });

  it("writes money in the country's English locale", () => {
    expect(moneyLocale("IN")).toBe("en-IN");
    expect(moneyLocale("de")).toBe("en-DE");
    for (const junk of ["ZZ", "", null, undefined]) {
      expect(moneyLocale(junk), String(junk)).toBe("en");
    }
    for (const cc of COUNTRY_CODES) {
      expect(() => new Intl.NumberFormat(moneyLocale(cc)), cc).not.toThrow();
    }
  });

  it("knows a currency code when it sees one", () => {
    for (const code of ["INR", "EUR", "USD", "XCG", "ZWG"]) {
      expect(isCurrencyCode(code), code).toBe(true);
    }
    for (const notCode of ["inr", "IN", "EURO", "", "ZZZ", "ABC", null, 42]) {
      expect(isCurrencyCode(notCode), String(notCode)).toBe(false);
    }
  });

  it("stores the extra currency marks folded, with real codes", () => {
    for (const [key, codes] of Object.entries(CURRENCY_MARK_EXTRAS)) {
      expect(key).toBe(foldText(key));
      expect(codes.length, key).toBeGreaterThan(0);
      for (const code of codes) expect(isCurrencyCode(code), `${key} → ${code}`).toBe(true);
    }
    expect(CURRENCY_MARK_EXTRAS.rs).toContain("INR");
    expect(CURRENCY_MARK_EXTRAS.rs).toContain("PKR");
  });

  it.each([
    ["CDN$120k", "CAD"],
    ["Cdn$ 120,000 - 140,000", "CAD"],
    ["CDN $120k", "CAD"],
    ["AU $120k", "AUD"],
    ["Salary: AU $120,000 – $140,000", "AUD"],
    ["(AU $120k)", "AUD"],
    ["Bureau $120k", "USD"],
    ["BUREAU $120k", "USD"],
    ["jusqu'au $120k", "USD"],
    ["AU$120k", "AUD"],
    ["AU $120,000 - AU $140,000", "AUD"],
    ["JUSQU'AU $120K", "USD"],
    ["SALAIRE JUSQU’AU $120K", "USD"],
    ["Au $120k", "USD"],
    ["Cdn $120k", "CAD"],
    ["Salary: Cdn $120,000 - $140,000", "CAD"],
    ["our cdn $120k", "USD"],
    ["$120k", "USD"],
    ["500 000 f cfa", "XOF"],
  ])("reads the currency of %s as %s", (text, currency) => {
    expect(parseSalary(text, "USD")?.currency).toBe(currency);
  });

  it.each(["SALAIRE: $100,000 AU $120,000", "DE $100K AU $120K", "de $100k au $120k"])(
    "reads the French range word between two amounts: %s",
    (text) => {
      expect(parseSalary(text, "USD")).toMatchObject({ currency: "USD", min: 100000, max: 120000 });
    },
  );

  it("gives an extra mark a currency of its own only where it is one of the mark's", () => {
    for (const [mark, code] of Object.entries(CURRENCY_MARK_EXTRA_PRIMARY)) {
      expect(CURRENCY_MARK_EXTRAS[mark], mark).toContain(code);
    }
    expect(Object.hasOwn(CURRENCY_MARK_EXTRA_PRIMARY, "rs")).toBe(false);
  });

  it("lists the currency codes that are also English words, all real codes", () => {
    for (const code of CURRENCY_CODE_WORDS) expect(isCurrencyCode(code), code).toBe(true);
    expect(CURRENCY_CODE_WORDS).toContain("PHP");
    expect(CURRENCY_CODE_WORDS).toContain("ALL");
  });
});
