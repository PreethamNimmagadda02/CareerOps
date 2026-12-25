/**
 * Salary text in, structured salary out; money written the way the user's country writes it.
 * Pure: client components import this file. The app never converts between currencies.
 * Nothing is built at import: the currency marks, scale words and patterns are built on first use.
 */
import { escapeRegExp, foldText, unicodeWordPattern } from "./geo/fold.js";
import {
  CURRENCY_CODE_WORDS,
  CURRENCY_MARK_EXTRA_PRIMARY,
  CURRENCY_MARK_EXTRAS,
  currencyForCountry,
  isCurrencyCode,
  moneyLocale,
} from "./geo/locale-data.js";
import {
  CJK_NUMBER_LETTERS,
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
 * Thousands words from languages that group digits with dots ("1.500 mil" in Spanish, "1.500 Tsd."
 * in German), so one dot before them stays a grouping mark. Before any other scale it is a decimal
 * point: "$1.250M" is 1.25 million.
 */
const DOT_GROUPED_SCALES: ReadonlySet<string> = new Set(["mil", "tsd"]);

/**
 * A written number: digits, with ".", ",", apostrophes or a three-digit space group between runs.
 * A "." before it is let through here; readAmounts keeps only the one that ends a mark ("Rs.30,000").
 * Only readAmounts uses it, through exec, and it sets lastIndex itself.
 */
const AMOUNT = /(?<![\p{N},'’])\d+(?:(?:[.,'’]|[ \u00a0\u202f\u2009](?=\d{3}(?!\d)))\d+)*/gu;
/** A space AMOUNT allows between three-digit groups. */
const GROUP_SPACE = /[ \u00a0\u202f\u2009]/;
/** A ".", "," or apostrophe before exactly three digits: a grouping mark ("100,000"). */
const GROUPING_MARK = /[.,'’](?=\d{3}(?!\d))/;
/**
 * The word right after a number, or after its "+" ("25+ LPA"): "k", "lakh", "Mio.". It ends where
 * the script changes, so the "K" of "15K以上" is one; the scales in other scripts are single
 * letters, which Tables.cjkScale reads.
 */
const SCALE_WORD = /^\+?\s?(\p{Script=Latin}+)(\.)?(?![\p{Script=Latin}\p{N}])/u;
/** The "/-" that ends a price in India ("₹50,000/-"), unless another amount follows it. */
const PRICE_END = /^\s?\/\p{Pd}(?!\s?[\p{Sc}\p{N}])/u;
/** Three capitals; a digit may follow, so "USD120k" and "SGD8k" read. */
const ISO_CODE = /(?<![\p{L}\p{N}])[A-Z]{3}(?!\p{L})/gu;
/** The three capitals that end a text, with nothing letter-like before them. */
const ISO_CODE_AT_END = /(?:^|[^\p{L}\p{N}])([A-Z]{3})$/u;
const LETTER = /\p{L}/u;
const LETTERS_AND_DOTS = /^[\p{L}.]+$/u;
const SEPARATORS = /[ \u00a0\u202f\u2009'’]/g;
/** One Han, kana or Hangul letter: Japanese, Chinese and Korean write numbers against their words. */
const CJK_LETTER = /^(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]$/u;
/** The Han, kana or Hangul letters a text starts with, after at most one space. */
const CJK_LETTERS_FIRST =
  /^\s?(?:(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}])+/u;
/** One letter of a script that writes a number straight after a word ("年収600万円"), Thai too. */
const UNSPACED_LETTER =
  /^(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}]$/u;
/** What may stand between a currency code and its mark: "CAD $120,000", "Salary (CAD): $120,000". */
const CODE_TO_MARK = /^[\s:()[\]]{0,4}$/;
/** A letter or digit at a word's edge: that edge needs a fence. */
const WORD_EDGE = /^[\p{L}\p{N}]$/u;

interface Mark {
  /** Every currency this mark can stand for, most likely first. */
  codes: string[];
  /** The currency the mark means by itself ("$" → USD), when Intl names one. */
  primary?: string;
  /** Made of letters (and dots) only, so it needs more evidence than a symbol does. */
  lettersOnly: boolean;
  /**
   * One Han or Hangul letter ("円", "元", "원"): it counts only straight after an amount, and the
   * letters around it don't matter, since those languages write it against the number and words.
   */
  cjk: boolean;
  /**
   * Letters, a space and a symbol ("AU $", "Cdn $"): in "Bureau $5" or French "au $5" it is no mark,
   * so the letters are a word of their own and have their capital.
   */
  twoWords: boolean;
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
  /** A one-character Han or Hangul scale right after a number: "万" in "500万円". */
  cjkScale: RegExp;
  ranges: Set<string>;
  /** A Han or kana range word that starts a text and leads to another number ("到30万"). */
  cjkRangeNext: RegExp;
  /** A Han or kana range word after nothing but the first number's own letters ("千元到"). */
  cjkRangeGap: RegExp;
  /** A word that closes a range, at the start of a text ("まで"). */
  rangeEnd: RegExp;
  /** The name of a retirement plan at the start of a text ("401(k)"). */
  retirementPlan: RegExp;
  /** "and" words that join a range after a "between" word. */
  betweenAnd: Set<string>;
  /** A "between" word that ends the text it is tested on. */
  betweenLast: RegExp;
  /** Any period word at the start of folded text, after spaces or a "+"; the word is group 1. */
  periodRightAfter: RegExp;
  /** A word that counts only right after an amount, after a slash (group 1) or in brackets (2). */
  periodSetOff: RegExp;
  /** Every word that counts only right after an amount, wherever it is. */
  periodOnlyAfter: RegExp;
  /** A period word anywhere, leaving out the ones that count only right after an amount. */
  periodAnywhere: RegExp;
  periodOf: Map<string, PayPeriod>;
  /** An up-to word that ends the text it is tested on. */
  upToLast: RegExp;
  codeWords: Set<string>;
}

let tables: Tables | undefined;

/** The currency marks Intl writes in English, merged with the extras people also write. */
function buildMarks(): Map<string, Mark> {
  const marks = new Map<string, Mark>();
  const blank = (key: string): Mark => ({
    codes: [],
    lettersOnly: LETTERS_AND_DOTS.test(key),
    cjk: CJK_LETTER.test(key),
    twoWords: / \p{Sc}$/u.test(key),
  });
  const add = (mark: string, code: string, primary: boolean) => {
    const key = LETTER.test(mark) ? mark.toLowerCase() : mark;
    const entry = marks.get(key) ?? blank(key);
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
      // "E£" and "L£": in Egypt and Lebanon a bare "£" is that pound too.
      if (/^\p{L}+£$/u.test(mark)) add("£", code, false);
    }
  }

  // The extras tables are plain objects, so they are only ever read through entries and hasOwn.
  for (const [key, codes] of Object.entries(CURRENCY_MARK_EXTRAS)) {
    const entry = marks.get(key) ?? blank(key);
    entry.codes = [...codes, ...entry.codes.filter((code) => !codes.includes(code))];
    if (Object.hasOwn(CURRENCY_MARK_EXTRA_PRIMARY, key)) {
      entry.primary ??= CURRENCY_MARK_EXTRA_PRIMARY[key];
    }
    delete entry.spellings;
    marks.set(key, entry);
  }
  return marks;
}

/**
 * The period words as one alternation: grouped by which ends need a word fence ("/yr" needs none
 * before it, "p.a." none after it), longest first within a group, with one fence pair around each
 * group, since a fence on every word makes a pattern slow to compile. A word could hide a longer
 * one from another group only if the longer one were the shorter plus symbols ("pa", "pa."); the
 * table has no such pair, and tests/money.test.ts reads every word on its own.
 */
function periodAlternation(words: readonly string[]): string {
  const groups = new Map<string, string[]>();
  for (const word of words) {
    const characters = Array.from(word);
    const before = WORD_EDGE.test(characters[0] ?? "") ? "(?<![\\p{L}\\p{N}])" : "";
    const after = WORD_EDGE.test(characters[characters.length - 1] ?? "")
      ? "(?![\\p{L}\\p{N}])"
      : "";
    const key = `${before}\n${after}`;
    groups.set(key, [...(groups.get(key) ?? []), word]);
  }
  return [...groups]
    .map(([key, group]) => {
      const [before, after] = key.split("\n");
      const longestFirst = [...group].sort((a, b) => b.length - a.length).map(escapeRegExp);
      return `${before}(?:${longestFirst.join("|")})${after}`;
    })
    .join("|");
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
  const cjkScales = [...scales.keys()].filter((word) => CJK_LETTER.test(word));
  const cjkMarks = [...marks].filter(([, mark]) => mark.cjk).map(([key]) => key);
  const numberLetters = [...CJK_NUMBER_LETTERS, ...cjkScales, ...cjkMarks].join("");
  const ranges = PAY_RANGE_WORDS.map(foldText);
  const cjkRange = ranges
    .filter((word) => Array.from(word).every((character) => CJK_LETTER.test(character)))
    .join("|");

  const periodOf = new Map<string, PayPeriod>();
  for (const period of PAY_PERIODS) {
    for (const word of PAY_PERIOD_WORDS[period]) {
      const folded = foldText(word);
      if (folded !== "" && !periodOf.has(folded)) periodOf.set(folded, period);
    }
  }
  const periodWords = [...periodOf.keys()];
  const rightAfterOnly = new Set(PAY_PERIOD_RIGHT_AFTER_WORDS.map(foldText));
  const onlyAfter = periodAlternation([...rightAfterOnly]);

  tables = {
    marks,
    longestMark,
    scales,
    cjkScale: new RegExp(`^\\+?\\s?([${cjkScales.join("")}])`, "u"),
    ranges: new Set(ranges),
    cjkRangeNext: new RegExp(`^(?:${cjkRange})[\\s\\p{Sc}]*(?:[A-Z]{3}\\s?)?\\p{N}`, "u"),
    cjkRangeGap: new RegExp(`^[\\s${numberLetters}]*(?:${cjkRange})\\s?$`, "u"),
    rangeEnd: new RegExp(`^(?:${PAY_RANGE_END_WORDS.map(escapeRegExp).join("|")})`, "u"),
    retirementPlan: new RegExp(
      `^(?:${RETIREMENT_PLAN_NAMES.map((name) => escapeRegExp(name).replace("\\(", "\\s?\\(")).join("|")})(?![\\p{L}\\p{N}])`,
      "iu",
    ),
    betweenAnd: new Set(PAY_BETWEEN_AND_WORDS.map(foldText)),
    betweenLast: new RegExp(`(?:${unicodeWordPattern(PAY_BETWEEN_WORDS).source})$`, "u"),
    periodRightAfter: new RegExp(`^[+\\s]*(${periodAlternation(periodWords)})`, "u"),
    periodSetOff: new RegExp(`^(?:\\/\\s?(${onlyAfter})|[([]\\s?(${onlyAfter})\\s?[)\\]])`, "u"),
    periodOnlyAfter: new RegExp(onlyAfter, "gu"),
    periodAnywhere: new RegExp(
      periodAlternation(periodWords.filter((word) => !rightAfterOnly.has(word))),
      "u",
    ),
    periodOf,
    upToLast: new RegExp(`(?:${unicodeWordPattern(PAY_UP_TO_WORDS).source})$`, "u"),
    codeWords: new Set(CURRENCY_CODE_WORDS),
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

/**
 * The number a written amount stands for ("1,20,000", "70.000", "2,5", "1'234.50"), or null.
 * One "." before exactly three digits is grouping ("70.000"), unless `scaled`: then it is a
 * decimal point, so "$1.250M" is 1.25 million, not 1,250 million. In a number that comes here with
 * space groups, one "." or "," is a decimal point too: "1 000,000" is the way three-decimal money
 * writes 1,000. ("1 250,500" never does: strayNumberEnd takes the "1 " for a stray number.)
 */
function numberValue(written: string, scaled: boolean): number | null {
  const plain = written.replace(SEPARATORS, "");
  const dots = plain.split(".").length - 1;
  const commas = plain.split(",").length - 1;
  const spaced = GROUP_SPACE.test(written);
  let digits: string;

  if (dots > 0 && commas > 0) {
    const decimal = plain.lastIndexOf(".") > plain.lastIndexOf(",") ? "." : ",";
    const grouping = decimal === "." ? "," : ".";
    digits = plain.split(grouping).join("").replace(decimal, ".");
  } else if (commas > 0) {
    digits =
      commas >= 2 || (!spaced && /,\d{3}$/.test(plain))
        ? plain.replace(/,/g, "")
        : plain.replace(",", ".");
  } else if (dots >= 2) {
    const groups = plain.split(".");
    if (groups.slice(1).some((group) => group.length !== 3)) return null;
    digits = groups.join("");
  } else if (dots === 1) {
    digits = !scaled && !spaced && /\.\d{3}$/.test(plain) ? plain.replace(".", "") : plain;
  } else {
    digits = plain;
  }

  const value = Number(digits);
  return Number.isFinite(value) ? value : null;
}

export interface Amount {
  /** Where the digits start. */
  start: number;
  /** Where the amount ends, after its scale word and "/-" when it has them. */
  end: number;
  /** The value, scale included. */
  value: number;
  /** The amount as written, before any scale. */
  written: number;
  multiplier: number;
  /** The scale word, folded, when there is one. */
  scale?: string;
  /** Written like a retirement plan's name ("401k"): an amount only as one end of a range. */
  planName?: boolean;
}

/** A number in the text, with its amount unless it is a count or one this doesn't read. */
interface NumberRead {
  start: number;
  /** Where the number ends, after its scale word when it has one. */
  end: number;
  amount?: Amount;
}

interface Occurrence {
  start: number;
  end: number;
  codes: readonly string[];
  primary?: string;
  /** A capital ISO code ("CAD"), not a symbol or a mark. */
  iso: boolean;
}

interface Reading {
  amounts: Amount[];
  occurrences: Occurrence[];
  /** The marks and codes next to each amount (marksNextTo); amounts with none are left out. */
  next: Map<Amount, Occurrence[]>;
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
 * after a mark or a currency code: "R600", "Rs30", "RM8000" and "USD120k" are amounts. So is a
 * number after a Han, kana, Hangul or Thai letter ("年収600万円"): those scripts often write a
 * number straight after a word.
 */
function insideWord(t: string, start: number, marks: Map<string, Mark>): boolean {
  if (UNSPACED_LETTER.test(Array.from(t.slice(Math.max(0, start - 2), start)).pop() ?? "")) {
    return false;
  }
  const code = ISO_CODE_AT_END.exec(t.slice(Math.max(0, start - 4), start))?.[1];
  if (code !== undefined && isCurrencyCode(code)) return false;
  // Eight units hold the last four letters, all that is looked at below, in any script.
  const run = /\p{L}+$/u.exec(t.slice(Math.max(0, start - 8), start));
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

/**
 * When AMOUNT joined a stray number to the amount after it across a space, where in `written`
 * that amount starts; else 0. A number that is part of a word ("L5", "E6") never reaches across
 * a space, and a space group never comes before a ",", "." or apostrophe group: "Grade 7 100,000"
 * is 7 and 100,000, while "1 000 000" and "1 000,50" are one number each. So is "1 000,000": no
 * amount starts with a "000" group.
 */
function strayNumberEnd(
  t: string,
  start: number,
  written: string,
  marks: Map<string, Mark>,
): number {
  const space = written.search(GROUP_SPACE);
  if (space === -1) return 0;
  let cut = space + 1;
  if (!LETTER.test(t.charAt(start - 1)) || !insideWord(t, start, marks)) {
    const grouping = written.search(GROUPING_MARK);
    if (grouping < space) return 0;
    cut = grouping;
    while (!GROUP_SPACE.test(written.charAt(cut - 1))) cut--;
  }
  return written.charAt(cut) === "0" ? 0 : cut;
}

/** Whether the amount ends in a Han or Hangul scale ("500万", "5000만"). */
const hasCjkScale = (amount: Amount | undefined): boolean =>
  amount?.scale !== undefined && CJK_LETTER.test(amount.scale);

/**
 * Whether only a range word stands between two numbers, currency symbols and the letters of the
 * first one's scale or currency aside: "20-30万人民币", "8千-1.2万", "$5000-$8000美元".
 */
function rangeBetween(t: string, first: NumberRead, second: NumberRead, tab: Tables): boolean {
  const between = t.slice(first.end, second.start).replace(/\p{Sc}/gu, "");
  // "4月から30万円" is "from April": 到 and から join numbers only, not a date and an amount.
  if (tab.cjkRangeGap.test(between)) return true;
  return tab.ranges.has(foldText(between.replace(CJK_LETTERS_FIRST, "")));
}

/** Whether a retirement plan's name starts here ("401(k)"). After a currency it is an amount. */
function isRetirementPlan(t: string, start: number, tab: Tables): boolean {
  if (!tab.retirementPlan.test(t.slice(start, start + 8))) return false;
  const before = t.slice(0, start).trimEnd();
  return !/\p{Sc}$/u.test(before) && !isCurrencyCode(ISO_CODE_AT_END.exec(before)?.[1]);
}

function readAmounts(t: string, tab: Tables): Amount[] {
  const { marks, scales } = tab;
  const numbers: NumberRead[] = [];
  AMOUNT.lastIndex = 0;
  for (let match = AMOUNT.exec(t); match !== null; match = AMOUNT.exec(t)) {
    const start = match.index;
    const stray = strayNumberEnd(t, start, match[0], marks);
    if (stray > 0) {
      // The stray number ("Grade 7", "L5") is no amount; read again from the one after it.
      AMOUNT.lastIndex = start + stray;
      continue;
    }
    const numberEnd = start + match[0].length;
    const after = t.slice(numberEnd);
    if (/^\s?%/.test(after)) continue;
    if (t.charAt(start - 1) === "." && !followsDottedMark(t, start, tab)) continue;
    if (LETTER.test(t.charAt(start - 1)) && insideWord(t, start, marks)) continue;

    let end = numberEnd;
    let multiplier = 1;
    let scale: string | undefined;
    const word = tab.cjkScale.exec(after) ?? SCALE_WORD.exec(after);
    if (word) {
      const folded = foldText(word[1] ?? "");
      const found = scales.get(folded);
      if (found !== undefined) {
        multiplier = found;
        scale = folded;
        end = numberEnd + word[0].length;
      }
    }

    // "401(k)" and "403b" are always the plan. "401k" may end a range: readMoney decides.
    const planName = isRetirementPlan(t, start, tab);
    if (planName && scale !== "k") continue;

    // A Han, kana or Hangul letter straight after the amount that is no scale or currency mark
    // makes it a count ("3年", "2名") or a number this doesn't read ("500千円"): no amount. After
    // "K" it is just the next word ("15K以上"), and 到, から or まで may belong to a range.
    const previous = numbers[numbers.length - 1];
    const rest = t.slice(end);
    const inRange =
      tab.cjkRangeNext.test(rest) ||
      (previous?.amount !== undefined &&
        tab.rangeEnd.test(rest) &&
        rangeBetween(t, previous, { start, end }, tab));
    const next = String.fromCodePoint(t.codePointAt(end) ?? 0x20);
    const unread = CJK_LETTER.test(next) && !marks.get(next)?.cjk && scale !== "k" && !inRange;

    // "1億2千万円", "1万5000元": a number written in parts, which this doesn't add up. Neither
    // part is read. After a space, a count is no part of it: "月給30万 5日勤務" is 300,000.
    if (previous && hasCjkScale(previous.amount)) {
      const gap = t.slice(previous.end, start);
      if (gap === "" || (/^\s$/.test(gap) && (!unread || CJK_NUMBER_LETTERS.includes(next)))) {
        delete previous.amount;
        numbers.push({ start, end });
        continue;
      }
    }
    if (unread) {
      numbers.push({ start, end });
      continue;
    }

    const written = numberValue(match[0], scale !== undefined && !DOT_GROUPED_SCALES.has(scale));
    if (written === null) continue;

    // Rounding to 15 digits drops the float noise a scale adds (1.15 × 1e5). An unscaled amount is
    // exact already, and rounding would change a 16-digit one.
    const value = multiplier === 1 ? written : Number((written * multiplier).toPrecision(15));
    if (!Number.isFinite(value) || value > Number.MAX_SAFE_INTEGER) continue;
    end += PRICE_END.exec(t.slice(end))?.[0].length ?? 0;
    const amount: Amount = { start, end, value, written, multiplier };
    if (scale !== undefined) amount.scale = scale;
    if (planName) amount.planName = true;
    numbers.push({ start, end, amount });
  }

  // Half a range would read as the whole salary, so when one end isn't read, neither is.
  numbers.forEach((second, index) => {
    const first = numbers[index - 1];
    if (!first || !first.amount === !second.amount) return;
    if (!rangeBetween(t, first, second, tab)) return;
    delete first.amount;
    delete second.amount;
  });
  return numbers.flatMap(({ amount }) => amount ?? []);
}

function readOccurrences(t: string, amounts: readonly Amount[], tab: Tables): Occurrence[] {
  const found: Occurrence[] = [];

  for (const match of t.matchAll(ISO_CODE)) {
    const end = match.index + 3;
    // Before a symbol, a mark that means one currency works like its code: "RMB ¥20,000".
    const mark = /^\s?\p{Sc}/u.test(t.slice(end, end + 2)) && tab.marks.get(match[0].toLowerCase());
    const code = mark && mark.codes.length === 1 && !mark.spellings ? mark.codes[0] : match[0];
    if (isCurrencyCode(code)) {
      found.push({ start: match.index, end, codes: [code], iso: true });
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
      if (mark.cjk) {
        if (!directlyAfterAmount(index)) continue;
      } else if (mark.lettersOnly) {
        if (!writtenAsMark(mark, t.slice(index, end))) continue;
        if (LETTER.test(t.charAt(index - 1)) || LETTER.test(t.charAt(end))) continue;
        if (amounts.some((amount) => index < amount.end && end > amount.start)) continue;
        if (size === 1) {
          if (t.charAt(index) !== "R" || !directlyBeforeAmount(end)) continue;
        } else if (!directlyBeforeAmount(end) && !directlyAfterAmount(index)) {
          continue;
        }
      } else if (mark.twoWords) {
        const letters = t.slice(index, end - 2);
        if (LETTER.test(t.charAt(index - 1)) || !/^\p{Lu}/u.test(letters)) continue;
        // French "au" is also "to": "JUSQU'AU $120K", "$100K AU $120K".
        if (tab.ranges.has(letters.toLowerCase())) {
          if (letters !== letters.toUpperCase() || /['’]/.test(t.charAt(index - 1))) continue;
          if (directlyAfterAmount(index) && directlyBeforeAmount(end)) continue;
        }
      }
      return {
        start: index,
        end,
        codes: mark.codes,
        ...(mark.primary ? { primary: mark.primary } : {}),
        iso: false,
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

/**
 * The marks and codes next to each amount: touching it, or one space away, before or after it. A
 * code beside a mark that is next to an amount, and that the mark can stand for, is next to that
 * amount too ("CAD $120,000", "120 000 $ CAD"), unless it is also a word ("WORLD CUP $500").
 * Brackets right around a code don't separate it from the amount: "$120,000 (CAD)".
 */
function marksNextTo(
  t: string,
  amounts: readonly Amount[],
  occurrences: readonly Occurrence[],
  codeWords: ReadonlySet<string>,
): Map<Amount, Occurrence[]> {
  const byStart = new Map(amounts.map((amount) => [amount.start, amount]));
  const byEnd = new Map(amounts.map((amount) => [amount.end, amount]));
  const beside = (occurrence: Occurrence): Amount[] => {
    let { start, end } = occurrence;
    if (
      occurrence.iso &&
      !codeWords.has(occurrence.codes[0] ?? "") &&
      /[([]/.test(t.charAt(start - 1)) &&
      /[)\]]/.test(t.charAt(end))
    ) {
      start--;
      end++;
    }
    return [
      byStart.get(end) ?? (t.charAt(end) === " " ? byStart.get(end + 1) : undefined),
      byEnd.get(start) ?? (t.charAt(start - 1) === " " ? byEnd.get(start - 1) : undefined),
    ].filter((amount) => amount !== undefined);
  };

  const next = new Map<Amount, Occurrence[]>();
  const add = (amount: Amount, occurrence: Occurrence) => {
    next.set(amount, [...(next.get(amount) ?? []), occurrence]);
  };
  occurrences.forEach((occurrence, index) => {
    const near = beside(occurrence);
    for (const amount of near) add(amount, occurrence);
    if (occurrence.iso || near.length === 0) return;
    for (const code of [occurrences[index - 1], occurrences[index + 1]]) {
      const named = code?.iso ? code.codes[0] : undefined;
      if (!code || named === undefined || codeWords.has(named)) continue;
      if (!occurrence.codes.includes(named) || beside(code).length > 0) continue;
      const [left, right] = code.start < occurrence.start ? [code, occurrence] : [occurrence, code];
      if (!CODE_TO_MARK.test(t.slice(left.end, right.start))) continue;
      for (const amount of near) add(amount, code);
    }
  });
  return next;
}

/**
 * ISO codes that are also English words ("ALL 50 states", "Senior PHP developer") count only next
 * to an amount, and only while no amount has another mark or code next to it. When one does, they
 * give way, and so do the amounts only they marked: "ALL 50 states, $100k" is $100k.
 */
function dropCodeWords(t: string, reading: Reading, codeWords: ReadonlySet<string>): Reading {
  const { amounts, occurrences, next } = reading;
  const isCodeWord = (occurrence: Occurrence) =>
    occurrence.iso && codeWords.has(occurrence.codes[0] ?? "");
  if (!occurrences.some(isCodeWord)) return reading;

  const marked = (amount: Amount) => next.get(amount)?.some((o) => !isCodeWord(o)) ?? false;
  const keptAmounts = amounts.some(marked)
    ? amounts.filter((amount) => marked(amount) || !next.has(amount))
    : amounts;
  const nextToKept = new Set(keptAmounts.flatMap((amount) => next.get(amount) ?? []));
  const keptOccurrences = occurrences.filter((o) => !isCodeWord(o) || nextToKept.has(o));
  return {
    amounts: keptAmounts,
    occurrences: keptOccurrences,
    next: marksNextTo(t, keptAmounts, keptOccurrences, codeWords),
  };
}

/**
 * Whether the "401k" at `index` is an amount: one end of a range ("401k-450k", "380k - 401k"). A
 * spaced dash also separates the items of a list, so when another word or item follows, "401k"
 * after one is the plan: "$120k - 401k match".
 */
function endsRange(
  t: string,
  amounts: readonly Amount[],
  index: number,
  occurrences: readonly Occurrence[],
  tab: Tables,
): boolean {
  const joined = (first: Amount | undefined, second: Amount | undefined): boolean =>
    first !== undefined &&
    second !== undefined &&
    // "401k - 4 weeks off": a small number is a count.
    Math.min(first.value, second.value) >= 100 &&
    joinsAsRange(t, first, second, occurrences, tab);
  const amount = amounts[index];
  if (!amount) return false;
  if (joined(amount, amounts[index + 1])) return true;
  if (!joined(amounts[index - 1], amount)) return false;
  if (!/\s[\p{Pd}\u2212]\s$/u.test(t.slice(0, amount.start))) return true;
  const rest = t.slice(amount.end);
  return (
    !/^(?:\s\p{Pd}\s|[\s,;&/]*\p{L})/u.test(rest) ||
    tab.periodRightAfter.test(foldText(rest)) ||
    occurrences.some(({ start }) => start === amount.end || start === amount.end + 1)
  );
}

/** Steps shared by parseSalary and mentionsMoney: the amounts in the text and every currency mark. */
function readMoney(t: string): Reading {
  if (!/\d/.test(t)) return { amounts: [], occurrences: [], next: new Map() };
  const tab = getTables();
  const found = readAmounts(t, tab);
  let occurrences = found.length === 0 ? [] : readOccurrences(t, found, tab);
  const amounts = found.filter(
    (amount, index) => !amount.planName || endsRange(t, found, index, occurrences, tab),
  );
  if (amounts.length === 0) return { amounts, occurrences: [], next: new Map() };
  if (amounts.length < found.length) occurrences = readOccurrences(t, amounts, tab);
  const reading = {
    amounts,
    occurrences,
    next: marksNextTo(t, amounts, occurrences, tab.codeWords),
  };
  return dropCodeWords(t, reading, tab.codeWords);
}

function prepare(text: string): string {
  return text.normalize("NFKC").slice(0, MAX_TEXT_LENGTH);
}

/**
 * The currency of the amounts read. The earliest mark or code next to them decides, else the
 * earliest anywhere: its only code; else a code next to them that it can stand for ("$120k CAD");
 * else the default currency, when it is one of them; else the mark's own currency.
 */
function pickCurrency(
  read: readonly Amount[],
  { occurrences, next }: Reading,
  defaultCurrency: string | null | undefined,
): string | undefined {
  const fallback = isCurrencyCode(defaultCurrency) ? defaultCurrency : undefined;
  const nearby = new Set(read.flatMap((amount) => next.get(amount) ?? []));
  const near = occurrences.filter((occurrence) => nearby.has(occurrence));
  const first = near[0] ?? occurrences[0];
  if (!first) return fallback;
  if (first.codes.length === 1) return first.codes[0];
  const named = near.find((o) => o.iso && first.codes.includes(o.codes[0] ?? ""));
  if (named) return named.codes[0];
  if (fallback !== undefined && first.codes.includes(fallback)) return fallback;
  return first.primary;
}

/**
 * Whether a word the pattern matches ("up to", "between") comes right before the amount: nothing
 * but spaces, currency marks or a capital ISO code stands between them.
 */
function precededBy(
  t: string,
  amount: Amount,
  occurrences: readonly Occurrence[],
  wordLast: RegExp,
): boolean {
  let end = amount.start;
  for (;;) {
    while (end > 0 && /\s/.test(t.charAt(end - 1))) end--;
    const mark = occurrences.find((occurrence) => occurrence.end === end);
    if (!mark) break;
    end = mark.start;
  }
  return wordLast.test(foldText(t.slice(0, end)));
}

/**
 * Whether the text between two amounts, marks and ISO codes aside, is a word for "to", or an
 * "and" after a "between" word before the first ("between 100k and 120k").
 */
function joinsAsRange(
  t: string,
  first: Amount,
  second: Amount,
  occurrences: readonly Occurrence[],
  tab: Tables,
): boolean {
  let between = "";
  let position = first.end;
  for (const occurrence of occurrences) {
    if (occurrence.start < position || occurrence.end > second.start) continue;
    between += t.slice(position, occurrence.start);
    position = occurrence.end;
  }
  between += t.slice(position, second.start);
  const word = foldText(between);
  if (tab.ranges.has(word)) return true;
  return tab.betweenAnd.has(word) && precededBy(t, first, occurrences, tab.betweenLast);
}

/**
 * Whether two amounts' marks can name the same currency: "$120k-$150k CAD" can, "€60k – $70k"
 * can't. An amount with no mark next to it goes with any.
 */
function sameCurrency(
  first: readonly Occurrence[] | undefined,
  second: readonly Occurrence[] | undefined,
): boolean {
  if (!first || !second) return true;
  const codes = new Set(first.flatMap((occurrence) => occurrence.codes));
  return second.some((occurrence) => occurrence.codes.some((code) => codes.has(code)));
}

/**
 * The pay period the text states. A period word right after an amount read, its scale or its
 * currency wins ("Pittsburgh, PA - $55/hr" is hourly). Else the first period word anywhere, but
 * the ones that are also everyday text ("pa", "pm") count only right after, where a slash or
 * brackets may set them off ("£5,000 (pm)") when the text has no other period word.
 */
function readPeriod(
  t: string,
  { amounts, occurrences }: Reading,
  read: readonly Amount[],
  tab: Tables,
): PayPeriod | undefined {
  if (amounts.some((amount) => amount.scale === "lpa")) return "year";
  const after = read.map(({ end }) => {
    const mark = occurrences.find(
      (o) => o.start === end || (o.start === end + 1 && t.charAt(end) === " "),
    );
    return foldText(t.slice(mark ? mark.end : end));
  });
  const firstMatch = (pattern: RegExp): string | undefined => {
    for (const text of after) {
      const match = pattern.exec(text);
      if (match) return match[1] ?? match[2];
    }
    return undefined;
  };
  const word =
    firstMatch(tab.periodRightAfter) ??
    tab.periodAnywhere.exec(foldText(t))?.[0] ??
    firstMatch(tab.periodSetOff);
  return word === undefined ? undefined : tab.periodOf.get(word);
}

/**
 * What one end of a range is worth beside the other: an end with no scale takes the one written
 * after the other end ("60-70k", "30 to 40 lakh"). It goes for up to three digits, or four where
 * numbers are grouped by ten thousand ("3000~4000만원"). An end that is ten times the other one as
 * written, or more, isn't in that scale: "$900 - $1.2k" starts at $900, and in Japanese, Chinese or
 * Korean it is in the scale below ("5000-1万", "8000〜1億"). A smaller difference is a range written
 * the wrong way round ("40-30 lakh").
 */
export function valueInRange(end: Amount, other: Amount): number {
  if (end.scale !== undefined || other.scale === undefined) return end.value;
  const cjk = hasCjkScale(other);
  if (end.written >= (cjk ? 10_000 : 1000)) return end.value;
  const apart = end.written >= 10 * other.written;
  const multiplier = apart ? (cjk ? other.multiplier / 10_000 : 1) : other.multiplier;
  return Number((end.written * multiplier).toPrecision(15));
}

/** The second amount, when the first two are the ends of one range. */
function rangeEnd(t: string, { amounts, occurrences, next }: Reading): Amount | undefined {
  const [first, second] = amounts;
  if (!first || !second || !joinsAsRange(t, first, second, occurrences, getTables())) {
    return undefined;
  }
  return sameCurrency(next.get(first), next.get(second)) ? second : undefined;
}

/** Amounts, currency and period from salary text in any common style; null when it has no amount. */
export function parseSalary(text: string, defaultCurrency?: string | null): Salary | null {
  if (typeof text !== "string") return null;
  const t = prepare(text);
  const reading = readMoney(t);
  const { amounts, occurrences } = reading;
  const first = amounts[0];
  if (!first) return null;

  const tab = getTables();
  const read: Amount[] = [first];
  let min: number | undefined;
  let max: number | undefined;

  const second = rangeEnd(t, reading);
  if (second) {
    read.push(second);
    const low = valueInRange(first, second);
    min = Math.min(low, second.value);
    max = Math.max(low, second.value);
  } else if (precededBy(t, first, occurrences, tab.upToLast)) {
    max = first.value;
  } else {
    min = first.value;
  }

  const salary: Salary = {};
  if (min !== undefined) salary.min = min;
  if (max !== undefined) salary.max = max;

  const currency = pickCurrency(read, reading, defaultCurrency);
  if (currency !== undefined) salary.currency = currency;

  const period = readPeriod(t, reading, read, tab);
  if (period !== undefined) salary.period = period;
  return salary;
}

/**
 * A pattern for folded words with one fence pair around all the Latin ones, since these fences are
 * slow to compile, and none around Han, kana or Hangul ones, which stand against other words.
 */
function anyOf(words: readonly string[], flags: string): RegExp {
  const longestFirst = [...new Set(words)].sort((a, b) => b.length - a.length);
  const isCjk = (word: string) => Array.from(word).some((letter) => CJK_LETTER.test(letter));
  const join = (group: string[]) => group.map(escapeRegExp).join("|");
  const latin = join(longestFirst.filter((word) => !isCjk(word)));
  const cjk = join(longestFirst.filter(isCjk));
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${latin})(?![\\p{L}\\p{N}])|${cjk}`, flags);
}

let dayOrWeek: RegExp | undefined;

/** Whether text names a day or a week ("£500/day", "4-day week"): pay the app has no period for. */
export function mentionsDayOrWeek(text: string): boolean {
  if (typeof text !== "string") return false;
  dayOrWeek ??= anyOf(PAY_DAY_WEEK_WORDS, "u");
  // Digits don't hold a word back: "£500pd".
  return dayOrWeek.test(foldText(prepare(text)).replace(/\p{N}/gu, " "));
}

let periodWords: RegExp | undefined;
let rangeWords: RegExp | undefined;

/** The text with spaces in place of its amounts and currencies, so positions stay the same. */
function blankMoney(t: string, { amounts, occurrences }: Reading): string {
  let rest = t;
  for (const { start, end } of [...amounts, ...occurrences]) {
    rest = rest.slice(0, start) + " ".repeat(end - start) + rest.slice(end);
  }
  return rest;
}

/** Whether text has letters or digits besides its amounts, currencies and period words. */
function saysMore(t: string, reading: Reading, allowRangeWords: boolean): boolean {
  periodWords ??= anyOf(
    [...PAY_PERIODS.flatMap((period) => PAY_PERIOD_WORDS[period]), ...PAY_DAY_WEEK_WORDS],
    "gu",
  );
  let rest = foldText(blankMoney(t, reading)).replace(periodWords, " ");
  if (allowRangeWords) {
    rangeWords ??= anyOf(
      [
        ...PAY_RANGE_WORDS,
        ...PAY_RANGE_END_WORDS,
        ...PAY_BETWEEN_WORDS,
        ...PAY_BETWEEN_AND_WORDS,
        ...PAY_UP_TO_WORDS,
      ],
      "gu",
    );
    rest = rest.replace(rangeWords, " ");
  }
  return /[\p{L}\p{N}]/u.test(rest);
}

/**
 * Whether text states one amount or one range and nothing else: "€70k a year" does, "€70k + equity"
 * doesn't, and nor does "€70k, 4-day week", whose "4" is no pay.
 */
export function isOnlySalary(text: string): boolean {
  if (typeof text !== "string" || text.normalize("NFKC").length > MAX_TEXT_LENGTH) return false;
  const t = prepare(text);
  const reading = readMoney(t);
  const { length } = reading.amounts;
  const one = length === 1 || (length === 2 && rangeEnd(t, reading) !== undefined);
  return one && !saysMore(t, reading, true);
}

/** Why text typed in an amount box can't be used. */
export type AmountProblem = "amount" | "one" | "otherCurrency" | "otherPeriod";

/**
 * The amount typed in a box that sits beside a currency and a period, or what is wrong with it:
 * no amount, more than one or anything else beside it, or a currency or period that isn't the one
 * chosen. A mark the chosen currency can use ("$" for CAD) agrees with it.
 */
export function readTypedAmount(
  text: string,
  currency: string | null,
  period: PayPeriod,
): Amount | AmountProblem {
  // In a box, unlike in prose, a code counts in any case and against its digits: "70000eur".
  const t = prepare(text)
    .replace(/(?<!\p{L})[a-z]{3}(?!\p{L})/giu, (word) => {
      const code = word.toUpperCase();
      return isCurrencyCode(code) ? ` ${code} ` : word;
    })
    .replace(/\s*\/\s*/g, "/")
    .replace(/\s+/g, " ");
  const reading = readMoney(t);
  const [amount] = reading.amounts;
  if (!amount) return "amount";
  // "-5", "-$5" and "$-5" are below zero. After a word a dash is only a dash: "Monthly - 5000".
  const rest = blankMoney(t, reading);
  if (/^\s*[\p{Pd}\u2212]\s*$/u.test(rest.slice(0, amount.start))) return "amount";
  if (reading.amounts.length > 1) return "one";
  if (mentionsDayOrWeek(t)) return "otherPeriod";
  // Range words are more text here: "up to 120k", and French "au $120k".
  if (saysMore(t, reading, false)) return "one";
  if (reading.occurrences.some(({ codes }) => currency === null || !codes.includes(currency))) {
    return "otherCurrency";
  }
  const tab = getTables();
  const stated = readPeriod(t, reading, [amount], tab);
  if (stated !== undefined && stated !== period) return "otherPeriod";
  // A box holds nothing but pay, so "pm" is the period wherever it stands: "£5,000, pm".
  const words = foldText(rest).match(tab.periodOnlyAfter) ?? [];
  return words.every((word) => tab.periodOf.get(word) === period) ? amount : "otherPeriod";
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
