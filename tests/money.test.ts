import { describe, expect, it } from "vitest";

import { foldText } from "../src/lib/geo/fold.js";
import {
  formatAmount,
  formatMoney,
  formatSalary,
  mentionsMoney,
  parseSalary,
  PAY_PERIOD_LABELS,
  PAY_PERIODS,
  type Salary,
} from "../src/lib/money.js";
import {
  MONEY_SCALE_WORDS,
  PAY_PERIOD_WORDS,
  PAY_RANGE_WORDS,
  PAY_UP_TO_WORDS,
} from "../src/lib/world-words.js";

const READ_CASES: ReadonlyArray<readonly [string, string | undefined, Salary]> = [
  ["₹30-40 LPA", undefined, { min: 3000000, max: 4000000, currency: "INR", period: "year" }],
  ["30 lakh", "INR", { min: 3000000, currency: "INR" }],
  ["30 lakh", undefined, { min: 3000000 }],
  ["1.2 crore", undefined, { min: 12000000 }],
  ["12-15 LPA", undefined, { min: 1200000, max: 1500000, period: "year" }],
  ["8L per annum", "INR", { min: 800000, currency: "INR", period: "year" }],
  ["Rs 30 lakh per annum", "INR", { min: 3000000, currency: "INR", period: "year" }],
  ["1,20,000 INR per month", undefined, { min: 120000, currency: "INR", period: "month" }],
  ["$180k–$220k", undefined, { min: 180000, max: 220000, currency: "USD" }],
  ["$180k–$220k", "SGD", { min: 180000, max: 220000, currency: "SGD" }],
  ["$180k–$220k", "INR", { min: 180000, max: 220000, currency: "USD" }],
  ["$150,000 - 200k", undefined, { min: 150000, max: 200000, currency: "USD" }],
  ["up to $200k", undefined, { max: 200000, currency: "USD" }],
  ["$60/hour", undefined, { min: 60, currency: "USD", period: "hour" }],
  ["CA$140k", undefined, { min: 140000, currency: "CAD" }],
  ["A$130k-A$150k + super", undefined, { min: 130000, max: 150000, currency: "AUD" }],
  ["S$ 96,000 a year", undefined, { min: 96000, currency: "SGD", period: "year" }],
  ["SGD 8k per month", undefined, { min: 8000, currency: "SGD", period: "month" }],
  ["€70.000", undefined, { min: 70000, currency: "EUR" }],
  ["70.000 € brutto", undefined, { min: 70000, currency: "EUR" }],
  ["€60–70k", undefined, { min: 60000, max: 70000, currency: "EUR" }],
  ["2,5 Mio. € pro Jahr", undefined, { min: 2500000, currency: "EUR", period: "year" }],
  ["70 000 € par an", undefined, { min: 70000, currency: "EUR", period: "year" }],
  ["£55k-£65k", undefined, { min: 55000, max: 65000, currency: "GBP" }],
  ["CHF 120'000", undefined, { min: 120000, currency: "CHF" }],
  ["R$ 15.000/mês", undefined, { min: 15000, currency: "BRL", period: "month" }],
  ["MXN 45,000 mensuales", undefined, { min: 45000, currency: "MXN", period: "month" }],
  ["¥8,000,000", undefined, { min: 8000000, currency: "JPY" }],
  ["¥8,000,000", "CNY", { min: 8000000, currency: "CNY" }],
  ["₩60,000,000", undefined, { min: 60000000, currency: "KRW" }],
  ["NGN 500k/month", undefined, { min: 500000, currency: "NGN", period: "month" }],
  ["AED 25,000 monthly", undefined, { min: 25000, currency: "AED", period: "month" }],
  ["R600 000 per year", undefined, { min: 600000, currency: "ZAR", period: "year" }],
  ["kr 600 000", undefined, { min: 600000 }],
  ["kr 600 000", "NOK", { min: 600000, currency: "NOK" }],
  ["kr 600 000", "INR", { min: 600000 }],
  ["zł 15 000 brutto", undefined, { min: 15000, currency: "PLN" }],
  [
    "10 000 – 12 000 PLN miesięcznie",
    undefined,
    { min: 10000, max: 12000, currency: "PLN", period: "month" },
  ],
  ["Rp 25.000.000 per bulan", "IDR", { min: 25000000, currency: "IDR", period: "month" }],
  ["₱80,000 monthly", undefined, { min: 80000, currency: "PHP", period: "month" }],
  ["30 to 40 lakh", undefined, { min: 3000000, max: 4000000 }],
  ["40-30 lakh", undefined, { min: 3000000, max: 4000000 }],
  [
    "₹45–55 LPA or €75k",
    undefined,
    { min: 4500000, max: 5500000, currency: "INR", period: "year" },
  ],
  ["120000", "EUR", { min: 120000, currency: "EUR" }],
  ["120000", undefined, { min: 120000 }],
  ["Q3 bonus 10,000", "USD", { min: 10000, currency: "USD" }],
  ["EC2 cost 5,000 USD", undefined, { min: 5000, currency: "USD" }],
  // A mark written with its dot and no space after it.
  ["Rs.30,000", "INR", { min: 30000, currency: "INR" }],
  ["Rs.30,000 per month", "INR", { min: 30000, currency: "INR", period: "month" }],
  ["Fr.120'000", undefined, { min: 120000, currency: "CHF" }],
  // "Up to" counts only right before its amount, with at most marks or a code in between.
  ["up to USD 200,000", undefined, { max: 200000, currency: "USD" }],
  ["bis zu 80.000 €", undefined, { max: 80000, currency: "EUR" }],
  ["up to 20% bonus + 100k base", undefined, { min: 100000 }],
  // A currency code written straight against its amount.
  ["USD120k–150k", undefined, { min: 120000, max: 150000, currency: "USD" }],
  ["EUR50k-70k", "USD", { min: 50000, max: 70000, currency: "EUR" }],
  ["SGD8k", undefined, { min: 8000, currency: "SGD" }],
  ["GBP60k", undefined, { min: 60000, currency: "GBP" }],
  ["CHF120000", undefined, { min: 120000, currency: "CHF" }],
  ["NGN500k/month", undefined, { min: 500000, currency: "NGN", period: "month" }],
  ["AWS3 5,000", "USD", { min: 5000, currency: "USD" }],
  // A mark Intl writes in letters counts only as Intl writes it, or in capitals; units don't.
  ["10 km run", "USD", { min: 10, currency: "USD" }],
  ["6 ft", "EUR", { min: 6, currency: "EUR" }],
  ["10 KM", undefined, { min: 10, currency: "BAM" }],
  ["KR 600 000", "INR", { min: 600000 }],
  ["Kr 600 000", "INR", { min: 600000, currency: "INR" }],
  // The marks people write in any case stay case-insensitive.
  ["rs 30 lakh", "USD", { min: 3000000 }],
  ["RS 30 lakh", "USD", { min: 3000000 }],
  // "İ" lower-cases to two characters; the mark after it must still be found where it stands.
  ["İ kr 600 000", "INR", { min: 600000 }],
  // Float noise from a scale is rounded away; an amount that fits is kept exactly.
  ["1.15 lakh", undefined, { min: 115000 }],
  ["0.07 crore", undefined, { min: 700000 }],
  ["2.3-2.5 lakh", undefined, { min: 230000, max: 250000 }],
  ["9007199254740991", undefined, { min: Number.MAX_SAFE_INTEGER }],
];

describe("money", () => {
  it.each(READ_CASES)(
    "reads salary text the way people write it: %s (default %s)",
    (text, fallback, expected) => {
      expect(parseSalary(text, fallback)).toEqual(expected);
    },
  );

  it("has no salary to read", () => {
    for (const text of [
      "",
      "unparseable text",
      "Competitive + 10% bonus",
      "Rs",
      // Not a currency code, so the digits are part of a word.
      "ABC123",
      // Above MAX_SAFE_INTEGER, or too large for a number at all: skipped.
      "9007199254740992",
      "9".repeat(20),
      "1".repeat(400),
    ]) {
      expect(parseSalary(text), text.slice(0, 20)).toBeNull();
    }
    expect(parseSalary(undefined as never)).toBeNull();
    expect(parseSalary(42 as never)).toBeNull();
    // An invalid default is ignored.
    expect(parseSalary("120000", "rupees")).toEqual({ min: 120000 });
  });

  it("reads no amount after a dot that isn't part of a mark", () => {
    for (const text of ["v1.2.3", "version 2.4.1", "e.g.5", ".5", "doors.30"]) {
      expect(parseSalary(text), text).toBeNull();
      expect(mentionsMoney(text), text).toBe(false);
    }
  });

  it("stays fast on a huge paste", () => {
    const started = performance.now();
    expect(() => parseSalary("€".repeat(2500) + "1".repeat(2500))).not.toThrow();
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("stays fast on a paste that is all amounts and marks", () => {
    // The first call builds the tables; that isn't what is timed here.
    parseSalary("$1");
    const pastes = [
      "€1,000 ".repeat(800),
      "USD1 ".repeat(200),
      "Rs.1 ".repeat(200),
      "1 000 ".repeat(200),
      "R1 ".repeat(300),
      // One long run of letters before many amounts.
      "a".repeat(333) + "a1".repeat(83),
    ];
    for (const paste of pastes) {
      const started = performance.now();
      expect(() => parseSalary(paste)).not.toThrow();
      expect(() => mentionsMoney(paste)).not.toThrow();
      expect(performance.now() - started, paste.slice(0, 12)).toBeLessThan(200);
    }
    expect(parseSalary("€1,000 ".repeat(800))).toEqual({ min: 1000, currency: "EUR" });
  });

  it("writes money the way the user's country does", () => {
    expect(formatMoney(3000000, "INR", "IN")).toBe("₹30,00,000");
    expect(formatMoney(70000, "EUR", "DE")).toBe("€70,000");
    expect(formatMoney(180000, "USD", "US")).toBe("$180,000");
    expect(formatMoney(60.5, "USD", "US")).toBe("$60.50");
    expect(formatMoney(15000, "BRL", "BR")).toBe("R$15,000");
    expect(formatMoney(180000, "USD", null)).toBe("$180,000");
    expect(formatMoney(180000, "USD", "ZZ")).toBe("$180,000");

    // ICU 77 groups Swiss francs with U+2019, ICU 78 with U+0027.
    expect(formatMoney(120000, "CHF", "CH")).toMatch(/120['’]000/);
    expect(formatMoney(600000, "SEK", "SE")).toContain("600\u00a0000");
    expect(formatMoney(180000, "USD", "IN")).toContain("1,80,000");
    const singapore = formatMoney(180000, "USD", "SG");
    expect(singapore).toContain("180,000");
    expect(singapore).toContain("US$");

    // A code Intl rejects.
    expect(formatMoney(1000, "US", "US")).toBe("1,000 US");
  });

  it("writes a bare amount", () => {
    expect(formatAmount(3000000, "IN")).toBe("30,00,000");
    expect(formatAmount(70000, "DE")).toBe("70,000");
    expect(formatAmount(1234.5, "US")).toBe("1,234.5");
  });

  it("writes a salary range with its period", () => {
    expect(
      formatSalary({ min: 3000000, max: 4000000, currency: "INR", period: "year" }, "IN"),
    ).toBe("₹30,00,000–₹40,00,000 a year");
    expect(formatSalary({ max: 200000, currency: "USD", period: "year" }, "US")).toBe(
      "up to $200,000 a year",
    );
    expect(formatSalary({ min: 60, currency: "USD", period: "hour" }, "US")).toBe("$60 an hour");
    expect(formatSalary({ min: 15000, currency: "BRL", period: "month" }, "BR")).toBe(
      "R$15,000 a month",
    );
    expect(formatSalary({ min: 600000 }, "US")).toBe("600,000");
    expect(formatSalary({}, "US")).toBe("");
  });

  it("lists the pay periods with their labels", () => {
    expect(PAY_PERIODS).toEqual(["year", "month", "hour"]);
    expect(PAY_PERIOD_LABELS).toEqual({ year: "a year", month: "a month", hour: "an hour" });
  });

  it("tells money from other numbers", () => {
    for (const text of [
      "₹45–60 LPA for India/remote",
      "CHF 120’000–140’000 a year",
      "SGD 96,000–120,000",
      "kr 600 000–700 000",
      "45 lakh to 60 lakh",
      "USD 120k",
      "R600k",
      "Rs.30,000",
      "EUR50k-70k",
      "USD120k–150k",
      "10 KM",
    ]) {
      expect(mentionsMoney(text), text).toBe(true);
    }
    for (const text of [
      "Top 5 perks.",
      "Unknown.",
      "Based on 3 sources",
      "",
      "Rs",
      "EUR",
      "10% bonus",
      "ABC123",
      "ran 10 km",
      "6 ft",
    ]) {
      expect(mentionsMoney(text), text).toBe(false);
    }
  });

  it("stores the money words folded", () => {
    const entries = [
      ...PAY_PERIOD_WORDS.year,
      ...PAY_PERIOD_WORDS.month,
      ...PAY_PERIOD_WORDS.hour,
      ...PAY_RANGE_WORDS,
      ...PAY_UP_TO_WORDS,
      ...Object.keys(MONEY_SCALE_WORDS),
    ];
    expect(entries.length).toBeGreaterThan(100);
    for (const entry of entries) expect(entry).toBe(foldText(entry));
  });
});
