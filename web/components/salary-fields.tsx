"use client";

import * as React from "react";

import type { SalaryBox, SalaryDraft } from "@/lib/salary";
import { PAY_PERIOD_LABELS, PAY_PERIODS, type PayPeriod } from "../../src/lib/money";

/** One control under its own visible label. */
function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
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
  /** Shown in an empty currency box: the user's currency. */
  currencyHint: string | null;
  /** The host form's input class, so the fields match it. */
  inputClassName: string;
  /** What stopped the form's last save, shown here when it is about one of these boxes. */
  problem?: { box: string; error: string } | null;
}) {
  const errorId = React.useId();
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
        <Labelled label="Currency">
          <input
            {...boxProps("currency")}
            maxLength={3}
            autoCapitalize="characters"
            value={draft.currency}
            onChange={(e) => onChange({ ...draft, currency: e.target.value.toUpperCase() })}
            placeholder={currencyHint ?? "Currency"}
          />
        </Labelled>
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
      {wrong && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs text-destructive">
          {problem?.error}
        </p>
      )}
    </div>
  );
}
