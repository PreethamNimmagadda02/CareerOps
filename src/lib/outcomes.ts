// Do the jobs we grade highly get replies? Groups applications by the grade they
// had when the user applied, and counts how far each one got. Pure on purpose (no
// imports), so it can be tested without a database.

export interface OutcomeEvent {
  applicationId: string;
  /** AppStatus name, e.g. "Applied". */
  toStatus: string | null;
  recommendation: string | null;
  at: Date;
}

export interface OutcomeRow {
  grade: string;
  applied: number;
  replied: number;
  interviewed: number;
  offered: number;
}

const UNSCORED = "Unscored";

/** Grades in the order they are shown; any other grade follows, then "Unscored". */
const KNOWN_GRADES = ["APPLY_NOW", "APPLY_WITH_TWEAKS", "MONITOR", "SKIP"];

/** Moves that mean the candidate applied: a job can reach one straight from Evaluated. */
const APPLIED = new Set(["Applied", "Responded", "Interview", "Offer"]);
const REPLIED = new Set(["Responded", "Interview", "Offer", "Rejected"]);
const INTERVIEWED = new Set(["Interview", "Offer"]);

function gradeOf(recommendation: string | null): string {
  return recommendation === null || recommendation.trim() === "" ? UNSCORED : recommendation;
}

function rank(grade: string): number {
  if (grade === UNSCORED) return KNOWN_GRADES.length + 1;
  const known = KNOWN_GRADES.indexOf(grade);
  return known === -1 ? KNOWN_GRADES.length : known;
}

function compareGrades(a: string, b: string): number {
  const byRank = rank(a) - rank(b);
  if (byRank !== 0) return byRank;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * One row per grade that has at least one application. An application's grade is
 * the recommendation on its first move into Applied, Responded, Interview or
 * Offer (a job can skip straight to a reply or an interview); applications with
 * no such move are left out. A reply, interview or offer counts when it is that
 * first move or came after it.
 */
export function summariseOutcomes(events: OutcomeEvent[]): OutcomeRow[] {
  const byApplication = new Map<string, OutcomeEvent[]>();
  for (const event of events) {
    const list = byApplication.get(event.applicationId);
    if (list) list.push(event);
    else byApplication.set(event.applicationId, [event]);
  }

  const rows = new Map<string, OutcomeRow>();
  for (const list of byApplication.values()) {
    // Array.prototype.sort is stable, so events with the same time keep their input order.
    const ordered = [...list].sort((a, b) => a.at.getTime() - b.at.getTime());
    const appliedIndex = ordered.findIndex(
      (event) => event.toStatus !== null && APPLIED.has(event.toStatus),
    );
    if (appliedIndex === -1) continue;

    const grade = gradeOf((ordered[appliedIndex] as OutcomeEvent).recommendation);
    const fromApplied = ordered.slice(appliedIndex);
    const row = rows.get(grade) ?? { grade, applied: 0, replied: 0, interviewed: 0, offered: 0 };
    row.applied += 1;
    if (fromApplied.some((event) => event.toStatus !== null && REPLIED.has(event.toStatus))) {
      row.replied += 1;
    }
    if (fromApplied.some((event) => event.toStatus !== null && INTERVIEWED.has(event.toStatus))) {
      row.interviewed += 1;
    }
    if (fromApplied.some((event) => event.toStatus === "Offer")) row.offered += 1;
    rows.set(grade, row);
  }

  return [...rows.values()].sort((a, b) => compareGrades(a.grade, b.grade));
}
