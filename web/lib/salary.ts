/**
 * The target-salary fields on the profile page and in onboarding: what they start from, and what
 * a save writes. Pure, and nothing is built when this loads: the first salary text read builds the
 * tables in src/lib/money.ts.
 */
import { isCurrencyCode } from "../../src/lib/geo/locale-data";
import {
  formatAmount,
  formatSalary,
  isOnlySalary,
  mentionsDayOrWeek,
  mentionsMoney,
  parseSalary,
  readTypedAmount,
  valueInRange,
  type AmountProblem,
  type PayPeriod,
} from "../../src/lib/money";
import type { Compensation } from "../../src/lib/profile-store";
import { profileSalary } from "../../src/lib/user-locale";
import type { FieldEdit } from "./work-rights-options";

/** The four fields as typed. */
export interface SalaryDraft {
  from: string;
  to: string;
  currency: string;
  period: PayPeriod;
}

export const SALARY_ERRORS = {
  amount: "Enter the amounts as numbers.",
  currency: "Enter a three-letter currency code.",
  one: "Enter one amount in each box, like 120,000.",
  otherCurrency: "Put the currency in the Currency box, not with the amount.",
  otherPeriod: "Enter pay for a year, a month or an hour, and pick which under How often.",
} as const satisfies Record<AmountProblem | "currency", string>;

type CompensationLike = Partial<Compensation> | null | undefined;

/** A box an error can be about. */
export type SalaryBox = "from" | "to" | "currency";

type SalaryResult =
  | { ok: true; compensation: Partial<Compensation> }
  | { ok: false; box: SalaryBox; error: string };

const payText = (comp: CompensationLike): string =>
  typeof comp?.target_range === "string" ? comp.target_range.trim() : "";

/**
 * What the free text says, for a profile from before the amounts were stored; null for pay by the
 * day or week, which the fields have no period for.
 */
function textSalary(comp: CompensationLike, currency: string | null) {
  const text = payText(comp);
  return text === "" || mentionsDayOrWeek(text) ? null : parseSalary(text, currency);
}

/** The editor's first values: the stored amounts, else the old text read once. */
export function salaryDraft(
  comp: CompensationLike,
  country: string | null,
  currency: string | null,
): SalaryDraft {
  const salary = profileSalary({ compensation: comp }) ?? textSalary(comp, currency);
  const box = (amount: number | undefined) =>
    amount === undefined ? "" : formatAmount(amount, country);
  return {
    from: box(salary?.min),
    to: box(salary?.max),
    currency: salary?.currency ?? currency ?? "",
    period: salary?.period ?? "year",
  };
}

/** The compensation to save, keeping every other field, or the box to fix and the message to show. */
export function compensationFromDraft(draft: SalaryDraft, comp: CompensationLike): SalaryResult {
  const code = draft.currency.trim().toUpperCase();
  const refuse = (box: SalaryBox, problem: keyof typeof SALARY_ERRORS): SalaryResult => ({
    ok: false,
    box,
    error: SALARY_ERRORS[problem],
  });
  if (code !== "" && !isCurrencyCode(code)) return refuse("currency", "currency");

  const read = (box: string) =>
    box.trim() === "" ? null : readTypedAmount(box, code || null, draft.period);
  const from = read(draft.from);
  const to = read(draft.to);
  if (typeof from === "string") return refuse("from", from);
  if (typeof to === "string") return refuse("to", to);

  const compensation: Partial<Compensation> = { ...comp };
  delete compensation.min_amount;
  delete compensation.max_amount;
  delete compensation.currency_code;
  delete compensation.period;
  if (code !== "") compensation.currency = code;
  if (!from && !to) return { ok: true, compensation };

  if (from && to) {
    // "120" and "150k" are the range "120-150k", and two amounts are a range in either order.
    const ends = [valueInRange(from, to), valueInRange(to, from)];
    if (Math.max(...ends) > Number.MAX_SAFE_INTEGER) return refuse("from", "amount");
    compensation.min_amount = Math.min(...ends);
    compensation.max_amount = Math.max(...ends);
  } else if (from) compensation.min_amount = from.value;
  else if (to) compensation.max_amount = to.value;
  compensation.period = draft.period;
  if (code !== "") compensation.currency_code = code;
  return { ok: true, compensation };
}

/**
 * What a save writes for the salary: `next` is the `stored` compensation with the form's other
 * edits, its note among them.
 *
 * Fields the user didn't touch change nothing: the amounts in them are the stored ones, or a guess
 * read from the old text, and a guess is never saved. The one exception is a guess whose text the
 * same save replaces with text that states no pay: the fields then hold the only copy.
 *
 * Fields the user did change replace the old text they were read from, unless the same save edits
 * it: clearing them clears it, and new amounts clear it when it says nothing but a salary.
 */
export function compensationToSave(
  { value: draft, changed }: FieldEdit<SalaryDraft>,
  stored: CompensationLike,
  next: CompensationLike = stored,
): SalaryResult {
  const noteEdited = payText(next) !== payText(stored);
  const empty = draft.from.trim() === "" && draft.to.trim() === "";
  const amountsStored = profileSalary({ compensation: stored }) !== null;
  if (!changed) {
    const onlyCopy = noteEdited && !empty && !amountsStored && !mentionsMoney(payText(next));
    return onlyCopy ? compensationFromDraft(draft, next) : { ok: true, compensation: { ...next } };
  }

  const saved = compensationFromDraft(draft, next);
  if (!saved.ok || noteEdited) return saved;
  const replaced = empty
    ? amountsStored || textSalary(stored, null) !== null
    : isOnlySalary(payText(stored));
  if (replaced) saved.compensation.target_range = "";
  return saved;
}

/** The stored target in the country's money style, or "" when no amount is stored. */
export function salaryText(comp: CompensationLike, country: string | null): string {
  const salary = profileSalary({ compensation: comp });
  return salary ? formatSalary(salary, country) : "";
}
