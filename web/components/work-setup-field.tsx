"use client";

import * as React from "react";

import { cn } from "@/lib/utils";
import { WORK_SETUPS, type WorkSetup } from "@/lib/work-setup";

/**
 * Remote, on site, or either: one choice of three, with a line under it that says what the scan
 * will do. Real radio buttons under the tiles, so arrow keys and screen readers work as they do
 * everywhere else.
 */
export function WorkSetupField({
  value,
  onChange,
  editing = true,
}: {
  value: WorkSetup;
  onChange: (setup: WorkSetup) => void;
  editing?: boolean;
}) {
  const name = React.useId();
  const chosen = WORK_SETUPS.find((setup) => setup.key === value) ?? WORK_SETUPS[0]!;

  if (!editing) {
    return (
      <div className="space-y-2">
        <span className="label block">Work setup</span>
        <p className="text-sm leading-6">{chosen.label}</p>
      </div>
    );
  }

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="label mb-2 block">Work setup</legend>
      <div className="flex flex-col gap-2 sm:flex-row">
        {WORK_SETUPS.map(({ key, label }) => {
          const on = key === value;
          return (
            <label
              key={key}
              className={cn(
                "flex min-h-10 flex-1 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm font-medium transition-[border-color,background-color,color,transform] duration-150 ease-out active:scale-[0.97] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                on
                  ? "border-primary bg-primary/5 text-foreground"
                  : "border-input text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name={name}
                value={key}
                checked={on}
                onChange={() => onChange(key)}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-150",
                  on ? "border-primary" : "border-input",
                )}
              >
                <span
                  className={cn(
                    "h-2 w-2 rounded-full bg-primary transition-[opacity,transform] duration-150 ease-out",
                    on ? "scale-100 opacity-100" : "scale-75 opacity-0",
                  )}
                />
              </span>
              {label}
            </label>
          );
        })}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{chosen.effect}</p>
    </fieldset>
  );
}
