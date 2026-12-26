"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

const OUTER_R = 52;
const INNER_R = 40;
const OUTER_C = 2 * Math.PI * OUTER_R;
const INNER_C = 2 * Math.PI * INNER_R;

const clamp = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

/**
 * The level dial: the logo's radar, used as a meter. The outer ring fills as the level's
 * points are earned, with the logo's blip riding its end; the inner ring is this week's
 * goal. Both draw from empty when the dial first shows, which is the one authored moment
 * on the page, and move on from where they stand whenever points are added.
 *
 * Decorative by itself: the figures beside it say the same in words.
 */
export function SignalDial({
  level,
  progress,
  week,
  pulse,
  className,
}: {
  level: number;
  /** How far through the level, 0 to 1. */
  progress: number;
  /** How far through this week's goal, 0 to 1. */
  week: number;
  /** Changes when points are earned: the blip rings once. */
  pulse?: number;
  className?: string;
}) {
  // Start empty, then take the real values a frame later, so the rings are seen to draw.
  const [drawn, setDrawn] = React.useState(false);
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const outer = drawn ? clamp(progress) : 0;
  const inner = drawn ? clamp(week) : 0;
  const draw = "transition-[stroke-dashoffset,transform] duration-[1100ms] ease-out";

  return (
    <div className={cn("relative h-32 w-32 shrink-0", className)} aria-hidden="true">
      <svg viewBox="0 0 120 120" className="h-full w-full">
        {/* The radar's quiet inner rings */}
        <circle cx="60" cy="60" r="27" fill="none" className="stroke-border" strokeWidth="1" />
        {/* Tracks */}
        <circle cx="60" cy="60" r={OUTER_R} fill="none" className="stroke-muted" strokeWidth="6" />
        <circle cx="60" cy="60" r={INNER_R} fill="none" className="stroke-muted" strokeWidth="3" />
        {/* This week's goal */}
        <circle
          cx="60"
          cy="60"
          r={INNER_R}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={INNER_C}
          strokeDashoffset={INNER_C * (1 - inner)}
          transform="rotate(-90 60 60)"
          className={cn("stroke-foreground/70", draw, "delay-150")}
        />
        {/* Points toward the next level */}
        <circle
          cx="60"
          cy="60"
          r={OUTER_R}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={OUTER_C}
          strokeDashoffset={OUTER_C * (1 - outer)}
          transform="rotate(-90 60 60)"
          className={cn("stroke-primary", draw)}
        />
        {/* The blip at the ring's end, as in the logo */}
        <g
          className={draw}
          style={{ transform: `rotate(${outer * 360}deg)`, transformOrigin: "60px 60px" }}
        >
          {pulse !== undefined && pulse > 0 && (
            <circle
              key={pulse}
              cx="60"
              cy="8"
              r="7"
              fill="none"
              strokeWidth="1.5"
              className="origin-[60px_8px] animate-ring-pulse stroke-primary [animation-iteration-count:2]"
            />
          )}
          <circle cx="60" cy="8" r="5.5" className="fill-card stroke-primary" strokeWidth="2.5" />
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="num text-[2rem] font-semibold leading-none">{level}</span>
        <span className="mt-1 text-[0.6875rem] font-medium text-muted-foreground">Level</span>
      </div>
    </div>
  );
}
