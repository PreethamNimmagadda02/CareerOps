/**
 * Parse the pipeline's rolling plain-text `log` (the only progress signal the
 * job API exposes — there is no structured payload) into the handful of real
 * numbers the onboarding scan screen renders live.
 *
 * We only ever surface counts the CLIs actually print, so the telemetry never
 * shows a fabricated figure. Lines matched (from src/cli/scan.ts, evaluate.ts,
 * url-validator.ts):
 *   📚 Matching against {n} active postings ...
 *   📊 {total} postings → {relevant} relevant, {shortlist} high-signal (...)
 *   ➕ Added {n} new shortlisted job(s) ...
 *   No new jobs to add ...
 *   📊 Score: {n}/5
 *   📊 {evaluated} evaluated  {skipped} skipped  {unreadable} unreadable  {errors} errors
 *   📊 Progress: {done}/{total} {unit} — e.g. "postings scanned", "openings
 *     checked", "roles evaluated". A run can emit more than one such phase in
 *     sequence (e.g. scan's corpus sweep, then its URL-validation pass); the
 *     last one printed is always the current phase.
 */
export interface ScanTelemetry {
  /** Active postings in the corpus the scan matched against. */
  corpus: number | null;
  /** Total postings considered this run. */
  total: number | null;
  /** Postings that passed relevance filtering. */
  relevant: number | null;
  /** High-signal shortlist size. */
  shortlist: number | null;
  /** Roles the scan added to the user's list, once it has said so. */
  added: number | null;
  /** How many roles have been scored so far (counted `Score: n/5` lines). */
  scored: number;
  /** Highest score seen so far, or null before any score lands. */
  topScore: number | null;
  /** Final evaluated count from the summary line, once printed. */
  evaluated: number | null;
  /** Roles left without a score because their call or save failed, from the same line. */
  errors: number | null;
  /**
   * Items completed so far in the run's current per-item phase (scan's
   * corpus sweep, its URL-validation pass, or evaluate's per-job loop), from
   * the last `Progress: n/total unit` line. Null before any such line has
   * appeared (e.g. when there's nothing to process).
   */
  progressDone: number | null;
  /** The denominator for `progressDone`. Null under the same conditions. */
  progressTotal: number | null;
  /**
   * The trailing unit phrase from that same line (e.g. "postings scanned",
   * "openings checked", "roles evaluated") — lets the UI label the count without
   * hardcoding it against the command name, since one run can move through
   * more than one phase. Null under the same conditions as `progressDone`.
   */
  progressUnit: string | null;
}

export function parseScanTelemetry(log: string): ScanTelemetry {
  const t: ScanTelemetry = {
    corpus: null,
    total: null,
    relevant: null,
    shortlist: null,
    added: null,
    scored: 0,
    topScore: null,
    evaluated: null,
    errors: null,
    progressDone: null,
    progressTotal: null,
    progressUnit: null,
  };
  if (!log) return t;

  const corpus = log.match(/Matching against\s+(\d+)\s+active postings/);
  if (corpus) t.corpus = Number(corpus[1]);

  const funnel = log.match(/(\d+)\s+postings\s*→\s*(\d+)\s+relevant,\s*(\d+)\s+high-signal/);
  if (funnel) {
    t.total = Number(funnel[1]);
    t.relevant = Number(funnel[2]);
    t.shortlist = Number(funnel[3]);
  }

  const added = log.match(/Added\s+(\d+)\s+new shortlisted job/);
  if (added) t.added = Number(added[1]);
  else if (log.includes("No new jobs to add")) t.added = 0;

  const scores = [...log.matchAll(/Score:\s*([\d.]+)\s*\/\s*5/g)];
  t.scored = scores.length;
  for (const m of scores) {
    const v = parseFloat(m[1]);
    if (!Number.isNaN(v) && (t.topScore === null || v > t.topScore)) t.topScore = v;
  }

  const summary = log.match(
    /(\d+)\s+evaluated\s+\d+\s+skipped\s+\d+\s+unreadable\s+(\d+)\s+errors/,
  );
  if (summary) {
    t.evaluated = Number(summary[1]);
    t.errors = Number(summary[2]);
  }

  const progressMatches = [...log.matchAll(/Progress:\s*(\d+)\/(\d+)\s+([^\n]+)/g)];
  if (progressMatches.length) {
    const last = progressMatches[progressMatches.length - 1];
    t.progressDone = Number(last[1]);
    t.progressTotal = Number(last[2]);
    t.progressUnit = last[3].trim();
  }

  return t;
}
