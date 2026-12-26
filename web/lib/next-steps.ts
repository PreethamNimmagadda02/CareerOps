/**
 * "Next up": the two or three things most worth doing now, picked from the candidate's own
 * jobs. Each one names a real job and opens its row. Pure, so the dashboard and the tests
 * share it.
 */
import { followUpState } from "../../src/lib/follow-up";
import { isBlocked } from "./eligibility-sort";
import { POINTS } from "./progress";
import { showsClosedNotice } from "./tracker-rules";
import { byScoreThenTrust } from "./trust-view";
import type { Application } from "./types";

export interface NextStep {
  /** Stable while the step stands, so the list doesn't re-animate on a refresh. */
  id: string;
  kind: "follow_up" | "tailor" | "apply";
  /** The job the step is about (`Application.num`). */
  app: string;
  title: string;
  detail: string;
  /** What doing it adds to the candidate's points. */
  points: number;
}

/** The most steps shown at once: a short list gets done, a long one gets ignored. */
export const MAX_NEXT_STEPS = 3;

const DAY_MS = 86_400_000;
/** Verdicts good enough to be worth tailoring a résumé for. */
const WORTH_TAILORING = ["APPLY_NOW", "APPLY_WITH_TWEAKS"];
/** A résumé is already made, or being made, in these states. */
const TAILOR_UNDERWAY = ["drafting", "rendering", "ready"];

/** A job still open to apply to: scored, not ruled out, and its posting still up. */
function isOpen(app: Application): boolean {
  return (
    app.normStatus === "evaluated" &&
    app.score !== null &&
    !isBlocked(app) &&
    !showsClosedNotice(app) &&
    app.trustLevel !== "low"
  );
}

/** The dashboard's "Apply now" rule: the verdict when there is one, a strong score otherwise. */
function isStrong(app: Application): boolean {
  return app.recommendation ? app.recommendation === "APPLY_NOW" : (app.score ?? 0) >= 4;
}

function daysSince(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  return Number.isNaN(then) ? null : Math.max(0, Math.floor((now.getTime() - then) / DAY_MS));
}

/**
 * The steps to show, most pressing first: a follow-up that is due (the longest wait), then
 * the best open match that has no tailored résumé yet, then the best open match to apply to.
 */
export function nextSteps(apps: readonly Application[], now: Date): NextStep[] {
  const steps: NextStep[] = [];

  const due = apps
    .map((app) => ({ app, state: followUpState(app, now) }))
    .filter(({ state }) => state.due)
    .sort((a, b) => (a.state.dueSince?.getTime() ?? 0) - (b.state.dueSince?.getTime() ?? 0));
  const first = due[0]?.app;
  if (first) {
    const waited = daysSince(first.appliedAt, now);
    const wait = waited === null ? "No reply yet." : `No reply in ${waited} days.`;
    const more = due.length - 1;
    steps.push({
      id: `follow_up:${first.num}`,
      kind: "follow_up",
      app: first.num,
      title: `Follow up with ${first.company}`,
      detail: more > 0 ? `${wait} ${more} more ${more === 1 ? "is" : "are"} due.` : wait,
      points: POINTS.followUp,
    });
  }

  const open = apps.filter(isOpen).sort(byScoreThenTrust);

  const toTailor = open.find(
    (app) =>
      WORTH_TAILORING.includes(app.recommendation ?? (isStrong(app) ? "APPLY_NOW" : "")) &&
      !app.tailoredPdf &&
      !TAILOR_UNDERWAY.includes(app.tailorStatus ?? ""),
  );
  if (toTailor) {
    steps.push({
      id: `tailor:${toTailor.num}`,
      kind: "tailor",
      app: toTailor.num,
      title: `Tailor your résumé for ${toTailor.company}`,
      detail: toTailor.role,
      points: POINTS.tailored,
    });
  }

  const toApply = open.find(isStrong);
  if (toApply) {
    steps.push({
      id: `apply:${toApply.num}`,
      kind: "apply",
      app: toApply.num,
      title: `Apply to ${toApply.company}`,
      detail: `${toApply.role} · scored ${(toApply.score as number).toFixed(1)} of 5`,
      points: POINTS.application,
    });
  }

  return steps.slice(0, MAX_NEXT_STEPS);
}
