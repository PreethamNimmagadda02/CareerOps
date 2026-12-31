"use client";

import * as React from "react";
import { ArrowUpRight, Check } from "lucide-react";

import { PageLink } from "@/components/page-link";
import { cn } from "@/lib/utils";

/**
 * Turns a role's blocking gaps into an interactive quest (Commitment + the
 * Zeigarnik open loop). Checking a gap is a planning aid — we NEVER fake the
 * score. When every gap is ticked we show a clearly-labelled *projection* and
 * point the user at their CV; the real re-score happens on the next scan.
 */
export function GapQuest({
  gaps,
  currentScore,
  strongThreshold = 4,
}: {
  gaps: string[];
  currentScore: number | null;
  strongThreshold?: number;
}) {
  const [done, setDone] = React.useState<boolean[]>(() => gaps.map(() => false));
  const fixedCount = done.filter(Boolean).length;
  const allFixed = fixedCount === gaps.length && gaps.length > 0;

  // A conservative, transparent estimate — not a recomputation. We only ever
  // claim "likely" and tell the user the true re-score is on the next scan.
  const projected =
    currentScore == null
      ? null
      : Math.min(5, currentScore + (gaps.length ? (fixedCount / gaps.length) * 0.6 : 0));

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="label">Close the gaps</p>
        <span className="num text-xs text-muted-foreground">
          {fixedCount}/{gaps.length} addressed
        </span>
      </div>

      {/* One segment per gap, so the meter is the list seen from far away. */}
      <div className="mb-2.5 flex gap-1" aria-hidden="true">
        {gaps.map((_, i) => (
          <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className={cn(
                "block h-full origin-left rounded-full bg-foreground transition-transform duration-300 ease-out",
                i < fixedCount ? "scale-x-100" : "scale-x-0",
              )}
            />
          </span>
        ))}
      </div>

      <ul className="-mx-2">
        {gaps.map((gap, i) => (
          <li key={i}>
            <button
              type="button"
              onClick={() => setDone((d) => d.map((v, j) => (j === i ? !v : v)))}
              aria-pressed={done[i]}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-[background-color,color,transform] duration-150 ease-out hover:bg-accent active:scale-[0.99]",
                done[i] ? "text-muted-foreground line-through" : "text-foreground",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-150",
                  done[i] ? "border-foreground bg-foreground text-background" : "border-input",
                )}
              >
                {done[i] && <Check className="h-2.5 w-2.5 animate-pop" strokeWidth={3} />}
              </span>
              <span>{gap}</span>
            </button>
          </li>
        ))}
      </ul>

      {fixedCount > 0 && projected != null && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted px-3 py-2 text-xs animate-fade-in">
          <span className="text-muted-foreground">Projected after these edits</span>
          <span className="num text-sm font-semibold text-foreground">~{projected.toFixed(1)}/5</span>
          {allFixed && projected >= strongThreshold && (
            <span className="font-medium text-primary">likely Apply now</span>
          )}
          <PageLink
            href="/profile"
            className="ml-auto inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
          >
            Update my CV <ArrowUpRight className="h-3 w-3" />
          </PageLink>
        </div>
      )}
      {allFixed && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          An estimate only. We score this role again for real on your next scan.
        </p>
      )}
    </div>
  );
}
