"use client";

import { PageLink } from "@/components/page-link";

import { useProgress } from "@/components/progress-provider";

const R = 8;
const C = 2 * Math.PI * R;

/**
 * The candidate's level in the header, on every page: a small ring that fills toward the
 * next level, linking to the progress panel. Points just earned lift off it once. Renders
 * nothing until progress has loaded, so the header never shows a placeholder for it.
 */
export function LevelChip() {
  const { progress, gain } = useProgress();
  if (!progress) return null;

  const span = progress.nextLevelAt - progress.levelFloor;
  const done = span > 0 ? Math.min(1, (progress.points - progress.levelFloor) / span) : 0;

  return (
    <PageLink
      href="/#progress"
      aria-label={`Level ${progress.level}, ${progress.levelName}. ${progress.points.toLocaleString("en-US")} points.`}
      className="relative inline-flex h-9 items-center gap-2 rounded-full pl-1.5 pr-3 text-[0.8125rem] font-medium transition-[background-color,transform] duration-150 ease-out hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
    >
      <svg viewBox="0 0 24 24" className="h-6 w-6 -rotate-90" aria-hidden="true">
        <circle cx="12" cy="12" r={R} fill="none" strokeWidth="3" className="stroke-muted" />
        <circle
          cx="12"
          cy="12"
          r={R}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - done)}
          className="stroke-primary transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span aria-hidden="true">
        <span className="hidden text-muted-foreground sm:inline">Level </span>
        <span className="sm:hidden">L</span>
        <span className="num font-semibold">{progress.level}</span>
      </span>
      {gain && (
        <span
          key={gain.id}
          aria-hidden="true"
          className="num pointer-events-none absolute right-full top-2.5 mr-0.5 animate-rise-out whitespace-nowrap text-xs font-semibold text-primary"
        >
          +{gain.points}
        </span>
      )}
    </PageLink>
  );
}
