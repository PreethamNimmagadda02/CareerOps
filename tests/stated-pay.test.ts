import { describe, expect, it } from "vitest";

import type { Profile } from "../src/lib/profile-store.js";
import {
  comparablePay,
  paysTooLittle,
  statedPay,
  targetPay,
  yearlyPay,
  type YearlyPay,
} from "../src/lib/stated-pay.js";

const usd = (low: number, high = low): YearlyPay => ({ low, high, currency: "USD" });

describe("yearlyPay", () => {
  it.each([
    [{ min: 5000, max: 6000, currency: "EUR", period: "month" as const }, 60_000, 72_000],
    [{ min: 50, currency: "USD", period: "hour" as const }, 104_000, 104_000],
    [{ max: 90_000, currency: "USD", period: "year" as const }, 90_000, 90_000],
    // Nobody is paid 60 a year.
    [{ min: 45, max: 60, currency: "USD" }, 93_600, 124_800],
  ])("%j", (salary, low, high) => {
    expect(yearlyPay(salary)).toEqual({ low, high, currency: salary.currency });
  });

  it("needs an amount and a currency", () => {
    expect(yearlyPay(null)).toBeNull();
    expect(yearlyPay({ min: 5000 })).toBeNull();
    expect(yearlyPay({ currency: "USD" })).toBeNull();
  });
});

describe("targetPay", () => {
  const wants = (compensation: object, location = {}) =>
    targetPay({ compensation, location } as unknown as Profile);

  it("reads the saved amounts, else the résumé's words", () => {
    expect(
      wants({ min_amount: 28_000, max_amount: 36_000, currency_code: "AED", period: "month" }),
    ).toEqual({ low: 336_000, high: 432_000, currency: "AED" });
    expect(wants({ target_range: "$120,000 - $150,000", currency: "USD" })).toEqual(
      usd(120_000, 150_000),
    );
  });

  it("is null when they haven't said, or are paid by the day", () => {
    expect(targetPay(null)).toBeNull();
    expect(wants({ target_range: "" })).toBeNull();
    expect(wants({ target_range: "£500 per day", currency: "GBP" })).toBeNull();
  });
});

describe("statedPay", () => {
  it.each([
    ["The base salary range is $120,000 - $150,000 per year.", "USD", 120_000, 150_000],
    ["Salary: £55,000", "GBP", 55_000, 55_000],
    ["Compensation: 120.000 - 150.000 EUR", "EUR", 120_000, 150_000],
    ["Pay range: $45 - $60 per hour", "USD", 93_600, 124_800],
  ])("reads %s", (text, currency, low, high) => {
    expect(statedPay(text, currency)).toEqual([{ low, high, currency }]);
  });

  it("reads one for each city it lists", () => {
    expect(
      statedPay("Pay: New York $150,000 - $180,000\nPay: Austin $120,000 - $140,000", "USD"),
    ).toEqual([usd(150_000, 180_000), usd(120_000, 140_000)]);
  });

  it.each([
    "We raised $50,000,000 in Series B funding.",
    "Sign-on bonus of $10,000 - $20,000",
    "You will manage a budget of $100,000 - $200,000",
    "A learning allowance of $1,500 a year",
    "We process $100M - $200M in transactions",
    // Only where it starts.
    "Salary from $90,000",
    "Salary: $90,000+",
    "Founded in 2015, with 300 people",
  ])("%s says nothing about the pay", (text) => {
    expect(statedPay(text, "USD")).toEqual([]);
  });

  it("takes a bare $ for the dollars of the job's country, and never compares currencies", () => {
    const text = "Salary: $120,000 - $150,000";
    expect(statedPay(text, "USD", "AU")).toEqual([]);
    expect(statedPay(text, "AUD", "AU")).toEqual([
      { low: 120_000, high: 150_000, currency: "AUD" },
    ]);
    expect(statedPay(text, "EUR")).toEqual([]);
  });
});

describe("comparablePay", () => {
  it("spans every range listed, so a user is held to the most it can pay", () => {
    const text = "Pay: Austin $90,000 - $110,000\nPay: New York $130,000 - $160,000";
    expect(comparablePay(text, usd(120_000))).toEqual(usd(90_000, 160_000));
  });

  it("leaves out amounts too far from the target to be this job's pay", () => {
    expect(comparablePay("Salary: $5,000 - $10,000", usd(120_000))).toBeNull();
    expect(comparablePay("Salary: $120,000 - $150,000", null)).toBeNull();
  });
});

describe("paysTooLittle", () => {
  const target = usd(100_000, 130_000);

  it.each([
    ["Salary: $70,000 - $90,000", true],
    // Its top is close enough to ask for.
    ["Salary: $70,000 - $95,000", false],
    ["Salary: $70,000 - $120,000", false],
    ["No pay is named here.", false],
    // The commission comes on top.
    ["Salary: $60,000 - $70,000 plus commission", false],
    ["OTE: $60,000 - $70,000 including commission", true],
  ])("%s: %s", (text, tooLittle) => {
    expect(paysTooLittle(text, target)).toBe(tooLittle);
  });

  it("says nothing to someone who named no pay, or one in another currency", () => {
    expect(paysTooLittle("Salary: $10 - $12 per hour", null)).toBe(false);
    expect(
      paysTooLittle("Salary: $70,000 - $90,000", { low: 9e6, high: 9e6, currency: "INR" }),
    ).toBe(false);
  });
});
