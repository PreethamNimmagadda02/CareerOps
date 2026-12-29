/**
 * What the onboarding scan screen does after a pipeline run attempt ends.
 * Pure, so the rules are testable apart from the React effects that apply
 * them (components/onboarding/onboarding-flow.tsx).
 */
import type { PipelineCommand } from "./pipeline";
import type { OnboardingState } from "./types";

/**
 * How a run attempt ended. "refused" means it never started: the server
 * turned it down (rate limit, a missing prerequisite) or the request failed.
 */
export type RunOutcome = "succeeded" | "failed" | "canceled" | "refused";

/**
 * Next step for the scan screen: show results, start scoring, say that no role fits the
 * preferences, or wait for a click.
 */
export type ChainStep = "done" | "score" | "empty" | "idle";

export interface ChainState {
  scanDone: boolean;
  evaluateDone: boolean;
  /** Roles that have a score. */
  scoredCount: number;
}

/**
 * After a run the page watched ends: score straight after a successful scan;
 * after scoring, show what was scored. Never start scoring again on its own.
 * Roles it couldn't score (a page it couldn't read, a model error) would make
 * that loop forever, and retrying a refused start at once is how a rate limit
 * became a burst of requests. A refused, failed or canceled run goes back to
 * the button; the toast already said why. A run that worked and left no roles
 * says so: the button alone would only find nothing again.
 */
export function stepAfterRun(
  finished: PipelineCommand,
  outcome: RunOutcome,
  state: ChainState,
): ChainStep {
  if (state.evaluateDone) return "done";
  if (outcome !== "succeeded") return "idle";
  if (!state.scanDone) return "empty";
  return finished === "scan:fallback" ? "score" : "done";
}

/**
 * The screen shows a live stage but no run is attached: it finished before
 * this page could follow it. A scan that finished unseen still gets its roles
 * scored, once; scoring that finished unseen shows its results.
 */
export function stepAfterUnseenRun(
  stage: "scanning" | "scoring",
  state: ChainState,
): ChainStep {
  if (state.evaluateDone) return "done";
  if (!state.scanDone) return "idle";
  if (stage === "scanning") return "score";
  return state.scoredCount > 0 ? "done" : "idle";
}

/**
 * Whether the user can leave setup for the command center: every step is done, or all but the
 * last and some roles have a score. The rest may have none because the AI service refused them;
 * waiting for those would send the user back to the scan for as long as it does.
 */
export function canFinish(state: OnboardingState): boolean {
  if (state.complete) return true;
  return (
    state.profile.done && state.keywords.done && state.scan.done && state.evaluate.count > 0
  );
}
