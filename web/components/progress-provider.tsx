"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

import { Confetti } from "@/components/ui/confetti";
import { useToast } from "@/components/ui/toast";
import {
  cleanWeeklyGoal,
  DEFAULT_WEEKLY_GOAL,
  levelName,
  mostSeen,
  progressGain,
  type ProgressView,
} from "@/lib/progress";

/** Where the browser keeps the weekly goal. Listed in the privacy notice. */
export const WEEKLY_GOAL_KEY = "careerops:weekly-goal";

/** How old the loaded progress may be before coming back to the tab reloads it. */
const STALE_MS = 5 * 60_000;
/** How long "+50" stays beside the level before it is cleared. */
const GAIN_SHOWN_MS = 1800;
/** Milestones big enough for confetti; the rest get a quiet message. */
const BIG_MILESTONES = ["interview-1", "offer-1"];

interface ProgressContextValue {
  /** Null until the first load, and for good if that load fails (see `unavailable`). */
  progress: ProgressView | null;
  /** The first load failed: show the page without the progress panel, not a placeholder. */
  unavailable: boolean;
  /** Points just earned, to show once. `id` changes with each gain. */
  gain: { id: number; points: number } | null;
  /** Milestones earned since the page opened, for their one-time shine. */
  fresh: readonly string[];
  /** Reloads after the candidate did something that may have earned points. */
  refresh: () => Promise<void>;
  setWeeklyGoal: (goal: number) => void;
}

const ProgressContext = React.createContext<ProgressContextValue | null>(null);

export function useProgress(): ProgressContextValue {
  const value = React.useContext(ProgressContext);
  if (!value) throw new Error("useProgress must be used within a ProgressProvider");
  return value;
}

/**
 * Loads the candidate's progress once for the whole signed-in app, and notices what a
 * reload added: points (shown beside the level), a new level or a milestone (a message, and
 * confetti for the big ones). Only a change seen while the page is open is celebrated, so
 * opening the app never replays an old one.
 */
export function ProgressProvider({
  initial,
  children,
}: {
  /** The progress that came with the page, for the usual weekly goal; null asks for it. */
  initial: ProgressView | null;
  children: React.ReactNode;
}) {
  const toast = useToast();
  // Onboarding has no progress to show yet, and its header carries no level.
  const active = usePathname() !== "/onboarding";
  // Finishing it earns the first points, so what came with that page is old by the next one.
  const cameWith = React.useRef(active ? initial : null).current;

  const [progress, setProgress] = React.useState<ProgressView | null>(cameWith);
  const [unavailable, setUnavailable] = React.useState(false);
  const [gain, setGain] = React.useState<ProgressContextValue["gain"]>(null);
  const [fresh, setFresh] = React.useState<string[]>([]);
  const [confetti, setConfetti] = React.useState(false);
  const [announcement, setAnnouncement] = React.useState("");

  const lastRef = React.useRef<ProgressView | null>(cameWith);
  const goalRef = React.useRef(DEFAULT_WEEKLY_GOAL);
  const loadedAtRef = React.useRef(0);
  const gainIdRef = React.useRef(0);
  const gainTimerRef = React.useRef<number | undefined>(undefined);

  const refresh = React.useCallback(async () => {
    try {
      const res = await fetch(`/api/progress?goal=${goalRef.current}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = ((await res.json()) as { progress: ProgressView }).progress;
      const before = lastRef.current;
      lastRef.current = before ? mostSeen(before, next) : next;
      loadedAtRef.current = Date.now();
      setProgress(next);
      setUnavailable(false);
      if (!before) return;

      const earned = progressGain(before, next);
      if (earned.points > 0) {
        setGain({ id: ++gainIdRef.current, points: earned.points });
        setAnnouncement(
          `${earned.points} points earned. ${next.points.toLocaleString("en-US")} in total.`,
        );
        window.clearTimeout(gainTimerRef.current);
        gainTimerRef.current = window.setTimeout(() => setGain(null), GAIN_SHOWN_MS);
      } else {
        // Nothing gained, or points taken back: the last gain is no longer the news.
        setAnnouncement("");
      }
      const titles = earned.milestones.map((m) => m.title).join(", ");
      if (earned.level !== null) {
        toast.success(
          `Level ${earned.level} · ${levelName(earned.level)}`,
          titles ? `Milestone earned: ${titles}` : "You moved up a level.",
        );
      } else if (titles) {
        toast.success("Milestone earned", titles);
      }
      if (earned.milestones.length > 0) {
        setFresh((ids) => [...ids, ...earned.milestones.map((m) => m.id)]);
      }
      if (earned.level !== null || earned.milestones.some((m) => BIG_MILESTONES.includes(m.id))) {
        setConfetti(true);
      }
    } catch {
      // The panel keeps what it showed, or stays away. Progress is never worth an error message.
      if (!lastRef.current) setUnavailable(true);
    }
  }, [toast]);

  /** Puts a goal beside the progress that is here, which counts the same whatever the goal. */
  const showGoal = React.useCallback((goal: number) => {
    goalRef.current = goal;
    const withGoal = (p: ProgressView | null) =>
      p && p.weekly.goal !== goal ? { ...p, weekly: { ...p.weekly, goal } } : p;
    lastRef.current = withGoal(lastRef.current);
    setProgress(withGoal);
  }, []);

  React.useEffect(() => {
    if (!active) return;
    showGoal(cleanWeeklyGoal(window.localStorage.getItem(WEEKLY_GOAL_KEY)));
    if (cameWith && loadedAtRef.current === 0) loadedAtRef.current = Date.now();
    else void refresh();
    return () => window.clearTimeout(gainTimerRef.current);
  }, [active, cameWith, refresh, showGoal]);

  // A tab left open overnight would show yesterday's week and streak.
  React.useEffect(() => {
    if (!active) return;
    const onFocus = () => {
      if (Date.now() - loadedAtRef.current > STALE_MS) void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, refresh]);

  const setWeeklyGoal = React.useCallback((goal: number) => {
    const clean = cleanWeeklyGoal(goal);
    window.localStorage.setItem(WEEKLY_GOAL_KEY, String(clean));
    showGoal(clean);
  }, [showGoal]);

  const value = React.useMemo<ProgressContextValue>(
    () => ({
      progress: active ? progress : null,
      unavailable,
      gain,
      fresh,
      refresh,
      setWeeklyGoal,
    }),
    [active, progress, unavailable, gain, fresh, refresh, setWeeklyGoal],
  );

  return (
    <ProgressContext.Provider value={value}>
      {children}
      <Confetti fire={confetti} count={60} onDone={() => setConfetti(false)} />
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </ProgressContext.Provider>
  );
}
