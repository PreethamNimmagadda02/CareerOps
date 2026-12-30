import type { OnboardingState } from "./types";

/**
 * Whether the dashboard's setup checklist has done its job: the user can be matched and has seen
 * a first score. Roles that a later scan adds wait for a score too, but that is everyday use.
 */
export function isSetUp(o: OnboardingState): boolean {
  return (
    o.profile.done && o.keywords.done && o.scan.done && (o.evaluate.done || o.evaluate.count > 0)
  );
}

/** The button that scores the roles found. */
export function scoreLabel(pending: number): string {
  return pending === 0 ? "Score matches" : `Score ${pending} role${pending === 1 ? "" : "s"}`;
}
