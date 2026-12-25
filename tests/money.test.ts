import { describe, expect, it } from "vitest";

import { foldText } from "../src/lib/geo/fold.js";
import {
  formatAmount,
  formatMoney,
  formatSalary,
  isOnlySalary,
  mentionsDayOrWeek,
  mentionsMoney,
  parseSalary,
  PAY_PERIOD_LABELS,
  PAY_PERIODS,
  type Salary,
} from "../src/lib/money.js";
import {
  MONEY_SCALE_WORDS,
  PAY_BETWEEN_AND_WORDS,
  PAY_BETWEEN_WORDS,
  PAY_DAY_WEEK_WORDS,
  PAY_PERIOD_RIGHT_AFTER_WORDS,
  PAY_PERIOD_WORDS,
  PAY_RANGE_END_WORDS,
  PAY_RANGE_WORDS,
  PAY_UP_TO_WORDS,
  RETIREMENT_PLAN_NAMES,
} from "../src/lib/world-words.js";

const READ_CASES: ReadonlyArray<readonly [string, string | undefined, Salary | null]> = [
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
  // A code next to the amount says which of the mark's currencies is meant.
  ["$120k CAD", "INR", { min: 120000, currency: "CAD" }],
  ["$120k CAD", "AUD", { min: 120000, currency: "CAD" }],
  ["$40,000 MXN", "USD", { min: 40000, currency: "MXN" }],
  ["$150k AUD", "NZD", { min: 150000, currency: "AUD" }],
  ["$120k-$150k CAD", undefined, { min: 120000, max: 150000, currency: "CAD" }],
  // A code the mark can't stand for keeps the mark's rule; one away from the amount says nothing.
  ["$120k EUR", undefined, { min: 120000, currency: "USD" }],
  ["CAD drafting, $80k", undefined, { min: 80000, currency: "USD" }],
  // Japanese, Chinese and Korean scales and currencies, written against the number.
  ["500万円", undefined, { min: 5000000, currency: "JPY" }],
  ["年収600万円", undefined, { min: 6000000, currency: "JPY" }],
  // 月薪 ("monthly pay") isn't a period word the table knows, so the period stays unknown.
  ["月薪2万元", undefined, { min: 20000, currency: "CNY" }],
  ["月薪2万元", "TWD", { min: 20000, currency: "TWD" }],
  ["연봉 5000만원", undefined, { min: 50000000, currency: "KRW" }],
  ["30万", "CNY", { min: 300000, currency: "CNY" }],
  ["30万", undefined, { min: 300000 }],
  ["¥500万", undefined, { min: 5000000, currency: "JPY" }],
  ["400〜600万円", undefined, { min: 4000000, max: 6000000, currency: "JPY" }],
  // A count written against a Han letter ("3年", three years) is no amount.
  ["経験3年以上、年収600万円", undefined, { min: 6000000, currency: "JPY" }],
  // The period word right after the amount wins; "PA" and "pm" count only there.
  ["Pittsburgh, PA - $55/hr", undefined, { min: 55, currency: "USD", period: "hour" }],
  ["$90k - 110k, 9 am to 5 pm", undefined, { min: 90000, max: 110000, currency: "USD" }],
  ["Pittsburgh, PA - $55,000", undefined, { min: 55000, currency: "USD" }],
  ["£40k pa", undefined, { min: 40000, currency: "GBP", period: "year" }],
  ["£40k + p.a.", undefined, { min: 40000, currency: "GBP", period: "year" }],
  ["₹50,000 pm", undefined, { min: 50000, currency: "INR", period: "month" }],
  ["Annual salary $120,000", undefined, { min: 120000, currency: "USD", period: "year" }],
  ["70.000 € brutto pro Jahr", undefined, { min: 70000, currency: "EUR", period: "year" }],
  // A number glued to a word, or before a differently grouped amount, isn't part of the amount.
  ["L5 150,000 USD", undefined, { min: 150000, currency: "USD" }],
  ["E6 120 000 EUR", undefined, { min: 120000, currency: "EUR" }],
  ["Grade 7 100,000", undefined, { min: 100000 }],
  ["1 000,50 €", undefined, { min: 1000.5, currency: "EUR" }],
  // Codes that are also English words count only next to an amount, and give way to a mark.
  ["Senior PHP developer, $120k", undefined, { min: 120000, currency: "USD" }],
  ["ALL 50 states, $100k", undefined, { min: 100000, currency: "USD" }],
  ["PHP 80,000 monthly", undefined, { min: 80000, currency: "PHP", period: "month" }],
  // "and" makes a range only after "between".
  ["between 100k and 120k", undefined, { min: 100000, max: 120000 }],
  ["entre 30 y 40 mil", undefined, { min: 30000, max: 40000 }],
  ["zwischen 50.000 und 60.000 €", undefined, { min: 50000, max: 60000, currency: "EUR" }],
  ["entre 40 et 50 k€", undefined, { min: 40000, max: 50000, currency: "EUR" }],
  ["100k and 120k", undefined, { min: 100000 }],
  // Two amounts in different currencies aren't a range.
  ["€60k – $70k", undefined, { min: 60000, currency: "EUR" }],
  // One dot before three digits and a scale is a decimal point; "mil" and "Tsd." keep grouping.
  ["$1.250M", undefined, { min: 1250000, currency: "USD" }],
  ["₹1.250 Cr", undefined, { min: 12500000, currency: "INR" }],
  ["1.500 mil", undefined, { min: 1500000 }],
  // ISO codes count only in capitals.
  ["usd 120,000", undefined, { min: 120000 }],
  // A code written before the mark says which of the mark's currencies is meant.
  ["CAD $120,000", undefined, { min: 120000, currency: "CAD" }],
  ["CAD $120,000", "USD", { min: 120000, currency: "CAD" }],
  ["CAD $120,000", "INR", { min: 120000, currency: "CAD" }],
  ["AUD $150k + super", undefined, { min: 150000, currency: "AUD" }],
  ["AUD $150k + super", "GBP", { min: 150000, currency: "AUD" }],
  ["AUD$150k", undefined, { min: 150000, currency: "AUD" }],
  ["NZD $100,000", undefined, { min: 100000, currency: "NZD" }],
  ["SGD $8,000 per month", undefined, { min: 8000, currency: "SGD", period: "month" }],
  ["SGD $8,000", "INR", { min: 8000, currency: "SGD" }],
  ["MXN $40,000 mensual", undefined, { min: 40000, currency: "MXN", period: "month" }],
  ["HKD $50k", undefined, { min: 50000, currency: "HKD" }],
  ["CAD: $120,000", undefined, { min: 120000, currency: "CAD" }],
  ["Salary (CAD): $120,000", undefined, { min: 120000, currency: "CAD" }],
  ["CAD $120k - $150k", undefined, { min: 120000, max: 150000, currency: "CAD" }],
  ["CNY ¥20,000", undefined, { min: 20000, currency: "CNY" }],
  ["120 000 $ CAD", undefined, { min: 120000, currency: "CAD" }],
  // One the mark can't stand for, or one that is a word in a sentence, still says nothing.
  ["EUR $120k", undefined, { min: 120000, currency: "USD" }],
  ["Java, CAD, $80k", undefined, { min: 80000, currency: "USD" }],
  ["WORLD CUP $500", undefined, { min: 500, currency: "USD" }],
  // US pay, as job ads write it.
  ["$22/hr", undefined, { min: 22, currency: "USD", period: "hour" }],
  [
    "$18.50 - $22.75 an hour",
    undefined,
    { min: 18.5, max: 22.75, currency: "USD", period: "hour" },
  ],
  ["$120,000/yr", undefined, { min: 120000, currency: "USD", period: "year" }],
  [
    "$120,000 - $150,000 annually",
    undefined,
    { min: 120000, max: 150000, currency: "USD", period: "year" },
  ],
  ["USD $120,000 per year", undefined, { min: 120000, currency: "USD", period: "year" }],
  ["$120,000 CAD/year", undefined, { min: 120000, currency: "CAD", period: "year" }],
  // Japanese, Chinese and Korean count in ten thousands, so a scale after the second amount is
  // meant for a first amount of up to four digits too.
  ["연봉 3000~4000만원", undefined, { min: 30000000, max: 40000000, currency: "KRW" }],
  ["연봉 2400-3000만원", undefined, { min: 24000000, max: 30000000, currency: "KRW" }],
  ["年収1000〜1500万円", undefined, { min: 10000000, max: 15000000, currency: "JPY" }],
  // A first amount above the second one is counted in the scale below: 5,000, and 80 million.
  ["5000-1万元", undefined, { min: 5000, max: 10000, currency: "CNY" }],
  ["8000〜1億円", undefined, { min: 80000000, max: 100000000, currency: "JPY" }],
  // Years of experience written as a range are no amount, at either end.
  ["経験1~3年、年収600万円", undefined, { min: 6000000, currency: "JPY" }],
  // A "K" keeps its scale when a Han or Hangul letter follows it.
  ["月薪15K以上", undefined, { min: 15000 }],
  ["月薪15k起", undefined, { min: 15000 }],
  ["15k起", undefined, { min: 15000 }],
  ["20K以上", undefined, { min: 20000 }],
  ["$120k程度", undefined, { min: 120000, currency: "USD" }],
  ["月薪15K-20K", undefined, { min: 15000, max: 20000 }],
  // A count after a scaled amount and a space isn't more of the number.
  ["月給30万 5日勤務", undefined, { min: 300000 }],
  ["연봉 5000만 3년 경력", undefined, { min: 50000000 }],
  // Space groups before a comma: the comma is a decimal one, as in the three-decimal dinar.
  ["1 000,000 TND", undefined, { min: 1000, currency: "TND" }],
  ["2 000,000", undefined, { min: 2000 }],
  // A code in brackets beside the amount names the currency; a word that starts like one doesn't.
  ["$120,000 (CAD)", undefined, { min: 120000, currency: "CAD" }],
  ["$120,000 (CAD)", "USD", { min: 120000, currency: "CAD" }],
  ["$120k [CAD]", undefined, { min: 120000, currency: "CAD" }],
  ["$ (CAD) 120,000", undefined, { min: 120000, currency: "CAD" }],
  [
    "$120k-$150k (CAD) a year",
    "USD",
    { min: 120000, max: 150000, currency: "CAD", period: "year" },
  ],
  ["$120,000 (USD)", "CAD", { min: 120000, currency: "USD" }],
  ["$120k (CAD drafting)", undefined, { min: 120000, currency: "USD" }],
  ["Developer (PHP) 120k", "USD", { min: 120000, currency: "USD" }],
  // "+" between a number and its scale.
  ["25+ LPA", undefined, { min: 2500000, period: "year" }],
  ["25+ LPA", "INR", { min: 2500000, currency: "INR", period: "year" }],
  ["20+ lakhs", undefined, { min: 2000000 }],
  ["$120k+", undefined, { min: 120000, currency: "USD" }],
  ["20+万", undefined, { min: 200000 }],
  // 到 and から mean "to"; まで may close the range.
  ["20到30万元", undefined, { min: 200000, max: 300000, currency: "CNY" }],
  ["月薪2万到3万元", undefined, { min: 20000, max: 30000, currency: "CNY" }],
  ["8000到1.2万元", undefined, { min: 8000, max: 12000, currency: "CNY" }],
  ["400万から600万円", undefined, { min: 4000000, max: 6000000, currency: "JPY" }],
  ["400万円から600万円まで", undefined, { min: 4000000, max: 6000000, currency: "JPY" }],
  ["400万から600万まで", undefined, { min: 4000000, max: 6000000 }],
  // から after a date is "from", not a range.
  ["4月から30万円", undefined, { min: 300000, currency: "JPY" }],
  ["4月から月給30万円", undefined, { min: 300000, currency: "JPY" }],
  // A first amount that is the larger number as written keeps its own unit...
  ["$900 - $1.2k per week", undefined, { min: 900, max: 1200, currency: "USD" }],
  ["800-1.2万元/月", undefined, { min: 800, max: 12000, currency: "CNY" }],
  ["900〜1億円", undefined, { min: 9000000, max: 100000000, currency: "JPY" }],
  // ... unless the two are only the wrong way round.
  ["40-30万", undefined, { min: 300000, max: 400000 }],
  // Pounds that aren't sterling, and the name people use for the yuan.
  ["EGP £45,000", undefined, { min: 45000, currency: "EGP" }],
  ["EGP £45,000", "USD", { min: 45000, currency: "EGP" }],
  ["LBP £5,000,000", undefined, { min: 5000000, currency: "LBP" }],
  ["£45,000", "EGP", { min: 45000, currency: "EGP" }],
  ["£45,000", "USD", { min: 45000, currency: "GBP" }],
  ["RMB ¥20,000", undefined, { min: 20000, currency: "CNY" }],
  ["SFR analyst, 120k", "USD", { min: 120000, currency: "USD" }],
  // US retirement plans are named after numbers; with a currency it is an amount.
  ["401k match, $120k", undefined, { min: 120000, currency: "USD" }],
  ["$120k - 401(k), dental", undefined, { min: 120000, currency: "USD" }],
  ["403(b), 120k", undefined, { min: 120000 }],
  ["$401k", undefined, { min: 401000, currency: "USD" }],
  ["USD 401k", undefined, { min: 401000, currency: "USD" }],
  ["$380k-401k", undefined, { min: 380000, max: 401000, currency: "USD" }],
  ["$380k to 401k", undefined, { min: 380000, max: 401000, currency: "USD" }],
  // Spelled with brackets, it is always the plan.
  ["$120k-401(k)", undefined, { min: 120000, currency: "USD" }],
  ["$120k to 401(k)", undefined, { min: 120000, currency: "USD" }],
  // Joined to another amount as a range, "401k" is an amount; beside other words it is the plan.
  ["401k-450k", undefined, { min: 401000, max: 450000 }],
  ["401k to 450k", undefined, { min: 401000, max: 450000 }],
  ["380k - 401k", undefined, { min: 380000, max: 401000 }],
  ["380-401k", undefined, { min: 380000, max: 401000 }],
  ["380k - 401k a year", undefined, { min: 380000, max: 401000, period: "year" }],
  ["380k - 401k USD", undefined, { min: 380000, max: 401000, currency: "USD" }],
  ["between $380k and 401k", undefined, { min: 380000, max: 401000, currency: "USD" }],
  ["$120k and 401k", undefined, { min: 120000, currency: "USD" }],
  ["$120k - 401k match", undefined, { min: 120000, currency: "USD" }],
  ["$120k - 401k, dental", undefined, { min: 120000, currency: "USD" }],
  ["$120k - 401k - 4 weeks off", undefined, { min: 120000, currency: "USD" }],
  ["401k", undefined, null],
  ["401k match", undefined, null],
  ["401k - 5% match", undefined, null],
  ["401k-403b", undefined, null],
  // "/-" ends a price in India, and "pm" may stand after it, after a slash or in brackets.
  ["₹50,000/-", undefined, { min: 50000, currency: "INR" }],
  ["₹50,000/- pm", undefined, { min: 50000, currency: "INR", period: "month" }],
  ["Rs. 50,000 /-p.m.", "INR", { min: 50000, currency: "INR", period: "month" }],
  ["₹12,00,000/- (pa)", undefined, { min: 1200000, currency: "INR", period: "year" }],
  [
    "₹40,000/- to ₹50,000/- pm",
    undefined,
    { min: 40000, max: 50000, currency: "INR", period: "month" },
  ],
  ["£5,000 (pm)", undefined, { min: 5000, currency: "GBP", period: "month" }],
  ["£45,000/pa", undefined, { min: 45000, currency: "GBP", period: "year" }],
  // ... but not further away, and any other period word comes first.
  ["$22 (PM shift)", undefined, { min: 22, currency: "USD" }],
  ["$55, PA", undefined, { min: 55, currency: "USD" }],
  ["Hourly: $55 (PA)", undefined, { min: 55, currency: "USD", period: "hour" }],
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

  it("reads no amount from a Japanese, Chinese or Korean number it can't add up", () => {
    // 千 and 천 (thousand) aren't scales here, so neither the number nor a part of it is read.
    for (const text of ["500千円", "1億2千万円", "1万5000元", "1억 2천만원", "5천만원"]) {
      expect(parseSalary(text, "JPY"), text).toBeNull();
    }
  });

  it("reads neither end of a range when it can't read one of them", () => {
    for (const text of [
      // The currency names aren't read, so 30万人民币 and 8000美元 aren't either.
      "20-30万人民币",
      "年收入1200-1500万日元",
      "5000-8000美元",
      "$5000-$8000美元",
      "月薪8千-1.2万",
      "8千元-1.2万元",
      "1億2千万〜2億円",
      "5000만~1억 2천만원",
    ]) {
      expect(parseSalary(text, "CNY"), text).toBeNull();
      expect(mentionsMoney(text), text).toBe(false);
    }
  });

  it("reads no amount from a retirement plan's name, or a unit before a Japanese word", () => {
    for (const text of [
      "401k",
      "401(k)",
      "401 (K) match",
      "403(b)",
      "plus 10% bonus and 401k",
      // "within 3 m" and "5b or more": only "k" is pay when such a word follows it.
      "3m以内",
      "5b以上",
      // One end of each of these isn't read.
      "8千から1.2万元",
      "9から18時",
    ]) {
      expect(parseSalary(text, "USD"), text).toBeNull();
      expect(mentionsMoney(text), text).toBe(false);
    }
  });

  it("tells text that names a day or a week", () => {
    for (const text of [
      "£500/day",
      "£500 / day",
      "£500pd",
      "500 a day",
      "$2,000/week",
      "$2,000 weekly",
      "Day rate: 450",
      "$120k, 4-day week",
      "450 € pro Tag",
      "TJM 500 €",
      "R$ 800 por dia",
      "日給1万円",
      "1万円/日",
      "日薪500元",
      "주급 50만원",
    ]) {
      expect(mentionsDayOrWeek(text), text).toBe(true);
    }
    for (const text of [
      "",
      "$180k–$220k",
      "$25/hour",
      "₹45–55 LPA",
      "Holiday pay, $120k",
      "月給30万 5日勤務",
      "500万円",
    ]) {
      expect(mentionsDayOrWeek(text), text).toBe(false);
    }
  });

  it("tells text that is nothing but a salary", () => {
    for (const text of [
      "€70k",
      "₹45–55 LPA",
      "$180k–$220k",
      "$180k+",
      "Rs 30 lakh per annum",
      "USD 120,000 - 150,000 a year",
      "$120,000 (CAD)",
      "between 100k and 120k",
      "up to $200k",
      "£40k pa",
      "£500/day",
      "₹50,000/- pm",
      "401k-450k",
      "400万から600万円まで",
      "120000",
    ]) {
      expect(isOnlySalary(text), text).toBe(true);
    }
    for (const text of [
      "",
      "Competitive",
      "a year",
      "€70k + equity",
      "₹45–55 LPA or €75k",
      "AUD $150k + super",
      "$120k and 401k",
      "$180k, 5 weeks off",
      // A count of days or hours isn't an amount of pay.
      "$180k, 4-day week",
      "€70k, 4-day week",
      "£500 a day, 3 days a week",
      "$60/hr, 40 hours/week",
      "$180k–$220k, 4-day week",
      // Two amounts, but no range.
      "€60k – $70k",
      // Past the reader's limit, nothing is known about the rest.
      `$180k${" ".repeat(600)}plus equity`,
    ]) {
      expect(isOnlySalary(text), text.slice(0, 20)).toBe(false);
    }
    expect(isOnlySalary(undefined as never)).toBe(false);
  });

  it("reads no amount of zero from a grouped number after a letter", () => {
    expect(parseSalary("E1 000 000")).toBeNull();
  });

  it("stays fast on a huge paste", () => {
    // The first call builds the tables; that isn't what is timed here.
    parseSalary("$1");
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

  it("stays fast on pastes of stray numbers, CJK parts, code words and range words", () => {
    parseSalary("$1");
    parseSalary("1万円");
    const pastes = [
      "1 ".repeat(250),
      "1万".repeat(250),
      "1万円".repeat(166),
      "L5 150,000 ".repeat(50),
      "Grade 7 100,000 ".repeat(40),
      "ALL 5 ".repeat(90) + "$1",
      "pa pm 5 ".repeat(70) + "$5",
      "between 1 and ".repeat(40),
      "年".repeat(250) + "1".repeat(250),
    ];
    for (const paste of pastes) {
      const started = performance.now();
      expect(() => parseSalary(paste)).not.toThrow();
      expect(() => mentionsMoney(paste)).not.toThrow();
      expect(performance.now() - started, paste.slice(0, 12)).toBeLessThan(200);
    }
  });

  it("reads every period word right after an amount", () => {
    for (const period of PAY_PERIODS) {
      for (const word of PAY_PERIOD_WORDS[period]) {
        expect(parseSalary(`100 ${word}`)?.period, word).toBe(period);
      }
    }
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

  it("tells money from other numbers in more scripts and styles", () => {
    for (const text of [
      "500万円",
      "연봉 5000만원",
      "L5 150,000 USD",
      "Senior PHP developer, $120k",
    ]) {
      expect(mentionsMoney(text), text).toBe(true);
    }
    // A code word away from any amount, a lower-case code and a count in years are not money.
    for (const text of ["Senior PHP developer with 5 years", "usd 120,000", "経験3年", "30万"]) {
      expect(mentionsMoney(text), text).toBe(false);
    }
  });

  it("stores the newer money words folded", () => {
    const entries = [
      ...PAY_PERIOD_RIGHT_AFTER_WORDS,
      ...PAY_BETWEEN_WORDS,
      ...PAY_BETWEEN_AND_WORDS,
      ...PAY_DAY_WEEK_WORDS,
      ...PAY_RANGE_END_WORDS,
      ...RETIREMENT_PLAN_NAMES,
    ];
    for (const entry of entries) expect(entry).toBe(foldText(entry));
    const periodWords = [
      ...PAY_PERIOD_WORDS.year,
      ...PAY_PERIOD_WORDS.month,
      ...PAY_PERIOD_WORDS.hour,
    ];
    for (const word of PAY_PERIOD_RIGHT_AFTER_WORDS) expect(periodWords).toContain(word);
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
