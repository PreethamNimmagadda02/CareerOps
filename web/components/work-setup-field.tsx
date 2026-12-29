"use client";

import * as React from "react";
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import { WORK_SETUPS, type WorkSetup } from "../../src/lib/work-setups";

const LABELS: Record<WorkSetup, string> = { remote: "Remote", hybrid: "Hybrid", on_site: "On-site" };

/** What the ticked setups bring, as the scan matches them. */
function effect(value: readonly WorkSetup[]): string {
  const there = WORK_SETUPS.filter(setup => setup !== "remote" && value.includes(setup)).map(setup => LABELS[setup]);
  return [
    value.includes("remote") && "Remote jobs open to where you live or to a place you picked.",
    there.length > 0 && `${there.join(" and ").replace(/ On/, " on")} jobs in the places you picked.`,
  ].filter(Boolean).join(" ");
}

/**
 * Remote, hybrid and on-site, each ticked on its own, with a line under them that says what a scan
 * will bring. Real checkboxes under the tiles, so keys and screen readers work as they do
 * everywhere else.
 */
export function WorkSetupField({
  value,
  onChange,
  editing = true,
  error = null,
}: {
  value: WorkSetup[];
  onChange: (next: WorkSetup[]) => void;
  editing?: boolean;
  /** Why the last save was refused. */
  error?: string | null;
}) {
  const note = React.useId();

  if (!editing) {
    return (
      <div className="space-y-2">
        <span className="label block">How you want to work</span>
        <p className="text-sm leading-6">{value.map(setup => LABELS[setup]).join(", ")}</p>
      </div>
    );
  }

  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={note}>
      <legend className="label mb-2 block">How do you want to work?</legend>
      <div className="flex flex-col gap-2 sm:flex-row">
        {WORK_SETUPS.map(setup => {
          const on = value.includes(setup);
          return (
            <label
              key={setup}
              className={cn(
                "relative flex min-h-10 flex-1 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm font-medium transition-[border-color,background-color,color,transform] duration-150 ease-out active:scale-[0.97] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                on
                  ? "border-primary bg-primary/5 text-foreground"
                  : "border-input text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              <input
                type="checkbox"
                checked={on}
                aria-invalid={error ? true : undefined}
                onChange={() => onChange(WORK_SETUPS.filter(each => value.includes(each) !== (each === setup)))}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-150",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-input",
                )}
              >
                <Check
                  className={cn(
                    "h-3 w-3 transition-[opacity,transform] duration-150 ease-out",
                    on ? "scale-100 opacity-100" : "scale-75 opacity-0",
                  )}
                />
              </span>
              {LABELS[setup]}
            </label>
          );
        })}
      </div>
      {error ? (
        <p id={note} role="alert" className="text-xs font-medium text-destructive">{error}</p>
      ) : (
        <p id={note} className="text-xs leading-relaxed text-muted-foreground">{effect(value)}</p>
      )}
    </fieldset>
  );
}
