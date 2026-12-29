/**
 * The pay a job description states, so it can be compared with the pay a user wants.
 *
 * Only what is plainly this job's pay counts: a range with a currency ("$120,000 - $150,000"), or
 * one amount next to a word for pay ("Salary: £55,000"). Money raised, bonuses, budgets and
 * allowances don't. Amounts in different currencies are never compared: the app doesn't convert.
 * Pure.
 */
import { COUNTRY_CODES } from "./geo/countries.js";
import { currencyForCountry } from "./geo/locale-data.js";
import { mentionsDayOrWeek, parseSalary, type Salary } from "./money.js";
import type { Profile } from "./profile-store.js";
import { profileCurrency, profileSalary } from "./user-locale.js";

/** Pay for a year in one currency. */
export interface YearlyPay {
  low: number;
  high: number;
  currency: string;
}

/** What a year holds of each period, for a full-time job. */
const PER_YEAR = { year: 1, month: 12, hour: 2080 } as const;
/** An amount this small with no period said is for an hour: nobody is paid it for a year. */
const MOST_BY_THE_HOUR = 200;

/** `salary` as pay for a year, or null without an amount or a currency. */
export function yearlyPay(salary: Salary | null): YearlyPay | null {
  const one = salary?.min ?? salary?.max;
  if (!salary?.currency || one === undefined) return null;
  const low = salary.min ?? one;
  const high = salary.max ?? one;
  const times = PER_YEAR[salary.period ?? (high <= MOST_BY_THE_HOUR ? "hour" : "year")];
  return high > 0 ? { low: low * times, high: high * times, currency: salary.currency } : null;
}

/**
 * What the user wants to be paid in a year: the amounts they saved, else the ones their résumé's
 * text states. Null when neither gives an amount and a currency, or the pay is by the day or week.
 */
export function targetPay(profile: Profile | null): YearlyPay | null {
  const saved = profileSalary(profile);
  const currency = profileCurrency(profile);
  if (saved) return yearlyPay({ ...saved, currency: saved.currency ?? currency ?? undefined });
  const text = profile?.compensation?.target_range;
  if (typeof text !== "string" || text.trim() === "" || mentionsDayOrWeek(text)) return null;
  return yearlyPay(parseSalary(text, currency));
}

/** Currency marks, and codes in capitals ("USD 120,000", "120.000 EUR"). */
let currencyMark: RegExp | undefined;

function currencyMarks(): RegExp {
  if (!currencyMark) {
    const codes = COUNTRY_CODES.map((country) => currencyForCountry(country)).filter(
      (code) => code !== null,
    );
    const known = [...new Set(codes)].join("|");
    currencyMark = new RegExp(
      String.raw`[$€£¥₹₩₺₪₫฿₱円元원]|(?<![\p{L}\p{N}])(?:${known}|Rs\.?|LPA)(?![\p{L}])`,
      "gu",
    );
  }
  return currencyMark;
}

/** How far around a currency mark an amount and its period are looked for. */
const BEFORE_MARK = 34;
const AFTER_MARK = 90;

const PAY_WORDS =
  /\b(?:salar(?:y|ies)|compensation|base pay|pay (?:range|rate|band|scale)|pay|paid|wages?|remuneration|earnings|ctc|ote|package|gehalt|jahresgehalt|vergütung|salaire|rémunération|salario|sueldo|remuneración|salário|remuneração|stipendio|salaris|lön|løn|年収|月給|給与|年薪|薪资|연봉)\b|年収|月給|給与|年薪|薪资|연봉/iu;
/** Money that isn't this job's pay, when named just before an amount or right behind it. */
const OTHER_MONEY =
  /\b(?:rais(?:ed|ing)|funding|funded|revenue|arr|valuation|valued|series [a-h]|budgets?|quota|bonus(?:es)?|equity|stock|rsus?|stipend|allowances?|reimburse\w*|per diem|401|sign[- ]?on|referrals?|assets|customers|transactions?|volume|deals?|acv|contracts?|pipeline|portfolio|market|gmv|spend|savings|donat\w*|match(?:ing)?|insurance|coverage|deductible|tuition|learning|wellness|home office|per year in|up to)\b/iu;

/** The same said behind the amount: "$2M - $5M in funding", but not "$90K - $100K • Offers equity". */
const IN_OTHER_MONEY = new RegExp(
  String.raw`^[\s\d.,$€£¥₹+\-–—]*(?:[kmb]\b|bn\b|[mb]illion\b)?[\s\d.,$€£¥₹+\-–—]*(?:[kmb]\b|bn\b|[mb]illion\b)?\s*(?:in|of|worth of)?\s*(?:\w+\s)?${OTHER_MONEY.source}`,
  "iu",
);

/** A lone amount that is only where the pay starts: "from €50,000", "$90,000+". */
const STARTS_AT =
  /\b(?:from|starting(?: at| from)?|minimum(?: of)?|at least|ab|mindestens|à partir de|desde|a partir de|da)\s*:?\s*$/iu;

/** The text around an amount that belongs to it: nothing past a line or sentence end. */
function near(text: string, at: number): { before: string; snippet: string; after: string } {
  const lead = text.slice(Math.max(0, at - 110), at);
  const before = lead.split(/\n|[.!?;]\s/).at(-1) ?? "";
  const rest = text.slice(at, at + AFTER_MARK).split(/\n|[!?;]\s|[.]\s(?=\p{Lu})/u, 1)[0] ?? "";
  // "120.000 - 150.000 EUR": the amounts come first.
  const amounts = /(?:\d[\d.,'’ \u00a0kK]*\s*(?:-|–|—|to|bis)?\s*){1,2}$/u.exec(
    before.slice(-BEFORE_MARK),
  );
  return { before, snippet: `${amounts?.[0] ?? ""}${rest}`, after: rest };
}

/**
 * Every pay `description` states for the job in `currency`, per year: often one for each city or
 * level. `jobCountry` settles whose dollars a bare "$" is: the US's without it.
 */
export function statedPay(
  description: string,
  currency: string,
  jobCountry: string | null = null,
): YearlyPay[] {
  const text = description.replace(/[\u00a0\u202f\u2009]/g, " ");
  const local = (jobCountry && currencyForCountry(jobCountry)) || "USD";
  const found: YearlyPay[] = [];
  let readUpTo = 0;
  for (const match of text.matchAll(currencyMarks())) {
    if (match.index < readUpTo) continue;
    const { before, snippet, after } = near(text, match.index);
    const salary = parseSalary(snippet, local);
    if (!salary) continue;
    const range = salary.min !== undefined && salary.max !== undefined;
    const says = PAY_WORDS.test(before.slice(-80)) || PAY_WORDS.test(after.slice(0, 60));
    if (!range && !says) continue;
    if (!range && (STARTS_AT.test(before) || /^[^\p{L}]*\+/u.test(after))) continue;
    if (
      OTHER_MONEY.test(before.slice(-45)) &&
      !/\b(?:salary|base|pay)\b/i.test(before.slice(-30))
    ) {
      continue;
    }
    if (!says && IN_OTHER_MONEY.test(after)) continue;
    readUpTo = match.index + Math.min(after.length, 40);
    const pay = yearlyPay(salary);
    if (pay?.currency === currency) found.push(pay);
  }
  return found;
}

/** Pay further from the target than this was misread (a bonus, money raised) or isn't the job's. */
const FURTHEST = { below: 0.2, above: 8 };

/**
 * The pay the description states, from the lowest to the highest it lists, so a user is only held
 * to the most the job can pay. Null when it states none that can be compared with `target`.
 */
export function comparablePay(
  description: string,
  target: YearlyPay | null,
  jobCountry: string | null = null,
): YearlyPay | null {
  if (!target) return null;
  const likely = statedPay(description, target.currency, jobCountry).filter(
    ({ low, high }) =>
      high >= target.low * FURTHEST.below &&
      high <= target.high * FURTHEST.above &&
      high <= low * FURTHEST.above,
  );
  if (likely.length === 0) return null;
  return {
    low: Math.min(...likely.map((pay) => pay.low)),
    high: Math.max(...likely.map((pay) => pay.high)),
    currency: target.currency,
  };
}

/** A job may pay this much less than the user's lowest and still be shown: pay is negotiable. */
const CLOSE_ENOUGH = 0.95;

/** Pay on top of the base that a posting names without saying how much. */
const WITH_COMMISSION = /\bcommissions?\b|\bvariable (?:pay|compensation)\b/i;
const IN_ALL =
  /\bOTE\b|\bon[- ]target (?:earnings|compensation)\b|\btotal (?:cash|compensation)\b/i;

/** True when the most the description says the job pays is below the least the user wants. */
export function paysTooLittle(
  description: string,
  target: YearlyPay | null,
  jobCountry: string | null = null,
): boolean {
  // A base with commission on top isn't what the job pays.
  if (WITH_COMMISSION.test(description) && !IN_ALL.test(description)) return false;
  const pay = comparablePay(description, target, jobCountry);
  return pay !== null && target !== null && pay.high < target.low * CLOSE_ENOUGH;
}
