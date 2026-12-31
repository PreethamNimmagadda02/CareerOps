import { cn } from "@/lib/utils";

/**
 * How far the current run is: the step it is on and, once the run counts, a bar that fills. Until
 * then the bar only shows that something is happening. Renders nothing when nothing runs, so
 * callers don't need their own guards.
 *
 * `onStop` stops the run; null while that can't be done.
 */
export function RunProgress({
  percent,
  progressLabel,
  onStop,
  className,
}: {
  percent: number | null;
  progressLabel: string | null;
  onStop: (() => void) | null;
  className?: string;
}) {
  if (progressLabel === null) return null;
  return (
    <div className={cn("mt-2 w-full max-w-[260px]", className)}>
      <div
        className="h-1 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={progressLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
      >
        {percent === null ? (
          <div className="h-full w-1/3 animate-indeterminate rounded-full bg-primary/70" />
        ) : (
          <div
            className="h-full origin-left rounded-full bg-primary transition-transform duration-700 ease-out"
            style={{ transform: `scaleX(${percent / 100})` }}
          />
        )}
      </div>
      <div className="mt-1.5 flex items-baseline justify-between gap-3 text-xs">
        <p className="num min-w-0 truncate text-muted-foreground">
          {progressLabel}
          {percent !== null && ` · ${percent}%`}
        </p>
        {onStop && (
          // The padding makes it large enough for a finger without moving the line.
          <button
            type="button"
            onClick={onStop}
            className="-m-3 shrink-0 rounded-lg p-3 font-medium text-primary underline-offset-2 hover:underline"
          >
            Stop
          </button>
        )}
      </div>
    </div>
  );
}
