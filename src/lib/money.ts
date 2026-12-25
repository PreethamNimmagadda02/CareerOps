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
  PAY_PERIOD_RIGHT_AFTER_WORDS,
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
 * The word right after a number: "k", "lakh", "Mio.". It ends where the script changes, so the "K"
 * of "15K以上" is one; the scales in other scripts are single letters, which Tables.cjkScale reads.
 */
const SCALE_WORD = /^\s?(\p{Script=Latin}+)(\.)?(?![\p{Script=Latin}\p{N}])/u;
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
  /** "and" words that join a range after a "between" word. */
  betweenAnd: Set<string>;
  /** A "between" word that ends the text it is tested on. */
  betweenLast: RegExp;
  /** Any period word at the start of folded text, after spaces or a "+"; the word is group 1. */
  periodRightAfter: RegExp;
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

  const periodOf = new Map<string, PayPeriod>();
  for (const period of PAY_PERIODS) {
    for (const word of PAY_PERIOD_WORDS[period]) {
      const folded = foldText(word);
      if (folded !== "" && !periodOf.has(folded)) periodOf.set(folded, period);
    }
  }
  const periodWords = [...periodOf.keys()];
  const rightAfterOnly = new Set(PAY_PERIOD_RIGHT_AFTER_WORDS.map(foldText));

  tables = {
    marks,
    longestMark,
    scales,
    cjkScale: new RegExp(`^\\s?([${cjkScales.map(escapeRegExp).join("")}])`, "u"),
    ranges: new Set(PAY_RANGE_WORDS.map(foldText)),
    betweenAnd: new Set(PAY_BETWEEN_AND_WORDS.map(foldText)),
    betweenLast: new RegExp(`(?:${unicodeWordPattern(PAY_BETWEEN_WORDS).source})$`, "u"),
    periodRightAfter: new RegExp(`^[+\\s]*(${periodAlternation(periodWords)})`, "u"),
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
 * decimal point, so "$1.250M" is 1.25 million, not 1,250 million. After space groups, one "." or
 * "," is always a decimal point: "1 000,000" is the way three-decimal money writes 1,000.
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
  const between = t.slice(first.end, second.start).replace(CJK_LETTERS_FIRST, "");
  return tab.ranges.has(foldText(between.replace(/\p{Sc}/gu, "")));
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

    // A Han, kana or Hangul letter straight after the amount that is no scale or currency mark
    // makes it a count ("3年", "2名") or a number this doesn't read ("500千円"): no amount. After
    // a scale like "K" it is just the next word ("15K以上").
    const next = String.fromCodePoint(t.codePointAt(end) ?? 0x20);
    const unread =
      CJK_LETTER.test(next) &&
      !marks.get(next)?.cjk &&
      (scale === undefined || CJK_LETTER.test(scale));

    // "1億2千万円", "1万5000元": a number written in parts, which this doesn't add up. Neither
    // part is read. After a space, a count is no part of it: "月給30万 5日勤務" is 300,000.
    const previous = numbers[numbers.length - 1];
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
    const amount = { start, end, value, written, multiplier, ...(scale ? { scale } : {}) };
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
    if (isCurrencyCode(match[0])) {
      found.push({ start: match.index, end: match.index + 3, codes: [match[0]], iso: true });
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
 */
function marksNextTo(
  t: string,
  amounts: readonly Amount[],
  occurrences: readonly Occurrence[],
  codeWords: ReadonlySet<string>,
): Map<Amount, Occurrence[]> {
  const byStart = new Map(amounts.map((amount) => [amount.start, amount]));
  const byEnd = new Map(amounts.map((amount) => [amount.end, amount]));
  const beside = ({ start, end }: Occurrence): Amount[] =>
    [
      byStart.get(end) ?? (t.charAt(end) === " " ? byStart.get(end + 1) : undefined),
      byEnd.get(start) ?? (t.charAt(start - 1) === " " ? byEnd.get(start - 1) : undefined),
    ].filter((amount) => amount !== undefined);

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

/** Steps shared by parseSalary and mentionsMoney: the amounts in the text and every currency mark. */
function readMoney(t: string): Reading {
  if (!/\d/.test(t)) return { amounts: [], occurrences: [], next: new Map() };
  const tab = getTables();
  const amounts = readAmounts(t, tab);
  if (amounts.length === 0) return { amounts, occurrences: [], next: new Map() };
  const occurrences = readOccurrences(t, amounts, tab);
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
 * the ones that are also everyday text ("pa", "pm") count only right after.
 */
function readPeriod(
  t: string,
  { amounts, occurrences }: Reading,
  read: readonly Amount[],
  tab: Tables,
): PayPeriod | undefined {
  if (amounts.some((amount) => amount.scale === "lpa")) return "year";
  for (const amount of read) {
    let end = amount.end;
    const mark = occurrences.find(
      (o) => o.start === end || (o.start === end + 1 && t.charAt(end) === " "),
    );
    if (mark) end = mark.end;
    const word = tab.periodRightAfter.exec(foldText(t.slice(end)))?.[1];
    if (word !== undefined) return tab.periodOf.get(word);
  }
  const word = tab.periodAnywhere.exec(foldText(t))?.[0];
  return word === undefined ? undefined : tab.periodOf.get(word);
}

/**
 * The first amount of a range, with the scale written after the second one when it is meant for
 * both: "60-70k", "30 to 40 lakh". Japanese, Chinese and Korean group digits by ten thousand, so
 * there it goes for up to four digits ("3000~4000만원"); a first amount above the second one is
 * then counted in the scale below ("5000-1万", "8000〜1億").
 */
function rangeStart(first: Amount, second: Amount): number {
  if (first.scale !== undefined || second.scale === undefined) return first.value;
  let { multiplier } = second;
  if (first.written >= 1000) {
    if (!hasCjkScale(second) || first.written >= 10_000) return first.value;
    if (first.written > second.written) multiplier /= 10_000;
  }
  return Number((first.written * multiplier).toPrecision(15));
}

/** Amounts, currency and period from salary text in any common style; null when it has no amount. */
export function parseSalary(text: string, defaultCurrency?: string | null): Salary | null {
  if (typeof text !== "string") return null;
  const t = prepare(text);
  const reading = readMoney(t);
  const { amounts, occurrences, next } = reading;
  const first = amounts[0];
  if (!first) return null;

  const tab = getTables();
  const read: Amount[] = [first];
  let min: number | undefined;
  let max: number | undefined;

  const second = amounts[1];
  if (
    second &&
    joinsAsRange(t, first, second, occurrences, tab) &&
    sameCurrency(next.get(first), next.get(second))
  ) {
    read.push(second);
    const low = rangeStart(first, second);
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
