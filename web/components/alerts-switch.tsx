"use client";

import * as React from "react";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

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
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:p-6">
      <div className="space-y-1">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          Find and score new matches for me automatically
        </h2>
        <p id={helpId} className="text-sm text-muted-foreground">
          When new jobs are posted, CareerOps adds the ones that fit you and scores up to 20 a day.
          It pauses if you haven&apos;t opened CareerOps for 14 days.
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
        className="inline-flex min-h-[44px] shrink-0 items-center gap-3 self-start rounded-lg px-2 text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-disabled:pointer-events-none aria-disabled:opacity-60 sm:self-center"
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-block h-6 w-11 shrink-0 rounded-full border transition-colors motion-reduce:transition-none",
            enabled ? "border-primary bg-primary" : "border-border bg-muted",
          )}
        >
          <span
            className={cn(
              "absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-background shadow-sm transition-transform motion-reduce:transition-none",
              enabled && "translate-x-5",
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
