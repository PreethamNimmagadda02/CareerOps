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
  /** The jobs asked for since the last `forget`, which starts a new set. */
  const asked = React.useRef(new Set<string>());

  const read = React.useCallback(async (num: string) => {
    const asks = asked.current;
    if (asks.has(num)) return;
    asks.add(num);
    /** Whether the job was asked for anew since, so that this answer comes too late. */
    const replaced = () => asked.current !== asks && asked.current.has(num);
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
      asks.delete(num);
      if (!replaced()) mark("failed");
    }
  }, []);

  const forget = React.useCallback(() => {
    asked.current = new Set();
  }, []);

  return { details, read, forget };
}
