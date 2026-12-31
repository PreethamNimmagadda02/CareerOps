"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check, Lock, MapPin, Pencil, Radar, RotateCw, Sparkles } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Confetti } from "@/components/ui/confetti";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { seenScoreCookie } from "@/lib/seen-score";
import { isSetUp, scoreLabel } from "@/lib/setup";
import { cn } from "@/lib/utils";
import type { OnboardingState } from "@/lib/types";
import type { PipelineCommand } from "@/lib/pipeline";

/**
 * The dashboard collapses `OnboardingState`'s 4 backend gates (profile,
 * keywords, scan, evaluate) into 3 visible steps — "keywords" (Job preferences
 * prefs) is folded into "profile" since both now live on the same profile
 * page, with nothing left on the dashboard to separately manage.
 */
type DashboardStep = "profile" | "scan" | "evaluate";

interface LaunchPadProps {
  onboarding: OnboardingState | null;
  loading: boolean;
  /** The best score whose celebration the user closed before, from the cookie. */
  seenScore: number | null;
  /** The pipeline command currently running, if any. */
  running: PipelineCommand | null;
  /** 0–100 for the step the current run is on, or null while its length isn't known. */
  percent: number | null;
  progressLabel: string | null;
  onRun: (command: PipelineCommand) => void;
}

const COPY: Record<DashboardStep, { title: string; help: string }> = {
  profile: { title: "Add your profile", help: "Upload your résumé — we fill in the rest." },
  scan: { title: "Find open roles", help: "Search job boards for roles that match." },
  evaluate: { title: "Score your matches", help: "Rate each role against your CV." },
};

const ORDER: DashboardStep[] = ["profile", "scan", "evaluate"];

type StepStatus = "done" | "current" | "todo" | "locked";

/** Which step a running pipeline command belongs to. */
function runningStep(running: PipelineCommand | null): DashboardStep | null {
  if (!running) return null;
  if (running === "scan:fallback") return "scan";
  if (running.startsWith("evaluate")) return "evaluate";
  return null;
}

/**
 * How far the current run is: the step it is on and, once the run counts, a bar that fills. Until
 * then the bar only shows that something is happening. Renders nothing when nothing runs, so
 * callers don't need their own guards.
 */
export function RunProgress({
  percent,
  progressLabel,
  className,
}: {
  percent: number | null;
  progressLabel: string | null;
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
      <p className="num mt-1.5 truncate text-xs text-muted-foreground">
        {progressLabel}
        {percent !== null && ` · ${percent}%`}
      </p>
    </div>
  );
}

/**
 * The two things the pipeline can be asked to do once setup is done: look for new roles,
 * and score the ones not scored yet. They sit in the page's heading, with the live
 * progress of a run under them.
 */
export function PipelineActions({
  pending,
  running,
  percent,
  progressLabel,
  onRun,
}: Pick<LaunchPadProps, "running" | "percent" | "progressLabel" | "onRun"> & {
  /** How many roles wait for a score. The button that gives it leads while there are any. */
  pending: number;
}) {
  const active = runningStep(running);
  const busy = running !== null;
  return (
    <div className="flex flex-col sm:items-end">
      <div className="flex items-center gap-2">
        <Button
          variant={pending > 0 ? "default" : "outline"}
          size="sm"
          onClick={() => onRun("evaluate:all")}
          disabled={busy}
        >
          {active === "evaluate" ? (
            <Spinner className="h-3.5 w-3.5" decorative />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {active === "evaluate" ? "Scoring…" : scoreLabel(pending)}
        </Button>
        <Button
          variant={pending > 0 ? "outline" : "default"}
          size="sm"
          onClick={() => onRun("scan:fallback")}
          disabled={busy}
        >
          {active === "scan" ? (
            <Spinner className="h-3.5 w-3.5" decorative />
          ) : (
            <Radar className="h-3.5 w-3.5" />
          )}
          {active === "scan" ? "Scanning…" : "Find new roles"}
        </Button>
      </div>
      <RunProgress percent={percent} progressLabel={progressLabel} />
    </div>
  );
}

interface StepView {
  key: DashboardStep;
  index: number;
  status: StepStatus;
  done: boolean;
  summary: string | null;
  lockedReason: string | null;
  ctaLabel: string;
  busy: boolean;
}

function buildSteps(o: OnboardingState, running: PipelineCommand | null): StepView[] {
  const active = runningStep(running);
  // The backend's "keywords" gate (Job preferences) has no dashboard
  // surface of its own anymore — it's folded into "profile", so the profile
  // step isn't done (and is the one the user should act on) until both are.
  const uiNextStep = o.nextStep === "keywords" ? "profile" : o.nextStep;

  return ORDER.map((key, index) => {
    const done = key === "profile" ? o.profile.done && o.keywords.done : o[key].done;

    let locked = false;
    let lockedReason: string | null = null;
    if (key === "scan" && !done && (!o.profile.done || !o.keywords.done)) {
      locked = true;
      lockedReason = "Complete your profile first";
    } else if (key === "evaluate") {
      if (!o.profile.done || !o.keywords.done) {
        locked = true;
        lockedReason = "Complete your profile first";
      } else if (!o.scan.done) {
        locked = true;
        lockedReason = "Find roles with a scan first";
      }
    }

    let status: StepStatus;
    if (done) status = "done";
    else if (locked) status = "locked";
    else if (uiNextStep === key) status = "current";
    else status = "todo";

    let summary: string | null = null;
    if (done) {
      if (key === "profile") summary = "Ready";
      else if (key === "scan") summary = `${o.scan.count} role${o.scan.count === 1 ? "" : "s"}`;
      else summary = `${o.evaluate.count} scored`;
    }

    const ctaLabel =
      key === "profile"
        ? done
          ? "Edit"
          : "Set up profile"
        : key === "scan"
          ? done
            ? "Scan again"
            : "Run scan"
          : done
            ? "Score again"
            : "Score roles";

    return {
      key,
      index,
      status,
      done,
      summary,
      lockedReason,
      ctaLabel,
      busy: active === key,
    };
  });
}

function Indicator({ step }: { step: StepView }) {
  const base =
    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-300";
  if (step.busy) {
    return (
      <span className={cn(base, "bg-primary/10 text-primary")}>
        <Spinner className="h-3.5 w-3.5" decorative />
      </span>
    );
  }
  if (step.status === "done") {
    return (
      <span className={cn(base, "bg-foreground text-background")}>
        <Check className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
    );
  }
  if (step.status === "locked") {
    return (
      <span className={cn(base, "border border-dashed border-input text-muted-foreground")}>
        <Lock className="h-3 w-3" />
      </span>
    );
  }
  if (step.status === "current") {
    return <span className={cn(base, "num bg-primary text-primary-foreground")}>{step.index + 1}</span>;
  }
  return (
    <span className={cn(base, "num border border-input text-muted-foreground")}>{step.index + 1}</span>
  );
}

function StepAction({
  step,
  busyAny,
  onRun,
}: {
  step: StepView;
  busyAny: boolean;
  onRun: (command: PipelineCommand) => void;
}) {
  // Locked steps explain why instead of offering an action.
  if (step.status === "locked") return null;

  const primary = step.status === "current";
  // The leading glyph for each step's button (re-run steps get a refresh arrow).
  const StepIcon =
    step.key === "profile"
      ? Pencil
      : step.done
        ? RotateCw
        : step.key === "scan"
          ? Radar
          : Sparkles;
  const icon = <StepIcon className="h-3.5 w-3.5" />;

  // Profile (which now also covers Job preferences) is a navigation;
  // everything else is an in-place action.
  if (step.key === "profile") {
    return (
      <Link
        href="/profile"
        prefetch={false}
        className={cn(
          buttonVariants({ variant: primary ? "default" : step.done ? "ghost" : "outline", size: "sm" }),
        )}
      >
        {step.done ? icon : null}
        {step.ctaLabel}
        {primary && <ArrowRight className="h-3.5 w-3.5" />}
      </Link>
    );
  }

  const onClick = step.key === "scan" ? () => onRun("scan:fallback") : () => onRun("evaluate:all");

  const isPipeline = step.key === "scan" || step.key === "evaluate";
  const disabled = isPipeline && (busyAny || step.busy);

  return (
    <Button
      variant={primary ? "default" : step.done ? "ghost" : "outline"}
      size="sm"
      onClick={onClick}
      disabled={disabled}
    >
      {step.busy ? <Spinner className="h-3.5 w-3.5" decorative /> : icon}
      {step.busy ? (step.key === "scan" ? "Scanning…" : "Scoring…") : step.ctaLabel}
      {primary && !step.busy && <ArrowRight className="h-3.5 w-3.5" />}
    </Button>
  );
}

// The score closed since this page was opened. Back shows the dashboard as it first came, with the
// cookie's older score.
let closedScore: number | null = null;

/** Ease-out count-up from 0 → target over `duration` ms. The reward animation. */
function useCountUp(target: number | null, duration = 800): number {
  const [value, setValue] = React.useState(0);
  React.useEffect(() => {
    if (target == null) return;
    let raf = 0;
    let start: number | null = null;
    const tick = (t: number) => {
      if (start == null) start = t;
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3); // ease-out cubic
      setValue(target * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else setValue(target);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

export function LaunchPad({
  onboarding,
  seenScore,
  loading,
  running,
  percent,
  progressLabel,
  onRun,
}: LaunchPadProps) {
  const [seen, setSeen] = React.useState<number | null>(closedScore ?? seenScore);
  // Safari keeps a cookie written here for a week only, so each visit writes it again.
  React.useEffect(() => {
    if (seen !== null) document.cookie = seenScoreCookie(seen, window.location.protocol === "https:");
  }, [seen]);
  // Hooks must run unconditionally, so drive the count-up before any early
  // return; it's only rendered in the reveal branch below.
  const revealScore = useCountUp(onboarding?.topScore ?? null);

  if (!onboarding) {
    if (!loading) return null;
    return (
      <Card className="p-5 sm:p-6">
        <Skeleton className="mb-5 h-4 w-48" />
        <div className="space-y-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-7 w-7 rounded-full" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </div>
      </Card>
    );
  }

  const steps = buildSteps(onboarding, running);
  const doneCount = steps.filter((s) => s.done).length;
  const busyAny = running !== null;
  const strong = onboarding.evaluate.strong;
  // A strong match we haven't celebrated yet — fires once per new personal best.
  const hasNewBest =
    onboarding.topScore != null && (seen == null || onboarding.topScore > seen);

  const dismissReveal = () => {
    if (onboarding.topScore == null) return;
    closedScore = onboarding.topScore;
    setSeen(closedScore);
  };

  // ── Setup is done: a reframe, a reveal, or nothing (in priority order). ──
  if (isSetUp(onboarding)) {
    // Both sum up a finished run, so they wait until every role is scored.
    if (!onboarding.complete) return null;
    // R5 — Weak-scan reframe: setup is done, but nothing cleared the bar.
    // For a career-switcher, "0 matches" reads as "I'm unqualified" — so frame
    // the empty result as the product doing its job (screening out noise), and
    // always offer a way to widen the net rather than a dead end.
    if (strong === 0) {
      return (
        <Card className="animate-fade-in-up p-5 sm:p-6">
          <h2 className="h-section">Nothing cleared your bar yet, and that&apos;s the point.</h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            We screened {onboarding.scan.count} role{onboarding.scan.count === 1 ? "" : "s"}; none
            were strong matches. We&apos;d rather show you zero great roles than a pile of mediocre
            ones. Widen the net and we&apos;ll keep looking.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link href="/profile" prefetch={false} className={cn(buttonVariants({ variant: "default", size: "sm" }))}>
              <MapPin className="h-3.5 w-3.5" /> Widen locations
            </Link>
            <Button variant="outline" size="sm" onClick={() => onRun("scan:fallback")} disabled={busyAny}>
              {runningStep(running) === "scan" ? (
                <Spinner className="h-3.5 w-3.5" decorative />
              ) : (
                <RotateCw className="h-3.5 w-3.5" />
              )}
              Scan again
            </Button>
          </div>
          <RunProgress percent={percent} progressLabel={progressLabel} />
        </Card>
      );
    }

    // R4 — Reveal payoff: end the activation flow on a peak, not a to-do list.
    // The score counts up from 0 as the reward. (A real social-proof line
    // — "beats X% of applicants for roles like this" — belongs here too, but is
    // gated on a benchmark data source that doesn't exist yet; omitted rather
    // than faked.)
    if (hasNewBest) {
      const top = onboarding.topScore as number;
      return (
        <Card className="animate-fade-in-up overflow-hidden p-5 sm:p-6">
          <Confetti fire count={60} />
          <div className="flex flex-wrap items-center gap-5">
            <div className="flex h-16 w-16 shrink-0 animate-pop flex-col items-center justify-center rounded-2xl bg-foreground text-background">
              <span className="num text-xl font-semibold leading-none">{revealScore.toFixed(1)}</span>
              <span className="mt-1 text-[0.625rem] font-medium opacity-70">of 5</span>
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="h-section">
                We found {strong} role{strong === 1 ? "" : "s"} that fit you.
              </h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Your top match scores {top.toFixed(1)} of 5. The rest are in your pipeline below.
              </p>
            </div>
            <Button size="sm" onClick={dismissReveal} className="shrink-0">
              See my matches <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </Card>
      );
    }

    // Steady state: the page's heading carries the pipeline's two actions.
    return null;
  }

  // ── Activation state: guided checklist with a single highlighted next step. ──
  const headline =
    onboarding.nextStep === "profile"
      ? "Let's set up your job search"
      : "Finish setup to see your matches";

  return (
    <Card className="animate-fade-in-up p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="h-section">{headline}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Do the highlighted step next. The rest unlock as you go.
          </p>
        </div>
        <p className="num text-sm text-muted-foreground" aria-label={`${doneCount} of ${steps.length} steps done`}>
          <span className="font-semibold text-foreground">{doneCount}</span> / {steps.length}
        </p>
      </div>

      <ol className="mt-5">
        {steps.map((step, i) => (
          <li key={step.key} className="relative flex gap-4 pb-5 last:pb-0">
            {/* The line that joins a step to the next one, filled once the step is done. */}
            {i < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute bottom-0 left-[13px] top-8 w-px transition-colors duration-300",
                  step.done ? "bg-foreground/60" : "bg-border",
                )}
              />
            )}
            <Indicator step={step} />
            <div
              className={cn(
                "flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2",
                step.status === "locked" && "opacity-60",
              )}
            >
              <div className="min-w-0">
                <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
                  {COPY[step.key].title}
                  {step.summary && (
                    <span className="num text-xs font-normal text-muted-foreground">{step.summary}</span>
                  )}
                </p>
                <p className="text-sm text-muted-foreground">
                  {step.status === "locked" ? step.lockedReason : COPY[step.key].help}
                </p>
                {/* Not gated on onboarding.complete: `onboarding` is a snapshot
                    fetched on load and after a run, so during the very run that
                    would flip it true (e.g. the first evaluate that clears the
                    last N/A score) it's still stale-false for the run's whole
                    duration — which silently hid the bar for exactly the
                    pre-completion runs a user watches most closely. `step.busy`
                    alone is what actually means "this step is running now". */}
                {step.busy && <RunProgress percent={percent} progressLabel={progressLabel} />}
              </div>
              <div className="shrink-0">
                <StepAction step={step} busyAny={busyAny} onRun={onRun} />
              </div>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
