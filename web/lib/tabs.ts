/** The dashboard's tabs, and which jobs belong under each. */
import { normalizeStatus } from "./status";
import type { Application } from "./types";

export const TABS = [
  { key: "all", label: "All" },
  { key: "apply", label: "Apply now" },
  { key: "evaluated", label: "Evaluated" },
  { key: "applied", label: "Applied" },
  { key: "interview", label: "Interview" },
  { key: "skip", label: "Skip" },
] as const;

export type TabKey = (typeof TABS)[number]["key"];

/**
 * Worth applying to: the evaluation's verdict when there is one, a strong score otherwise (rows
 * scored before verdicts were kept).
 */
export function isStrong(app: Pick<Application, "recommendation" | "score">): boolean {
  return app.recommendation ? app.recommendation === "APPLY_NOW" : (app.score ?? 0) >= 4;
}

/** Whether an application belongs under a given filter tab. */
export function inTab(app: Application, key: TabKey): boolean {
  const norm = normalizeStatus(app.status);
  if (key === "all") return true;
  if (key === "apply") return norm === "evaluated" && isStrong(app);
  if (key === "evaluated") {
    return norm === "evaluated" && (app.score !== null || app.recommendation !== null);
  }
  return norm === key;
}
