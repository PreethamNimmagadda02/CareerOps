import { describe, expect, it } from "vitest";

import {
  profileCountry,
  profileCurrency,
  profileSalary,
  profileTimeZone,
  type ProfileLocaleFields,
} from "../src/lib/user-locale.js";

/** A profile whose `location.country` is `country`. */
const inCountry = (country: unknown): ProfileLocaleFields => ({ location: { country } });

describe("profileCountry", () => {
  it("reads one country from the user's country field", () => {
    expect(profileCountry(inCountry("India"))).toBe("IN");
    expect(profileCountry(inCountry("Deutschland"))).toBe("DE");
    expect(profileCountry(inCountry("United States"))).toBe("US");
    expect(profileCountry(inCountry("us"))).toBe("US");
    expect(profileCountry(inCountry("CA"))).toBe("CA");
    expect(profileCountry(inCountry("Bengaluru, India"))).toBe("IN");

    expect(profileCountry(inCountry("US/Canada"))).toBeNull();
    expect(profileCountry(inCountry("London, UK; New York, NY"))).toBeNull();
    expect(profileCountry(inCountry("Remote"))).toBeNull();
    expect(profileCountry(inCountry("N/A"))).toBeNull();

    expect(profileCountry({})).toBeNull();
    expect(profileCountry({ location: null })).toBeNull();
    expect(profileCountry({ location: { country: 42 } })).toBeNull();
    expect(profileCountry(null)).toBeNull();
    expect(profileCountry(undefined)).toBeNull();
  });

  it("reads a two-letter ISO code in any case, but never NA", () => {
    for (const [field, code] of [
      ["ca", "CA"],
      ["Ca", "CA"],
      ["in", "IN"],
      ["IN", "IN"],
      ["de", "DE"],
      [" gb ", "GB"],
    ]) {
      expect(profileCountry(inCountry(field)), field).toBe(code);
    }
    for (const field of ["NA", "na", "Na", "ZZ", "xx"]) {
      expect(profileCountry(inCountry(field)), field).toBeNull();
    }
    expect(profileCurrency({ location: { country: "in" } })).toBe("INR");
  });
});

describe("profileCurrency", () => {
  it("picks the user's currency", () => {
    // The structured code wins over the country.
    expect(
      profileCurrency({ compensation: { currency_code: "EUR" }, location: { country: "India" } }),
    ).toBe("EUR");
    // The old free-text field counts when it is a code.
    expect(profileCurrency({ compensation: { currency: " inr " } })).toBe("INR");
    // ...and not when it is a word: the country's currency stands in.
    expect(
      profileCurrency({ compensation: { currency: "Rupees" }, location: { country: "India" } }),
    ).toBe("INR");
    expect(profileCurrency({ location: { country: "Japan" } })).toBe("JPY");
    // A damaged structured code falls through to the country.
    expect(
      profileCurrency({ compensation: { currency_code: "XX" }, location: { country: "Brazil" } }),
    ).toBe("BRL");
    expect(profileCurrency({})).toBeNull();
    expect(profileCurrency(null)).toBeNull();
    expect(profileCurrency(undefined)).toBeNull();
  });

  it("reads a free-text code that is also an English word only in capitals", () => {
    // "All" is a word, not the Albanian lek: the country's currency stands in.
    expect(
      profileCurrency({ compensation: { currency: "All" }, location: { country: "Germany" } }),
    ).toBe("EUR");
    expect(profileCurrency({ compensation: { currency: "top" } })).toBeNull();
    expect(profileCurrency({ compensation: { currency: "PHP" } })).toBe("PHP");
    expect(profileCurrency({ compensation: { currency: " TRY " } })).toBe("TRY");
  });
});

describe("profileTimeZone", () => {
  it("reads a time zone Intl knows", () => {
    expect(profileTimeZone({ location: { timezone: "Asia/Kolkata" } })).toBe("Asia/Kolkata");
    expect(profileTimeZone({ location: { timezone: " Europe/Berlin " } })).toBe("Europe/Berlin");
    expect(profileTimeZone({ location: { timezone: "Mars/Base" } })).toBeNull();
    expect(profileTimeZone({ location: { timezone: "" } })).toBeNull();
    expect(profileTimeZone({ location: { timezone: 5 } })).toBeNull();
    expect(profileTimeZone({})).toBeNull();
    expect(profileTimeZone({ location: null })).toBeNull();
    expect(profileTimeZone(null)).toBeNull();
    expect(profileTimeZone(undefined)).toBeNull();
  });
});

describe("profileSalary", () => {
  it("reads the structured salary", () => {
    expect(
      profileSalary({
        compensation: {
          min_amount: 3000000,
          max_amount: 4000000,
          currency_code: "INR",
          period: "year",
        },
      }),
    ).toEqual({ min: 3000000, max: 4000000, currency: "INR", period: "year" });
    expect(profileSalary({ compensation: { max_amount: 200000 } })).toEqual({ max: 200000 });

    expect(profileSalary({ compensation: { min_amount: "3000000" } })).toBeNull();
    expect(profileSalary({ compensation: { min_amount: Number.NaN } })).toBeNull();
    expect(profileSalary({ compensation: { min_amount: -5 } })).toBeNull();
    expect(profileSalary({ compensation: { target_range: "₹45–55 LPA" } })).toBeNull();

    // A damaged currency or period is dropped; the amount stays.
    expect(
      profileSalary({ compensation: { min_amount: 1, currency_code: "rupees", period: "weekly" } }),
    ).toEqual({ min: 1 });

    expect(profileSalary({})).toBeNull();
    expect(profileSalary({ compensation: null })).toBeNull();
    expect(profileSalary(null)).toBeNull();
    expect(profileSalary(undefined)).toBeNull();
  });
});
