/**
 * Salary text in, structured salary out; money written the way the user's country writes it.
 * Pure: client components import this file. The app never converts between currencies.
 * Nothing is built at import: the currency marks, scale words and patterns are built on first use.
 */
import { escapeRegExp, foldText, unicodeWordPattern } from "./geo/fold.js";
import {
  CURRENCY_MARK_EXTRAS,
  currencyForCountry,
  isCurrencyCode,
  moneyLocale,
} from "./geo/locale-data.js";
import {
  MONEY_SCALE_WORDS,
  PAY_PERIOD_WORDS,
  PAY_RANGE_WORDS,
  PAY_UP_TO_WORDS,
} from "./world-words.js";

export type PayPeriod = "year" | "month" | "hour";

export const PAY_PERIODS: readonly PayPeriod[] = ["year", "month", "hour"];

export const PAY_PERIOD_LABELS: Readonly<Record<PayPeriod, string>> = {
  year: "a year",
  month: "a month",
  hour: "an hour",
};

export interface Salary {
  min?: number;
  max?: number;
  currency?: string;
  period?: PayPeriod;
}

/** Text past this many characters is ignored, which keeps every pass over a paste short. */
const MAX_TEXT_LENGTH = 500;

/** Scale words that only ever mean money in the Indian system, so they count as money alone. */
const INDIAN_SCALE_WORDS: readonly string[] = [
  "l",
  "lakh",
  "lakhs",
  "lac",
  "lacs",
  "lpa",
  "cr",
  "crore",
  "crores",
];

/**
 * A written number: digits, with ".", ",", apostrophes or a three-digit space group between runs.
 * A "." before it is let through here; readAmounts keeps only the one that ends a mark ("Rs.30,000").
 */
const AMOUNT = /(?<![\p{N},'’])\d+(?:(?:[.,'’]|[ \u00a0\u202f\u2009](?=\d{3}(?!\d)))\d+)*/gu;
/** The word right after a number: "k", "lakh", "Mio.". */
const SCALE_WORD = /^\s?(\p{L}+)(\.)?(?![\p{L}\p{N}])/u;
/** Three capitals; a digit may follow, so "USD120k" and "SGD8k" read. */
const ISO_CODE = /(?<![\p{L}\p{N}])[A-Z]{3}(?!\p{L})/gu;
/** The three capitals that end a text, with nothing letter-like before them. */
const ISO_CODE_AT_END = /(?:^|[^\p{L}\p{N}])([A-Z]{3})$/u;
const LETTER = /\p{L}/u;
const LETTERS_AND_DOTS = /^[\p{L}.]+$/u;
const SEPARATORS = /[ \u00a0\u202f\u2009'’]/g;

interface Mark {
  /** Every currency this mark can stand for, most likely first. */
  codes: string[];
  /** The currency the mark means by itself ("$" → USD), when Intl names one. */
  primary?: string;
  /** Made of letters (and dots) only, so it needs more evidence than a symbol does. */
  lettersOnly: boolean;
  /**
   * How Intl writes a letters-only mark ("Ft", "kr", "KM"). Such a mark matches only that way or
   * in all capitals, so "6 ft" and "10 km" are not money. Left out for marks people write in any
   * case (CURRENCY_MARK_EXTRAS: "rs", "rmb") and for marks with a symbol in them.
   */
  spellings?: string[];
}

interface Tables {
  marks: Map<string, Mark>;
  longestMark: number;
  scales: Map<string, number>;
  ranges: Set<string>;
  periodPattern: RegExp;
  periodOf: Map<string, PayPeriod>;
  /** An up-to word that ends the text it is tested on. */
  upToLast: RegExp;
}

let tables: Tables | undefined;

/** The currency marks Intl writes in English, merged with the extras people also write. */
function buildMarks(): Map<string, Mark> {
  const marks = new Map<string, Mark>();
  const add = (mark: string, code: string, primary: boolean) => {
    const key = LETTER.test(mark) ? mark.toLowerCase() : mark;
    const entry = marks.get(key) ?? { codes: [], lettersOnly: LETTERS_AND_DOTS.test(key) };
    if (!entry.codes.includes(code)) entry.codes.push(code);
    if (primary) entry.primary ??= code;
    if (entry.lettersOnly) {
      entry.spellings ??= [];
      if (!entry.spellings.includes(mark)) entry.spellings.push(mark);
    }
    marks.set(key, entry);
  };

  for (const code of Intl.supportedValuesOf("currency")) {
    for (const display of ["narrowSymbol", "symbol"] as const) {
      let mark: string | undefined;
      try {
        mark = new Intl.NumberFormat("en", {
          style: "currency",
          currency: code,
          currencyDisplay: display,
        })
          .formatToParts(1)
          .find((part) => part.type === "currency")?.value;
      } catch {
        continue;
      }
      mark = mark?.normalize("NFKC").trim();
      if (!mark || mark === code) continue;
      add(mark, code, display === "symbol");
    }
  }

  // CURRENCY_MARK_EXTRAS is a plain object, so it is only ever read through entries.
  for (const [key, codes] of Object.entries(CURRENCY_MARK_EXTRAS)) {
    const entry = marks.get(key) ?? { codes: [], lettersOnly: LETTERS_AND_DOTS.test(key) };
    entry.codes = [...codes, ...entry.codes.filter((code) => !codes.includes(code))];
    delete entry.spellings;
    marks.set(key, entry);
  }
  return marks;
}

function getTables(): Tables {
  if (tables) return tables;

  const marks = buildMarks();
  let longestMark = 1;
  for (const key of marks.keys()) longestMark = Math.max(longestMark, key.length);

  const scales = new Map<string, number>();
  for (const [word, multiplier] of Object.entries(MONEY_SCALE_WORDS)) {
    scales.set(foldText(word), multiplier);
  }

  const ranges = new Set(PAY_RANGE_WORDS.map(foldText));

  // unicodeWordPattern always guards both ends, so "/yr" after "60" would never match: a guard
  // goes only where an entry starts or ends with a letter or digit.
  const periodOf = new Map<string, PayPeriod>();
  for (const period of PAY_PERIODS) {
    for (const word of PAY_PERIOD_WORDS[period]) {
      const folded = foldText(word);
      if (folded !== "" && !periodOf.has(folded)) periodOf.set(folded, period);
    }
  }
  const wordCharacter = /[\p{L}\p{N}]/u;
  const alternatives = [...periodOf.keys()]
    .sort((a, b) => b.length - a.length)
    .map((word) => {
      const characters = Array.from(word);
      const before = wordCharacter.test(characters[0] ?? "") ? "(?<![\\p{L}\\p{N}])" : "";
      const after = wordCharacter.test(characters[characters.length - 1] ?? "")
        ? "(?![\\p{L}\\p{N}])"
        : "";
      return `${before}${escapeRegExp(word)}${after}`;
    });

  tables = {
    marks,
    longestMark,
    scales,
    ranges,
    periodPattern: new RegExp(alternatives.join("|"), "u"),
    periodOf,
    upToLast: new RegExp(`(?:${unicodeWordPattern(PAY_UP_TO_WORDS).source})$`, "u"),
  };
  return tables;
}

/** Lower case that never changes the text's length, so positions line up with the original. */
function lowerSameLength(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  return Array.from(text, (character) => {
    const small = character.toLowerCase();
    return small.length === character.length ? small : character;
  }).join("");
}

/** The number a written amount stands for ("1,20,000", "70.000", "2,5", "1'234.50"), or null. */
function numberValue(written: string): number | null {
  const plain = written.replace(SEPARATORS, "");
  const dots = plain.split(".").length - 1;
  const commas = plain.split(",").length - 1;
  let digits: string;

  if (dots > 0 && commas > 0) {
    const decimal = plain.lastIndexOf(".") > plain.lastIndexOf(",") ? "." : ",";
    const grouping = decimal === "." ? "," : ".";
    digits = plain.split(grouping).join("").replace(decimal, ".");
  } else if (commas > 0) {
    digits =
      commas >= 2 || /,\d{3}$/.test(plain) ? plain.replace(/,/g, "") : plain.replace(",", ".");
  } else if (dots >= 2) {
    const groups = plain.split(".");
    if (groups.slice(1).some((group) => group.length !== 3)) return null;
    digits = groups.join("");
  } else if (dots === 1) {
    digits = /\.\d{3}$/.test(plain) ? plain.replace(".", "") : plain;
  } else {
    digits = plain;
  }

  const value = Number(digits);
  return Number.isFinite(value) ? value : null;
}

interface Amount {
  /** Where the digits start. */
  start: number;
  /** Where the amount ends, after its scale word when it has one. */
  end: number;
  /** The value, scale included. */
  value: number;
  /** The amount as written, before any scale. */
  written: number;
  multiplier: number;
  /** The scale word, folded, when there is one. */
  scale?: string;
}

interface Occurrence {
  start: number;
  end: number;
  codes: readonly string[];
  primary?: string;
}

interface Reading {
  amounts: Amount[];
  occurrences: Occurrence[];
}

/**
 * Whether the text as written is the mark: as Intl writes it, or in all capitals. Marks people
 * write in any case (CURRENCY_MARK_EXTRAS) have no spellings and match in any case.
 */
function writtenAsMark(mark: Mark, written: string): boolean {
  return !mark.spellings || mark.spellings.includes(written) || written === written.toUpperCase();
}

/**
 * Whether a number that follows a letter is part of a word ("EC2", "Q3") rather than an amount
 * after a mark or a currency code: "R600", "Rs30", "RM8000" and "USD120k" are amounts.
 */
function insideWord(t: string, start: number, marks: Map<string, Mark>): boolean {
  const code = ISO_CODE_AT_END.exec(t.slice(Math.max(0, start - 4), start))?.[1];
  if (code !== undefined && isCurrencyCode(code)) return false;
  const run = /\p{L}+$/u.exec(t.slice(0, start));
  if (!run) return false;
  const letters = Array.from(run[0]).slice(-4);
  if (letters[letters.length - 1] === "R") return false;
  for (let size = 2; size <= letters.length; size++) {
    const written = letters.slice(-size).join("");
    const mark = marks.get(written.toLowerCase());
    if (mark?.lettersOnly && writtenAsMark(mark, written)) return false;
  }
  return true;
}

/** Whether the "." right before an amount ends a mark written with its dot: "Rs.30,000", "Fr.120'000". */
function followsDottedMark(t: string, start: number, { marks, longestMark }: Tables): boolean {
  const lower = lowerSameLength(t.slice(0, start));
  for (let size = 2; size <= Math.min(longestMark, start); size++) {
    const mark = marks.get(lower.slice(start - size, start));
    if (!mark?.lettersOnly || !t.slice(start - size, start).endsWith(".")) continue;
    if (!writtenAsMark(mark, t.slice(start - size, start))) continue;
    if (!LETTER.test(t.charAt(start - size - 1))) return true;
  }
  return false;
}

function readAmounts(t: string, tab: Tables): Amount[] {
  const { marks, scales } = tab;
  const amounts: Amount[] = [];
  for (const match of t.matchAll(AMOUNT)) {
    const start = match.index;
    const numberEnd = start + match[0].length;
    const after = t.slice(numberEnd);
    if (/^\s?%/.test(after)) continue;
    if (t.charAt(start - 1) === "." && !followsDottedMark(t, start, tab)) continue;
    if (LETTER.test(t.charAt(start - 1)) && insideWord(t, start, marks)) continue;

    const written = numberValue(match[0]);
    if (written === null) continue;

    let end = numberEnd;
    let multiplier = 1;
    let scale: string | undefined;
    const word = SCALE_WORD.exec(after);
    if (word) {
      const folded = foldText(word[1] ?? "");
      const found = scales.get(folded);
      if (found !== undefined) {
        multiplier = found;
        scale = folded;
        end = numberEnd + word[0].length;
      }
    }

    // Rounding to 15 digits drops the float noise a scale adds (1.15 × 1e5). An unscaled amount is
    // exact already, and rounding would change a 16-digit one.
    const value = multiplier === 1 ? written : Number((written * multiplier).toPrecision(15));
    if (!Number.isFinite(value) || value > Number.MAX_SAFE_INTEGER) continue;
    amounts.push({ start, end, value, written, multiplier, ...(scale ? { scale } : {}) });
  }
  return amounts;
}

function readOccurrences(t: string, amounts: readonly Amount[], tab: Tables): Occurrence[] {
  const found: Occurrence[] = [];

  for (const match of t.matchAll(ISO_CODE)) {
    if (isCurrencyCode(match[0])) {
      found.push({ start: match.index, end: match.index + 3, codes: [match[0]] });
    }
  }

  const lower = lowerSameLength(t);
  const starts = new Set(amounts.map((amount) => amount.start));
  const ends = new Set(amounts.map((amount) => amount.end));
  const directlyBeforeAmount = (end: number): boolean =>
    starts.has(end) || (t.charAt(end) === " " && starts.has(end + 1));
  const directlyAfterAmount = (start: number): boolean =>
    ends.has(start) || (t.charAt(start - 1) === " " && ends.has(start - 1));

  const markAt = (index: number): Occurrence | null => {
    for (let size = Math.min(tab.longestMark, lower.length - index); size >= 1; size--) {
      const mark = tab.marks.get(lower.slice(index, index + size));
      if (!mark) continue;
      const end = index + size;
      if (mark.lettersOnly) {
        if (!writtenAsMark(mark, t.slice(index, end))) continue;
        if (LETTER.test(t.charAt(index - 1)) || LETTER.test(t.charAt(end))) continue;
        if (amounts.some((amount) => index < amount.end && end > amount.start)) continue;
        if (size === 1) {
          if (t.charAt(index) !== "R" || !directlyBeforeAmount(end)) continue;
        } else if (!directlyBeforeAmount(end) && !directlyAfterAmount(index)) {
          continue;
        }
      }
      return {
        start: index,
        end,
        codes: mark.codes,
        ...(mark.primary ? { primary: mark.primary } : {}),
      };
    }
    return null;
  };

  for (let index = 0; index < lower.length; ) {
    const occurrence = markAt(index);
    if (occurrence) {
      found.push(occurrence);
      index = occurrence.end;
    } else {
      index++;
    }
  }

  // Earliest first; an occurrence inside one already kept is dropped.
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Occurrence[] = [];
  let reached = 0;
  for (const occurrence of found) {
    if (occurrence.start < reached) continue;
    kept.push(occurrence);
    reached = occurrence.end;
  }
  return kept;
}

/** Steps shared by parseSalary and mentionsMoney: the amounts in the text and every currency mark. */
function readMoney(t: string): Reading {
  if (!/\d/.test(t)) return { amounts: [], occurrences: [] };
  const tab = getTables();
  const amounts = readAmounts(t, tab);
  if (amounts.length === 0) return { amounts, occurrences: [] };
  return { amounts, occurrences: readOccurrences(t, amounts, tab) };
}

function prepare(text: string): string {
  return text.normalize("NFKC").slice(0, MAX_TEXT_LENGTH);
}

/** The earliest mark decides: its only code, else the default or the mark's own code. */
function pickCurrency(
  occurrences: readonly Occurrence[],
  defaultCurrency: string | null | undefined,
): string | undefined {
  const fallback = isCurrencyCode(defaultCurrency) ? defaultCurrency : undefined;
  const first = occurrences[0];
  if (!first) return fallback;
  if (first.codes.length === 1) return first.codes[0];
  if (fallback !== undefined && first.codes.includes(fallback)) return fallback;
  return first.primary;
}

/**
 * Whether an up-to word ("up to", "bis zu") comes right before the amount: nothing but spaces,
 * currency marks or a capital ISO code stands between them.
 */
function followsUpTo(
  t: string,
  amount: Amount,
  occurrences: readonly Occurrence[],
  upToLast: RegExp,
): boolean {
  let end = amount.start;
  for (;;) {
    while (end > 0 && /\s/.test(t.charAt(end - 1))) end--;
    const mark = occurrences.find((occurrence) => occurrence.end === end);
    if (!mark) break;
    end = mark.start;
  }
  return upToLast.test(foldText(t.slice(0, end)));
}

/** Whether the text between two amounts, marks and ISO codes aside, is a word for "to". */
function joinsAsRange(
  t: string,
  first: Amount,
  second: Amount,
  occurrences: readonly Occurrence[],
  ranges: ReadonlySet<string>,
): boolean {
  let between = "";
  let position = first.end;
  for (const occurrence of occurrences) {
    if (occurrence.start < position || occurrence.end > second.start) continue;
    between += t.slice(position, occurrence.start);
    position = occurrence.end;
  }
  between += t.slice(position, second.start);
  return ranges.has(foldText(between));
}

/** Amounts, currency and period from salary text in any common style; null when it has no amount. */
export function parseSalary(text: string, defaultCurrency?: string | null): Salary | null {
  if (typeof text !== "string") return null;
  const t = prepare(text);
  const { amounts, occurrences } = readMoney(t);
  const first = amounts[0];
  if (!first) return null;

  const tab = getTables();
  let min: number | undefined;
  let max: number | undefined;

  const second = amounts[1];
  if (second && joinsAsRange(t, first, second, occurrences, tab.ranges)) {
    // "60-70k" and "30 to 40 lakh": the scale written after the second amount is meant for both.
    const low =
      first.scale === undefined && second.scale !== undefined && first.written < 1000
        ? Number((first.written * second.multiplier).toPrecision(15))
        : first.value;
    min = Math.min(low, second.value);
    max = Math.max(low, second.value);
  } else if (followsUpTo(t, first, occurrences, tab.upToLast)) {
    max = first.value;
  } else {
    min = first.value;
  }

  const salary: Salary = {};
  if (min !== undefined) salary.min = min;
  if (max !== undefined) salary.max = max;

  const currency = pickCurrency(occurrences, defaultCurrency);
  if (currency !== undefined) salary.currency = currency;

  let period: PayPeriod | undefined;
  if (amounts.some((amount) => amount.scale === "lpa")) {
    period = "year";
  } else {
    const written = tab.periodPattern.exec(foldText(t));
    if (written) period = tab.periodOf.get(written[0]);
  }
  if (period !== undefined) salary.period = period;
  return salary;
}

let formatters: Map<string, Intl.NumberFormat> | undefined;

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  formatters ??= new Map();
  const key = `${locale}|${options.style ?? ""}|${options.currency ?? ""}|${options.minimumFractionDigits ?? ""}|${options.maximumFractionDigits ?? ""}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    formatters.set(key, format);
  }
  return format;
}

/** The number alone, grouped the country's way: "30,00,000" for (3000000, "IN"). */
export function formatAmount(amount: number, cc: string | null | undefined): string {
  // The country's currency pattern groups the way its money is written ("70,000" in Germany,
  // where the plain decimal pattern says "70.000"). The currency and the space beside it go.
  const parts = numberFormat(moneyLocale(cc), {
    style: "currency",
    currency: currencyForCountry(cc) ?? "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).formatToParts(amount);
  return parts
    .filter(
      (part, index) =>
        part.type !== "currency" &&
        !(
          part.type === "literal" &&
          (parts[index - 1]?.type === "currency" || parts[index + 1]?.type === "currency")
        ),
    )
    .map((part) => part.value)
    .join("");
}

/** "₹30,00,000" for (3000000, "INR", "IN"); whole amounts without decimals. */
export function formatMoney(
  amount: number,
  currency: string,
  cc: string | null | undefined,
): string {
  const digits = Number.isInteger(amount) ? 0 : 2;
  try {
    return numberFormat(moneyLocale(cc), {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return `${formatAmount(amount, cc)} ${currency}`.trim();
  }
}

/** "₹30,00,000–₹40,00,000 a year", "up to $200,000 a year"; "" without amounts. */
export function formatSalary(salary: Salary, cc: string | null | undefined): string {
  const write = (amount: number): string =>
    salary.currency ? formatMoney(amount, salary.currency, cc) : formatAmount(amount, cc);
  const { min, max, period } = salary;

  let text: string;
  if (min !== undefined && max !== undefined) text = `${write(min)}–${write(max)}`;
  else if (min !== undefined) text = write(min);
  else if (max !== undefined) text = `up to ${write(max)}`;
  else return "";

  return period !== undefined && Object.hasOwn(PAY_PERIOD_LABELS, period)
    ? `${text} ${PAY_PERIOD_LABELS[period]}`
    : text;
}

/** Whether a line states an amount of money: a digit plus a currency mark or code, or a lakh/crore scale. */
export function mentionsMoney(text: string): boolean {
  if (typeof text !== "string") return false;
  const { amounts, occurrences } = readMoney(prepare(text));
  if (amounts.length === 0) return false;
  return (
    occurrences.length > 0 ||
    amounts.some(
      (amount) => amount.scale !== undefined && INDIAN_SCALE_WORDS.includes(amount.scale),
    )
  );
}
