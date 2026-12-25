/**
 * The target-salary fields on the profile page and in onboarding: what they start from, and what
 * a save writes. Pure, and nothing is built when this loads: the first salary text read builds the
 * tables in src/lib/money.ts.
 */
import { isCurrencyCode } from "../../src/lib/geo/locale-data";
import { formatAmount, formatSalary, parseSalary, type PayPeriod } from "../../src/lib/money";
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
} as const;

type CompensationLike = Partial<Compensation> | null | undefined;

type SalaryResult =
  | { ok: true; compensation: Partial<Compensation> }
  | { ok: false; error: string };

/** What the free text says, for a profile from before the amounts were stored. */
function textSalary(comp: CompensationLike, currency: string | null) {
  const text = comp?.target_range;
  return typeof text === "string" && text.trim() !== "" ? parseSalary(text, currency) : null;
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

/** The compensation to save, keeping every other field, or the message to show. */
export function compensationFromDraft(draft: SalaryDraft, comp: CompensationLike): SalaryResult {
  const amounts: number[] = [];
  const boxes = [draft.from.trim(), draft.to.trim()];
  for (const box of boxes) {
    if (box === "") continue;
    const read = parseSalary(box);
    const amount = read?.min ?? read?.max;
    if (amount === undefined) return { ok: false, error: SALARY_ERRORS.amount };
    amounts.push(amount);
  }
  const code = draft.currency.trim().toUpperCase();
  if (code !== "" && !isCurrencyCode(code)) return { ok: false, error: SALARY_ERRORS.currency };

  const compensation: Partial<Compensation> = { ...comp };
  delete compensation.min_amount;
  delete compensation.max_amount;
  delete compensation.currency_code;
  delete compensation.period;
  if (amounts.length === 0) return { ok: true, compensation };

  // Two amounts are a range in either order; one belongs to the box it was typed in.
  if (boxes[0] !== "") compensation.min_amount = Math.min(...amounts);
  if (boxes[1] !== "") compensation.max_amount = Math.max(...amounts);
  compensation.period = draft.period;
  if (code !== "") {
    compensation.currency_code = code;
    compensation.currency = code;
  }
  return { ok: true, compensation };
}

/**
 * What a save writes for the salary. `comp` is the stored compensation with the form's other
 * edits. Fields the user didn't touch change nothing: the amounts in them are the stored ones, or a
 * guess read from the old text, and a guess is never saved. The one exception is a guess whose text
 * the same save replaces with text that states no salary: the fields then hold the only copy.
 */
export function compensationToSave(
  { value: draft, changed }: FieldEdit<SalaryDraft>,
  comp: CompensationLike,
): SalaryResult {
  const onlyCopy =
    (draft.from !== "" || draft.to !== "") &&
    profileSalary({ compensation: comp }) === null &&
    textSalary(comp, null) === null;
  return changed || onlyCopy
    ? compensationFromDraft(draft, comp)
    : { ok: true, compensation: { ...comp } };
}

/** The stored target in the country's money style, or "" when no amount is stored. */
export function salaryText(comp: CompensationLike, country: string | null): string {
  const salary = profileSalary({ compensation: comp });
  return salary ? formatSalary(salary, country) : "";
}
