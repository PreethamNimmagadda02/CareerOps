"use client";

import * as React from "react";

import { useToast } from "@/components/ui/toast";
import type { RunOutcome } from "@/lib/onboarding-chain";
import { failedMessage, finishedMessage, runProgress } from "@/lib/run-progress";
import { parseScanTelemetry } from "@/lib/scan-telemetry";
import type { PipelineCommand } from "@/lib/pipeline";
import { NETWORK_ERROR, SIGNED_OUT } from "@/lib/your-data";

interface PipelineContextValue {
  /** The command currently running, or null when idle. */
  running: PipelineCommand | null;
  /**
   * How the latest run attempt ended — set in the same render `running` goes
   * back to null, so a watcher can tell a finished run from a refused start
   * (and must not retry the latter on its own). Null before any attempt ends.
   */
  lastOutcome: RunOutcome | null;
  /** Captured console output for the latest run (drives progress telemetry). */
  log: string;
  /** Start a pipeline command. No-ops while another run is in flight. */
  run: (command: PipelineCommand) => void;
  /** Stop the run. Null while there is none to stop, or it is stopping already. */
  stop: (() => void) | null;
  /** 0–100 for the step the run is on, or null while that step's length isn't
   * known (waiting to start, the scan's comparison). See `runProgress`. */
  percent: number | null;
  /** The step in words, e.g. "23 of 40 roles evaluated" or "Waiting to
   * start". Null only when nothing is running. */
  progressLabel: string | null;
}

/** Everything except the raw log — see the two-context note on the provider. */
type PipelineStatus = Omit<PipelineContextValue, "log">;

/**
 * State is split across two contexts on purpose.
 *
 * The captured `log` is replaced wholesale on every poll tick (~1.5s) for the
 * whole duration of a run. Held in one context alongside `running`/`percent`,
 * that re-created value re-renders every consumer on every tick — including
 * the command center, which renders the full application table and never reads
 * `log` at all. Splitting means log churn only re-renders the one component
 * that actually wants it (the onboarding activity feed).
 *
 * `PipelineStatusContext`'s value is memoized on primitives (`running`,
 * `percent`, `progressLabel`, …), so it stays referentially stable across the
 * polls where progress hasn't actually advanced.
 */
const PipelineStatusContext = React.createContext<PipelineStatus | null>(null);
const PipelineLogContext = React.createContext<string>("");

/**
 * Subscribe to run status only. Prefer this over `usePipeline` unless the
 * component genuinely renders the log — it skips the per-tick re-render.
 */
export function usePipelineStatus(): PipelineStatus {
  const ctx = React.useContext(PipelineStatusContext);
  if (!ctx) throw new Error("usePipelineStatus must be used within a PipelineProvider");
  return ctx;
}

/** Status plus the raw log. Re-renders on every poll tick while a run is live. */
export function usePipeline(): PipelineContextValue {
  const status = usePipelineStatus();
  const log = React.useContext(PipelineLogContext);
  return React.useMemo(() => ({ ...status, log }), [status, log]);
}

function commandLabel(command: PipelineCommand): string {
  return command === "scan:fallback" ? "Scan" : "Evaluation";
}

const POLL_INTERVAL_MS = 1500;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface JobStatusResponse {
  status: "Queued" | "Running" | "Succeeded" | "Failed" | "Canceled";
  log: string;
  error: string | null;
  done: boolean;
}

/**
 * Owns all pipeline-run state. The raw command-line console is intentionally
 * not rendered — progress is surfaced through the onboarding telemetry / toasts
 * instead. The captured `log` is still tracked so the scan screen's live
 * activity feed and counters can parse it.
 */
export function PipelineProvider({
  job,
  children,
}: {
  /** The run that was going when the page was made, to follow again. */
  job: { id: string; command: PipelineCommand } | null;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const [running, setRunning] = React.useState<PipelineCommand | null>(null);
  const [lastOutcome, setLastOutcome] = React.useState<RunOutcome | null>(null);
  const runningRef = React.useRef<PipelineCommand | null>(null);
  const [jobId, setJobId] = React.useState<string | null>(null);
  // From the click on "Stop" until the worker has stopped: a few seconds when it is running.
  const [stopping, setStopping] = React.useState(false);
  // Bumped whenever a run starts/stops so a stale poll loop exits promptly.
  const pollGenRef = React.useRef(0);
  const [log, setLog] = React.useState("");
  // How long the run has been in the queue, as of the last poll; null once it has started.
  const [waitedMs, setWaitedMs] = React.useState<number | null>(0);

  // Poll a queued/running job until it reaches a terminal state, mirroring its
  // captured log into state. The heavy work runs on the worker tier — this just
  // observes the job row.
  const attach = React.useCallback(
    (jobId: string, command: PipelineCommand) => {
      setJobId(jobId);
      setStopping(false);
      runningRef.current = command;
      setRunning(command);
      const gen = ++pollGenRef.current;
      const since = Date.now();

      void (async () => {
        const label = commandLabel(command);
        let final: JobStatusResponse | null = null;
        while (pollGenRef.current === gen) {
          await sleep(POLL_INTERVAL_MS);
          if (pollGenRef.current !== gen) return; // superseded/canceled locally
          let res: Response;
          try {
            res = await fetch(`/api/pipeline/jobs/${jobId}`, { cache: "no-store" });
          } catch {
            continue; // transient network error — keep polling
          }
          if (res.status === 404) break;
          if (!res.ok) continue;
          const job = (await res.json()) as JobStatusResponse;
          // Skip the write when the worker hasn't emitted anything new: an
          // identical string still counts as a state change and would re-render
          // every log consumer on each tick of an otherwise-quiet run.
          const nextLog = job.log ?? "";
          setLog((prev) => (prev === nextLog ? prev : nextLog));
          setWaitedMs(job.status === "Queued" ? Date.now() - since : null);
          if (job.done) {
            final = job;
            break;
          }
        }

        if (pollGenRef.current !== gen) return;
        runningRef.current = null;
        setJobId(null);
        setLastOutcome(
          final?.status === "Succeeded"
            ? "succeeded"
            : final?.status === "Canceled"
              ? "canceled"
              : "failed",
        );
        setRunning(null);

        if (final?.status === "Succeeded") {
          const ended = finishedMessage(command, parseScanTelemetry(final.log ?? ""));
          if (ended.complete) toast.success(ended.title, ended.text);
          else toast.error(ended.title, ended.text);
        } else if (final?.status === "Canceled") {
          toast.info(`${label} canceled`, "The run was stopped.");
        } else if (final) {
          const failed = failedMessage(command);
          toast.error(failed.title, failed.text);
        }
      })();
    },
    [toast],
  );

  const run = React.useCallback(
    (command: PipelineCommand) => {
      if (runningRef.current) return;
      // Set the guard synchronously, before the enqueue round trip, so a fast
      // double-click or a slow network can't fire a second POST while the
      // button is still (visually) enabled.
      runningRef.current = command;
      setRunning(command);
      setLog("");
      setWaitedMs(0);
      const label = commandLabel(command);

      // The run never started: clear the guard and say so to watchers.
      const refused = () => {
        runningRef.current = null;
        setLastOutcome("refused");
        setRunning(null);
      };

      void (async () => {
        let res: Response;
        try {
          res = await fetch(`/api/pipeline/${command}`, { method: "POST" });
        } catch {
          refused();
          toast.error(`${label} failed`, NETWORK_ERROR);
          return;
        }
        const data = (await res.json().catch(() => ({}))) as { jobId?: string; error?: string };

        if (res.status === 422) {
          refused();
          toast.info(`${label} skipped`, data.error);
          return;
        }
        if (res.status === 429) {
          refused();
          toast.info("Slow down", data.error);
          return;
        }
        if (res.status === 401) {
          refused();
          toast.error(`${label} failed`, SIGNED_OUT);
          return;
        }
        if (!res.ok || !data.jobId) {
          refused();
          toast.error(`${label} failed`, data.error ?? "Could not queue the run.");
          return;
        }

        // attach() re-sets running to the (possibly reused, per the server's
        // single-flight guard) job's own command — a no-op if it matches.
        attach(data.jobId, command);
      })();
    },
    [toast, attach],
  );

  const stop = React.useCallback(async () => {
    setStopping(true);
    const res = await fetch(`/api/pipeline/jobs/${jobId}/cancel`, { method: "POST" }).catch(() => null);
    // The poll sees that it stopped, or, after a 404, that it had just ended by itself.
    if (res?.ok || res?.status === 404) return;
    setStopping(false);
    toast.error("Couldn't stop the run", res ? "Try again in a moment." : NETWORK_ERROR);
  }, [jobId, toast]);

  // Reattach to an in-flight run after a page reload so progress isn't lost.
  const firstJob = React.useRef(job);
  React.useEffect(() => {
    const going = firstJob.current;
    if (going && !runningRef.current) attach(going.id, going.command);
  }, [attach]);

  // Derived from the log, but reduced to primitives before they reach the
  // status context — so a log tick that doesn't advance progress produces the
  // same values and leaves the memo below referentially stable.
  const tel = React.useMemo(() => parseScanTelemetry(log), [log]);
  const progress = running === null ? null : runProgress(running, waitedMs, tel);
  const percent = progress?.percent ?? null;
  const progressLabel = progress && stopping ? "Stopping…" : (progress?.label ?? null);

  const status = React.useMemo<PipelineStatus>(
    () => ({
      running,
      lastOutcome,
      run,
      stop: jobId === null || stopping ? null : () => void stop(),
      percent,
      progressLabel,
    }),
    [running, lastOutcome, run, stop, jobId, stopping, percent, progressLabel],
  );

  return (
    <PipelineStatusContext.Provider value={status}>
      <PipelineLogContext.Provider value={log}>{children}</PipelineLogContext.Provider>
    </PipelineStatusContext.Provider>
  );
}
