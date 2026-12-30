"use client";

import * as React from "react";

import { useToast } from "@/components/ui/toast";
import {
  ALERTS_TICK_MS,
  alertsFromPoll,
  MARKED_SEEN_ANNOUNCEMENT,
  nextPollAction,
} from "@/lib/alerts-view";
import type { AlertItemView, AlertsResponse } from "@/lib/types";

interface AlertsContextValue {
  /** Every new match, not just the ones in `items`. */
  count: number;
  /** False until the server has said how many there are; `count` is 0 till then. */
  counted: boolean;
  /** The newest new matches, for the "New for you" strip. */
  items: AlertItemView[];
  /** True while "Mark all as seen" is saving. */
  marking: boolean;
  /** Ask for new matches now, whatever the poll timer says. */
  refresh: () => Promise<void>;
  /** "Mark all as seen": empties the strip and the badge once the server agrees. */
  markAllSeen: () => Promise<void>;
}

const AlertsContext = React.createContext<AlertsContextValue | null>(null);

/** Module-level so the time before the first answer and a cleared state share one value. */
const NO_ALERTS: AlertsResponse = { count: 0, items: [] };

export function useAlerts(): AlertsContextValue {
  const ctx = React.useContext(AlertsContext);
  if (!ctx) throw new Error("useAlerts must be used within an AlertsProvider");
  return ctx;
}

/**
 * Owns the new-match count and list behind the header badge and the "New for you"
 * strip. It polls `GET /api/alerts` every 5 minutes while the tab is visible: a timer
 * ticks every 30 seconds and a tab coming back into view checks at once, and each
 * check asks `nextPollAction` whether a poll is due.
 *
 * The count and the list come from one response and are stored as one value, so the
 * strip never shows a fresh count beside a stale list.
 */
export function AlertsProvider({
  initial,
  children,
}: {
  /** The answer that came with the page; null asks for one at once. */
  initial: AlertsResponse | null;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const [answer, setAlerts] = React.useState<AlertsResponse | null>(initial);
  const alerts = answer ?? NO_ALERTS;
  const counted = answer !== null;
  const [marking, setMarking] = React.useState(false);
  // Read out by the status region below. Clearing the strip removes the focused
  // button with it, so this is the only confirmation a screen reader gets.
  const [announcement, setAnnouncement] = React.useState("");
  /** Epoch ms of the last poll that was started, or null before the first. */
  const lastFetchedRef = React.useRef<number | null>(null);
  // Bumped by every poll and by "Mark all as seen". A response is stored only if
  // nothing newer has happened since its request went out, so a slow poll can't
  // bring back a list the user has just cleared.
  const generationRef = React.useRef(0);

  const refresh = React.useCallback(async () => {
    // Stamped before the request, so a failing server is asked again only when the
    // next poll is due rather than on every tick.
    lastFetchedRef.current = Date.now();
    const generation = ++generationRef.current;
    try {
      const res = await fetch("/api/alerts", { cache: "no-store" });
      const body: unknown = res.status === 200 ? await res.json() : null;
      const next = alertsFromPoll(res.status, body);
      if (next === null) {
        console.warn(`[alerts] could not check for new matches (HTTP ${res.status})`);
        return;
      }
      if (generation === generationRef.current) setAlerts(next);
    } catch (err) {
      // Non-fatal and not shown to the user: what is on screen stays, and the next
      // poll tries again. Only the error's name is logged, never a response body.
      console.warn(
        `[alerts] could not check for new matches (${err instanceof Error ? err.name : "unknown error"})`,
      );
    }
  }, []);

  const markAllSeen = React.useCallback(async () => {
    setMarking(true);
    // Emptied first, so marking a second time is announced again.
    setAnnouncement("");
    try {
      const res = await fetch("/api/alerts/seen", { method: "POST" });
      if (!res.ok) {
        toast.error("Couldn't clear the list", "Please try again.");
        return;
      }
      generationRef.current += 1; // drop any poll that is still in flight
      setAlerts(NO_ALERTS);
      setAnnouncement(MARKED_SEEN_ANNOUNCEMENT);
    } catch {
      // A network error: the list stays as it was, and the user is told so they can
      // try again.
      toast.error("Couldn't clear the list", "Please try again.");
    } finally {
      setMarking(false);
    }
  }, [toast]);

  const cameWithPage = initial !== null;
  React.useEffect(() => {
    if (cameWithPage) lastFetchedRef.current ??= Date.now();
    const check = () => {
      if (
        nextPollAction(document.visibilityState, lastFetchedRef.current, Date.now()) === "fetch"
      ) {
        void refresh();
      }
    };
    check();
    const timer = window.setInterval(check, ALERTS_TICK_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [refresh, cameWithPage]);

  const value = React.useMemo<AlertsContextValue>(
    () => ({ count: alerts.count, items: alerts.items, counted, marking, refresh, markAllSeen }),
    [alerts, counted, marking, refresh, markAllSeen],
  );

  return (
    <AlertsContext.Provider value={value}>
      {children}
      {/* Stays mounted, because the provider lives in the layout, so screen readers
          hear the announcement even though the strip itself is gone. */}
      <div role="status" className="sr-only">
        {announcement}
      </div>
    </AlertsContext.Provider>
  );
}
