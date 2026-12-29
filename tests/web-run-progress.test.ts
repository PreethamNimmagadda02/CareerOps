import { describe, expect, it } from "vitest";

import { finishedMessage, LONG_WAIT_MS, runProgress } from "../web/lib/run-progress.js";
import { parseScanTelemetry } from "../web/lib/scan-telemetry.js";

const STARTED = null;
const scan = (...log: string[]) =>
  runProgress("scan:fallback", STARTED, parseScanTelemetry(log.join("\n")));

const COMPARED = [
  "[11:25:11] 📚 Matching against 40654 active postings (last refreshed 158 min ago)",
  "   📊 Progress: 40654/40654 postings scanned",
  "[11:25:11] 📊 40654 postings → 510 relevant, 510 high-signal (skipped: 1 non-eng, 1 location, 0 dup)",
];

describe("what a run says about itself", () => {
  it("says it is waiting until a worker picks it up, and says when that takes long", () => {
    const quiet = parseScanTelemetry("");
    expect(runProgress("scan:fallback", 0, quiet)).toEqual({
      percent: null,
      label: "Waiting to start",
    });
    expect(runProgress("evaluate:all", LONG_WAIT_MS, quiet)).toEqual({
      percent: null,
      label: "Still waiting for its turn",
    });
  });

  it("names the scan's steps, and counts only the one that takes time", () => {
    expect(scan("$ node dist/cli/scan.js")).toEqual({ percent: null, label: "Comparing openings" });
    // The comparison is over in a second: a bar at 100% would have to start again.
    expect(scan(...COMPARED)).toEqual({ percent: null, label: "Comparing 40,654 openings" });
    expect(scan(...COMPARED, "   📊 Progress: 120/1472 openings checked")).toEqual({
      percent: 8,
      label: "120 of 1,472 openings checked",
    });
    expect(scan(...COMPARED, "   📊 Progress: 1472/1472 openings checked")).toEqual({
      percent: 100,
      label: "Saving your matches",
    });
  });

  it("never goes back once it counts", () => {
    const seen = [1, 40, 200, 471, 472].map(
      (done) => scan(...COMPARED, `   📊 Progress: ${done}/472 openings checked`).percent ?? -1,
    );
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it("counts the roles a scoring run has done", () => {
    const score = (log: string) => runProgress("evaluate:all", STARTED, parseScanTelemetry(log));
    expect(score("📋 472 job(s) queued:")).toEqual({
      percent: null,
      label: "Getting your matches ready",
    });
    // Reading what is missing comes first: a bar that filled here would start again for the scores.
    expect(score("📊 Progress: 12/40 descriptions read")).toEqual({
      percent: null,
      label: "Reading job descriptions: 12 of 40",
    });
    expect(score("📊 Progress: 184/472 roles evaluated")).toEqual({
      percent: 39,
      label: "184 of 472 roles evaluated",
    });
    expect(score("📊 Progress: 472/472 roles evaluated").percent).toBe(100);
  });
});

describe("what the pop-up says when a run ends", () => {
  const ended = (command: "scan:fallback" | "evaluate:all", log: string) =>
    finishedMessage(command, parseScanTelemetry(log));

  it("says the run is complete when nothing went wrong", () => {
    const log = "📊 92 evaluated  0 skipped  2 unreadable  0 errors";
    expect(ended("evaluate:all", log)).toEqual({
      complete: true,
      title: "Evaluation complete",
      text: "Your roles are up to date.",
    });
    expect(ended("evaluate:all", "✅ No pending N/A jobs to evaluate.").complete).toBe(true);
    expect(ended("scan:fallback", COMPARED.join("\n")).title).toBe("Scan complete");
  });

  it("says how many roles still need a score when some didn't go through", () => {
    expect(ended("evaluate:all", "📊 41 evaluated  0 skipped  0 unreadable  51 errors")).toEqual({
      complete: false,
      title: "51 roles aren't scored yet",
      text: "We scored 41. The rest didn't go through, so score them again in a few minutes.",
    });
    expect(ended("evaluate:all", "📊 1 evaluated  0 skipped  0 unreadable  1 errors").title).toBe(
      "1 role isn't scored yet",
    );
  });
});
