/**
 * Where a user wants to do the work: from home, on site, or either. Stored as two answers in the
 * job preferences (`remote_ok`, and `remote_only` when nothing else will do), which the scan reads.
 * Pure: the browser imports this too.
 */
import type { MatchingPrefs } from "../../src/lib/profile-store";

export type WorkSetup = "either" | "remote" | "on_site";

/** The choices as the forms list them, each with what it does to a scan. */
export const WORK_SETUPS: ReadonlyArray<{ key: WorkSetup; label: string; effect: string }> = [
  {
    key: "either",
    label: "Remote or on site",
    effect: "Jobs in your preferred locations, and remote jobs open to where you live.",
  },
  {
    key: "remote",
    label: "Remote only",
    effect: "Only remote jobs, open to where you live or to a preferred location.",
  },
  {
    key: "on_site",
    label: "On site or hybrid only",
    effect: "Only jobs in your preferred locations. Remote jobs are left out.",
  },
];

/** The stored choice. Remote work counts as welcome until it is turned off. */
export function setupOf(matching: Partial<MatchingPrefs> | undefined): WorkSetup {
  if (matching?.remote_ok === false) return "on_site";
  return matching?.remote_only ? "remote" : "either";
}

/** The two stored answers for a choice; `remote_only` is there only when it is true. */
export function setupPrefs(setup: WorkSetup): Pick<MatchingPrefs, "remote_ok" | "remote_only"> {
  return {
    remote_ok: setup !== "on_site",
    ...(setup === "remote" ? { remote_only: true } : {}),
  };
}

/** `matching` with the choice changed and everything else kept. */
export function withSetup<T extends Partial<MatchingPrefs>>(matching: T, setup: WorkSetup): T {
  const { remote_only: _dropped, ...rest } = matching;
  return { ...rest, ...setupPrefs(setup) } as T;
}
