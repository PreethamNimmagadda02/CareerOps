"use client";

import * as React from "react";

import type { ApplicationDetails } from "./types";

/** How far a job's details are. */
export type DetailsState = ApplicationDetails | "loading" | "failed";

/**
 * The details of the jobs looked at, each read once. `read` asks for one job's, and again when the
 * last try failed. `forget` makes these jobs' be asked for anew (they were scored), or every job's
 * (the list was refreshed); the ones already here stay until their replacement arrives.
 */
export function useApplicationDetails() {
  const [details, setDetails] = React.useState<ReadonlyMap<string, DetailsState>>(new Map());
  /** The newest question about each job, until it is forgotten. */
  const asked = React.useRef(new Map<string, symbol>());

  const read = React.useCallback(async (num: string) => {
    if (asked.current.has(num)) return;
    const mine = Symbol(num);
    asked.current.set(num, mine);
    /** Whether the job was asked for anew since, so that this answer comes too late. */
    const replaced = () => (asked.current.get(num) ?? mine) !== mine;
    /** Takes the place of anything but details that were read before. */
    const mark = (state: "loading" | "failed") =>
      setDetails((prev) => {
        const known = prev.get(num);
        return typeof known === "object" ? prev : new Map(prev).set(num, state);
      });
    mark("loading");
    try {
      const res = await fetch(`/api/applications/${num}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { details: ApplicationDetails };
      if (!replaced()) setDetails((prev) => new Map(prev).set(num, data.details));
    } catch {
      if (replaced()) return;
      asked.current.delete(num);
      mark("failed");
    }
  }, []);

  const forget = React.useCallback((nums?: readonly string[]) => {
    if (nums) for (const num of nums) asked.current.delete(num);
    else asked.current.clear();
  }, []);

  return { details, read, forget };
}
