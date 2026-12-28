"use client";

import * as React from "react";

import type { SalaryBox, SalaryDraft } from "@/lib/salary";
import { PAY_PERIOD_LABELS, PAY_PERIODS, type PayPeriod } from "../../src/lib/money";
import { SALARY_HINT } from "../lib/matching-hints";
import { currenciesFor } from "../lib/options/built-in";
import { Combobox } from "./ui/combobox";

/** One control under its own visible label. */
function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="label mb-1.5 block">{label}</span>
      {children}
    </label>
  );
}

const BOXES: readonly SalaryBox[] = ["from", "to", "currency"];

/** The target salary as amounts, a currency and a period. The host form keeps the draft and saves it. */
export function SalaryFields({
  draft,
  onChange,
  currencyHint,
  inputClassName,
  problem,
}: {
  draft: SalaryDraft;
  onChange: (next: SalaryDraft) => void;
  /** The user's currency: listed first, and shown in an empty currency box. */
  currencyHint: string | null;
  /** The host form's input class, so the fields match it. */
  inputClassName: string;
  /** What stopped the form's last save, shown here when it is about one of these boxes. */
  problem?: { box: string; error: string } | null;
}) {
  const errorId = React.useId();
  const currencyId = React.useId();
  const currencies = React.useCallback(() => currenciesFor(currencyHint), [currencyHint]);
  const wrong = BOXES.find((box) => box === problem?.box);
  const boxProps = (box: SalaryBox) => ({
    autoComplete: "off",
    className: `${inputClassName} aria-[invalid=true]:border-destructive`,
    ...(box === wrong ? { "aria-invalid": true, "aria-describedby": errorId } : {}),
  });

  return (
    <div role="group" aria-label="Target salary">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Labelled label="From">
          <input
            {...boxProps("from")}
            inputMode="decimal"
            value={draft.from}
            onChange={(e) => onChange({ ...draft, from: e.target.value })}
          />
        </Labelled>
        <Labelled label="To (optional)">
          <input
            {...boxProps("to")}
            inputMode="decimal"
            value={draft.to}
            onChange={(e) => onChange({ ...draft, to: e.target.value })}
          />
        </Labelled>
        {/* Its label stands beside it: around it, the label would take in the open list. */}
        <div className="min-w-0">
          <label htmlFor={currencyId} className="label mb-1.5 block">
            Currency
          </label>
          <Combobox
            {...boxProps("currency")}
            id={currencyId}
            source={currencies}
            browse
            only="No currency matches"
            autoCapitalize="characters"
            value={draft.currency}
            onChange={(currency) => onChange({ ...draft, currency })}
            placeholder={currencyHint ?? "Currency"}
          />
        </div>
        <Labelled label="How often">
          <select
            className={inputClassName}
            value={draft.period}
            onChange={(e) => onChange({ ...draft, period: e.target.value as PayPeriod })}
          >
            {PAY_PERIODS.map((period) => (
              <option key={period} value={period}>
                {PAY_PERIOD_LABELS[period]}
              </option>
            ))}
          </select>
        </Labelled>
      </div>
      {wrong ? (
        <p id={errorId} role="alert" className="mt-2 text-xs font-medium text-destructive">
          {problem?.error}
        </p>
      ) : (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{SALARY_HINT}</p>
      )}
    </div>
  );
}
