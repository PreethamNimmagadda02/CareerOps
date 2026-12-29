import { cn } from "@/lib/utils";

/**
 * A smooth ring spinner — replaces Lucide's `Loader2` (which reads as a
 * ticking clock, segmented and mechanical) everywhere a busy-state icon is
 * needed. Inherits size via className (e.g. `h-4 w-4`) and color via
 * `currentColor`, so it drops into the same spots `Loader2` occupied.
 *
 * On its own it is a status message, "Loading". Pass `decorative` when it sits
 * inside a button or beside text that already says what's happening: it is then
 * hidden from screen readers, so the button keeps its own name ("Approve and
 * make PDF", not "Loading Approve and make PDF") and the page has one status
 * message, not two.
 */
export function Spinner({
  className,
  decorative = false,
}: {
  className?: string;
  decorative?: boolean;
}) {
  return (
    <span
      {...(decorative ? { "aria-hidden": true } : { role: "status", "aria-label": "Loading" })}
      className={cn(
        // A little quicker than the default turn: a wait reads as shorter when the ring moves briskly.
        "inline-block shrink-0 animate-spin rounded-full border-2 border-current/20 border-t-current [animation-duration:700ms]",
        className,
      )}
    />
  );
}
