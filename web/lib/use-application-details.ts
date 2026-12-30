"use client";

import * as React from "react";

import type { ApplicationDetails } from "./types";

/** How far a job's details are. */
export type DetailsState = ApplicationDetails | "loading" | "failed";

/**
 * The details of the jobs looked at, each read once. `read` asks for one job's, and again when the
 * last try failed. `forget` makes every job's be asked for anew (the list was refreshed); the ones
 * already here stay until their replacement arrives.
 */
export function useApplicationDetails() {
  const [details, setDetails] = React.useState<ReadonlyMap<string, DetailsState>>(new Map());
  const asked = React.useRef(new Set<string>());

  const read = React.useCallback(async (num: string) => {
    if (asked.current.has(num)) return;
    asked.current.add(num);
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
      setDetails((prev) => new Map(prev).set(num, data.details));
    } catch {
      asked.current.delete(num);
      mark("failed");
    }
  }, []);

  const forget = React.useCallback(() => asked.current.clear(), []);

  return { details, read, forget };
}
