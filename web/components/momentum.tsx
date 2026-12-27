"use client";

import * as React from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Flame,
  Minus,
  PenLine,
  Plus,
  Reply,
  Send,
} from "lucide-react";

import { MilestonesDialog } from "@/components/milestones";
import { useProgress } from "@/components/progress-provider";
import { SignalDial } from "@/components/signal-dial";
import { CountUp } from "@/components/ui/count-up";
import { Skeleton } from "@/components/ui/skeleton";
import type { NextStep } from "@/lib/next-steps";
import { MAX_WEEKLY_GOAL, MIN_WEEKLY_GOAL, type ProgressView } from "@/lib/progress";
import { cn } from "@/lib/utils";

const STEP_ICONS: Record<NextStep["kind"], React.ComponentType<{ className?: string }>> = {
  follow_up: Reply,
  tailor: PenLine,
  apply: Send,
};

/** A goal this size or smaller shows one segment per application; a larger one, a single bar. */
const MAX_SEGMENTS = 10;

function streakLine(streak: ProgressView["streak"]): { lead: string; rest: string } {
  if (streak.days === 0) return { lead: "No streak yet", rest: "Do one thing today to start one." };
  const lead = `${streak.days}-day streak`;
  if (!streak.activeToday) return { lead, rest: "Do one thing today to keep it." };
  return {
    lead,
    rest: streak.best > streak.days ? `Your best is ${streak.best}.` : "Your best so far.",
  };
}

/** This week, Monday to Sunday: a filled dot for a day with something done. */
function Week({ week }: { week: ProgressView["week"] }) {
  return (
    <ol className="flex gap-2" aria-label="Days you worked on your search this week">
      {week.map((day) => (
        <li key={day.day} className="flex flex-col items-center gap-1.5">
          <span
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-full transition-colors duration-300",
              day.active
                ? "bg-primary text-primary-foreground"
                : day.today
                  ? "border-[1.5px] border-primary"
                  : day.future
                    ? "border border-dashed border-border"
                    : "bg-muted",
            )}
          >
            {day.active && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
          </span>
          <span
            aria-hidden="true"
            className={cn(
              "text-[0.6875rem] font-medium",
              day.today ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {day.name[0]}
          </span>
          <span className="sr-only">
            {day.name}: {day.active ? "active" : day.future ? "still to come" : "nothing recorded"}
            {day.today ? " (today)" : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Applications sent this week against the goal, with the goal's own small stepper. */
function WeeklyGoal({
  weekly,
  onChange,
}: {
  weekly: ProgressView["weekly"];
  onChange: (goal: number) => void;
}) {
  const { sent, goal } = weekly;
  const met = sent >= goal;
  const step =
    "flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-[transform,background-color,color] duration-150 ease-out hover:bg-accent hover:text-foreground active:scale-90 disabled:pointer-events-none disabled:opacity-40";

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">
          <span className="num font-semibold">{Math.min(sent, 99)}</span>
          <span className="text-muted-foreground"> of </span>
          <span className="num font-semibold">{goal}</span>
          <span className="text-muted-foreground">
            {" "}
            {goal === 1 ? "application" : "applications"} this week
          </span>
          {met && <span className="ml-1.5 font-medium text-primary">Goal met</span>}
        </p>
        <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Weekly goal">
          <button
            type="button"
            className={step}
            onClick={() => onChange(goal - 1)}
            disabled={goal <= MIN_WEEKLY_GOAL}
            aria-label="Lower the weekly goal"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className={step}
            onClick={() => onChange(goal + 1)}
            disabled={goal >= MAX_WEEKLY_GOAL}
            aria-label="Raise the weekly goal"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div
        className="mt-2 flex gap-1"
        role="progressbar"
        aria-label="Applications sent this week"
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={Math.min(sent, goal)}
      >
        {goal <= MAX_SEGMENTS ? (
          Array.from({ length: goal }, (_, i) => (
            <span
              key={i}
              className={cn(
                "h-1.5 flex-1 rounded-full transition-colors duration-500",
                i < sent ? "bg-foreground/70" : "bg-muted",
              )}
            />
          ))
        ) : (
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full origin-left rounded-full bg-foreground/70 transition-transform duration-700 ease-out"
              style={{ transform: `scaleX(${Math.min(1, sent / goal)})` }}
            />
          </span>
        )}
      </div>
    </div>
  );
}

/** The two or three things most worth doing now; each opens its job's row. */
function NextUp({
  steps,
  loading,
  onOpen,
}: {
  steps: NextStep[];
  loading: boolean;
  onOpen: (step: NextStep) => void;
}) {
  if (loading) {
    return (
      <div className="mt-3 space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-8 w-8 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-3/5" />
              <Skeleton className="h-3 w-2/5" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (steps.length === 0) {
    return (
      <p className="mt-3 max-w-xs text-sm text-muted-foreground">
        Nothing is waiting on you. New matches and follow-ups will show up here.
      </p>
    );
  }
  return (
    <ol className="-mx-2 mt-1.5">
      {steps.map((step) => {
        const Icon = STEP_ICONS[step.kind];
        return (
          <li key={step.id}>
            <button
              type="button"
              onClick={() => onOpen(step)}
              className="group flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-[background-color,transform] duration-150 ease-out hover:bg-accent/70 active:scale-[0.99]"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors duration-150 group-hover:bg-primary group-hover:text-primary-foreground">
                <Icon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate text-sm font-medium">
                  {step.title}
                </span>
                <span dir="auto" className="block truncate text-xs text-muted-foreground">
                  {step.detail}
                </span>
              </span>
              <span className="num shrink-0 text-xs font-semibold text-primary">
                +{step.points}
                <span className="sr-only"> points</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 -translate-x-1 text-muted-foreground opacity-0 transition-[opacity,transform] duration-150 ease-out group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The top of the dashboard: where the candidate stands (level, points), how this week is
 * going (days, streak, goal), and what to do next. One panel with hairlines between its
 * parts, not three cards. If progress can't be loaded it shows the next steps alone.
 */
export function Momentum({
  steps,
  stepsLoading,
  onOpenStep,
}: {
  steps: NextStep[];
  stepsLoading: boolean;
  onOpenStep: (step: NextStep) => void;
}) {
  const { progress, unavailable, gain, fresh, setWeeklyGoal } = useProgress();
  const [milestonesOpen, setMilestonesOpen] = React.useState(false);
  const headingId = React.useId();

  const nextUp = (
    <div className="min-w-0 p-5 sm:p-6">
      <h3 className="label">Next up</h3>
      <NextUp steps={steps} loading={stepsLoading} onOpen={onOpenStep} />
    </div>
  );

  if (unavailable) {
    return (
      <section aria-labelledby={headingId} className="surface">
        <h2 id={headingId} className="sr-only">
          Next up
        </h2>
        {nextUp}
      </section>
    );
  }

  if (!progress) {
    return (
      <section
        aria-label="Your progress"
        className="surface grid grid-cols-1 gap-6 p-5 sm:p-6 lg:grid-cols-3"
      >
        <div className="flex items-center gap-5">
          <Skeleton className="h-32 w-32 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-4 w-20" />
          </div>
        </div>
        <Skeleton className="hidden h-28 lg:block" />
        <Skeleton className="hidden h-28 lg:block" />
      </section>
    );
  }

  const span = progress.nextLevelAt - progress.levelFloor;
  const toNext = progress.nextLevelAt - progress.points;
  const earned = progress.milestones.filter((m) => m.earned).length;
  const streak = streakLine(progress.streak);

  return (
    <>
      <section
        id="progress"
        aria-labelledby={headingId}
        className="surface grid scroll-mt-20 grid-cols-1 divide-y divide-border/70 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)] lg:divide-x lg:divide-y-0"
      >
        <h2 id={headingId} className="sr-only">
          Your progress
        </h2>

        {/* Where you stand. The first column: no divider before it (the heading above is
            hidden, and the dividers would count this as the second). */}
        <div className="flex items-center gap-5 !border-0 p-5 sm:p-6 lg:pr-8">
          <SignalDial
            level={progress.level}
            progress={span > 0 ? (progress.points - progress.levelFloor) / span : 0}
            week={progress.weekly.goal > 0 ? progress.weekly.sent / progress.weekly.goal : 0}
            pulse={gain?.id}
          />
          <div className="min-w-0">
            <p className="text-lg font-semibold leading-6 tracking-[-0.012em]">
              {progress.levelName}
            </p>
            <p className="relative mt-1 text-sm text-muted-foreground">
              <CountUp
                value={progress.points}
                from={0}
                className="num font-semibold text-foreground"
              />{" "}
              points
              {gain && (
                <span
                  key={gain.id}
                  aria-hidden="true"
                  className="num absolute -top-1 ml-2 animate-rise-out font-semibold text-primary"
                >
                  +{gain.points}
                </span>
              )}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <span className="num">{toNext.toLocaleString("en-US")}</span> to level{" "}
              {progress.level + 1}
            </p>
            <button
              type="button"
              onClick={() => setMilestonesOpen(true)}
              className="group -ml-2.5 mt-2.5 inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[0.8125rem] font-medium transition-[background-color,transform] duration-150 ease-out hover:bg-foreground/[0.06] active:scale-[0.97]"
            >
              Milestones
              <span className="num text-muted-foreground">
                {earned}/{progress.milestones.length}
              </span>
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground transition-transform duration-150 ease-out group-hover:translate-x-0.5" />
            </button>
          </div>
        </div>

        {/* How this week is going */}
        <div className="flex min-w-0 flex-col justify-between gap-4 p-5 sm:p-6">
          <div>
            <h3 className="label">This week</h3>
            <div className="mt-3">
              <Week week={progress.week} />
            </div>
            <div className="mt-3 flex items-start gap-2 text-sm">
              <Flame
                className={cn(
                  "mt-0.5 h-4 w-4 shrink-0",
                  progress.streak.days > 0
                    ? "fill-primary/15 text-primary"
                    : "text-muted-foreground",
                )}
              />
              <p className="min-w-0">
                <span className="font-semibold">{streak.lead}</span>
                <span className="block text-xs text-muted-foreground">{streak.rest}</span>
              </p>
            </div>
          </div>
          <WeeklyGoal weekly={progress.weekly} onChange={setWeeklyGoal} />
        </div>

        {nextUp}
      </section>
      {/* Beside the panel, not in it: the panel's dividers would rule a line across the dialog. */}
      <MilestonesDialog
        open={milestonesOpen}
        onClose={() => setMilestonesOpen(false)}
        progress={progress}
        fresh={fresh}
      />
    </>
  );
}
