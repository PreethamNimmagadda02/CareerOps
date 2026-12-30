"use client";

import * as React from "react";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { BRAND } from "../../src/lib/brand";

/**
 * The profile card for "Find and score new matches for me automatically".
 *
 * It only shows the value it is given: the parent saves the change and passes the
 * saved value back in, so the switch moves once the save has gone through. It works
 * whether or not any profile section is open for editing.
 *
 * While a save is in flight a click does nothing, so one toggle can't send two saves.
 * The button is marked `aria-disabled` and not `disabled`: a focused button that
 * becomes `disabled` loses keyboard focus, so the next toggle would need a Shift+Tab.
 */
export function AlertsSwitch({
  enabled,
  saving,
  onChange,
}: {
  enabled: boolean;
  saving: boolean;
  onChange: (next: boolean) => void;
}) {
  const titleId = React.useId();
  const helpId = React.useId();

  return (
    <div className="surface flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8 sm:p-6">
      <div className="min-w-0 space-y-1">
        <h2 id={titleId} className="h-section">
          Find and score new matches for me automatically
        </h2>
        <p id={helpId} className="max-w-prose text-sm leading-relaxed text-muted-foreground">
          {`When new jobs are posted, ${BRAND.name} adds the ones that fit you and scores up to 50 each time. It pauses if you haven't opened ${BRAND.name} for 14 days.`}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-labelledby={titleId}
        aria-describedby={helpId}
        aria-disabled={saving}
        onClick={() => {
          if (!saving) onChange(!enabled);
        }}
        className="-ml-2 inline-flex min-h-[44px] shrink-0 select-none items-center gap-3 self-start rounded-full px-2 text-sm font-medium text-foreground transition-[background-color,transform,opacity] duration-150 ease-out hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card active:scale-[0.97] aria-disabled:pointer-events-none aria-disabled:opacity-60 sm:ml-0 sm:self-center"
      >
        {/* A knob that crosses the track, and the word beside it: told apart without the colour. */}
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-block h-[1.625rem] w-[2.75rem] shrink-0 rounded-full transition-colors duration-200 ease-out motion-reduce:transition-none",
            enabled ? "bg-primary" : "bg-input",
          )}
        >
          <span
            className={cn(
              "absolute left-0.5 top-0.5 h-[1.375rem] w-[1.375rem] rounded-full bg-white shadow-thumb transition-transform duration-500 ease-spring motion-reduce:transition-none",
              enabled && "translate-x-[1.125rem]",
            )}
          />
        </span>
        <span aria-hidden="true" className="w-8 text-left">
          {enabled ? "On" : "Off"}
        </span>
        {/* A fixed-size slot, so the switch doesn't shift when the spinner appears. */}
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
          {saving && <Spinner className="h-4 w-4" />}
        </span>
      </button>
    </div>
  );
}
