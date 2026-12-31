/**
 * What the dashboard says about a scan or scoring run while it goes on: one line, and how far it
 * is when that is known. A run moves through steps; each line names the step in the user's words.
 *
 * Only counts the run itself reported are shown. A step whose length isn't known has no percent,
 * and its bar says "working" instead of making a number up. Pure.
 */
import type { PipelineCommand } from "./pipeline";
import type { ScanTelemetry } from "./scan-telemetry";

export interface RunProgressView {
  /** 0–100, or null while the step's length isn't known. */
  percent: number | null;
  label: string;
}

/** After this long in the queue the line says so: the run isn't stuck, it hasn't been picked up. */
export const LONG_WAIT_MS = 20_000;

const count = (value: number): string => value.toLocaleString("en-US");

export function isScan(command: PipelineCommand): boolean {
  return command === "scan:fallback";
}

export function runProgress(
  command: PipelineCommand,
  /** How long the run has been waiting to be picked up; null once it has started. */
  waitedMs: number | null,
  tel: ScanTelemetry,
): RunProgressView {
  if (waitedMs !== null) {
    return {
      percent: null,
      label: waitedMs >= LONG_WAIT_MS ? "Still waiting for its turn" : "Waiting to start",
    };
  }

  const { progressDone: done, progressTotal: total, progressUnit: unit } = tel;
  // The scan compares every opening in a second or two, so a bar for it would fill and then start
  // again for the step that takes the time.
  if (done !== null && total !== null && unit !== null && total > 0 && unit !== "postings scanned") {
    // Scoring reads the descriptions it is missing first. A full bar here would start again too.
    if (unit === "descriptions read") {
      return { percent: null, label: `Reading job descriptions: ${count(done)} of ${count(total)}` };
    }
    // The last count is in, and what is left is short: store the matches, or work out the order.
    if (isScan(command) && done >= total) return { percent: 100, label: "Saving your matches" };
    return {
      percent: Math.min(100, Math.round((done / total) * 100)),
      label: `${count(done)} of ${count(total)} ${unit}`,
    };
  }
  if (!isScan(command)) return { percent: null, label: "Getting your matches ready" };
  return {
    percent: null,
    label: tel.corpus === null ? "Comparing openings" : `Comparing ${count(tel.corpus)} openings`,
  };
}

/** What a scan that is over brought. It has no line for matches that all turned out to be closed. */
function scanResult({ added, shortlist }: ScanTelemetry): string {
  const found = added ?? (shortlist === null ? null : 0);
  if (found === null) return "Your roles are up to date.";
  if (found === 0) return "No new roles this time.";
  return `Found ${count(found)} new ${found === 1 ? "role" : "roles"}.`;
}

/**
 * What the pop-up says when a run ends without failing. Scoring can end with roles left over (the
 * AI service refused them, say): `complete` is false then, and it says how many and what to do.
 */
export function finishedMessage(
  command: PipelineCommand,
  tel: ScanTelemetry,
): { complete: boolean; title: string; text: string } {
  if (isScan(command)) return { complete: true, title: "Scan complete", text: scanResult(tel) };
  const left = tel.errors ?? 0;
  if (left === 0) {
    return { complete: true, title: "Evaluation complete", text: "Your roles are up to date." };
  }
  return {
    complete: false,
    title: `${count(left)} ${left === 1 ? "role isn't" : "roles aren't"} scored yet`,
    text: `We scored ${count(tel.evaluated ?? 0)}. The rest didn't go through, so score them again in a few minutes.`,
  };
}

/** What the pop-up says when a run failed. The run's own error is for the log: it is technical. */
export function failedMessage(command: PipelineCommand): { title: string; text: string } {
  return {
    title: isScan(command) ? "The scan stopped early" : "Scoring stopped early",
    text: "Something went wrong on our side. Try again.",
  };
}
