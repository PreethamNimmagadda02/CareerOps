"use client";

import * as React from "react";

/** Where something that opens and closes is: open, on its way out, or out of the page. */
export type Phase = "open" | "leaving" | "gone";

/**
 * The phase that follows `phase` once the caller says it is `open` or not. Closing starts it
 * leaving, and opening it again at any point brings it straight back; only the timer of
 * `useLeaving` takes it from "leaving" to "gone".
 */
export function nextPhase(phase: Phase, open: boolean): Phase {
  if (open) return "open";
  return phase === "open" ? "leaving" : phase;
}

/**
 * Keeps something in the page for the `ms` it takes to leave. Worked out while rendering, so no
 * frame is drawn without it between its closing and its leaving.
 */
export function useLeaving(open: boolean, ms: number): Phase {
  const [phase, setPhase] = React.useState<Phase>(open ? "open" : "gone");
  const now = nextPhase(phase, open);
  if (now !== phase) setPhase(now);
  React.useEffect(() => {
    if (now !== "leaving") return;
    const timer = window.setTimeout(() => setPhase("gone"), ms);
    return () => window.clearTimeout(timer);
  }, [now, ms]);
  return now;
}

/** `value` while `open`, and after that what it was: the caller has often cleared it by then. */
export function useLast<T>(value: T, open: boolean): T {
  const last = React.useRef(value);
  React.useLayoutEffect(() => {
    if (open) last.current = value;
  });
  return open ? value : last.current;
}

/** How long `.expand` and `.fold` (globals.css) take to close. */
export const FOLD_MS = 200;
