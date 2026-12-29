"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  FileText,
  MapPin,
  Pencil,
  Radar,
  RotateCw,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";

import { AiNote } from "@/components/ai-note";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Confetti } from "@/components/ui/confetti";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { usePipeline } from "@/components/pipeline-provider";
import { Spinner } from "@/components/ui/spinner";
import { RunProgress } from "@/components/launch-pad";
import { SalaryFields } from "@/components/salary-fields";
import { WorkSetupField } from "@/components/work-setup-field";
import { SavingFieldset } from "@/components/saving-fieldset";
import { WorkCountriesField, WorkLanguagesField } from "@/components/work-rights-fields";
import { parseScanTelemetry } from "@/lib/scan-telemetry";
import {
  deriveMatchingDefaults,
  relocationPlaces,
} from "@/lib/matching-defaults";
import { LOCATIONS_HINT, TITLES_HINT } from "@/lib/matching-hints";
import { salaryDraft, type SalaryDraft } from "@/lib/salary";
import {
  prefillLanguages,
  savedWorkCountries,
  workCountrySources,
  type WorkLanguage,
} from "@/lib/work-rights-options";
import { matchingAfterEdit, onboardingWorkSave, type WorkProblem } from "@/lib/work-save";
import { localTimeZone } from "../../../src/lib/dates";
import { FACTOR_WEIGHTS } from "../../../src/lib/scoring";
import { profileCountry, profileCurrency } from "../../../src/lib/user-locale";
import { setupsOf, type WorkSetup } from "../../../src/lib/work-setups";
import type { OnboardingState } from "@/lib/types";
import {
  canFinish,
  stepAfterRun,
  stepAfterUnseenRun,
  type ChainState,
  type ChainStep,
} from "@/lib/onboarding-chain";
import type { PipelineCommand } from "@/lib/pipeline";

type Phase = "profile" | "scan" | "reveal";
type ResumeState = "idle" | "uploading" | "extracting" | "done" | "error";
/** "empty": the run worked and no role fits the preferences. */
type ScanStage = "idle" | "scanning" | "scoring" | "done" | "empty";

/** What the preferences card lets the page do. */
interface WorkPrefsHandle {
  /** Save what was changed and not saved. False when it couldn't be; the card then says why. */
  saveEdits: () => Promise<boolean>;
}

/** The server-side progress the scan → score chain decides from. */
function chainState(s: OnboardingState): ChainState {
  return { scanDone: s.scan.done, evaluateDone: s.evaluate.done, scoredCount: s.evaluate.count };
}

/**
 * The real scoring rubric — read from the evaluator's own weight table so the
 * reveal can never advertise weights the score wasn't computed with.
 */
const DIMENSIONS = FACTOR_WEIGHTS.map((d) => ({ label: d.label, weight: d.pct }));

/** The flow's three steps, one per phase, in the order they are done. */
const STEPS: { phase: Phase; name: string }[] = [
  { phase: "profile", name: "Profile" },
  { phase: "scan", name: "Find and score" },
  { phase: "reveal", name: "Matches" },
];

/** Up to three missing profile details, then how many more: "A; B; C; 2 more". */
function missingSummary(missing: string[]): string {
  const shown = missing.slice(0, 3);
  if (missing.length > 3) shown.push(`${missing.length - 3} more`);
  return shown.join("; ");
}

function phaseFor(o: OnboardingState): Phase {
  if (!o.profile.done || !o.keywords.done) return "profile";
  if (!o.scan.done || !o.evaluate.done) return "scan";
  return "reveal";
}

/** Ease-out count-up to a fixed target. The reveal's dopamine beat. */
function useCountUp(target: number, active: boolean, duration = 1000): number {
  const [value, setValue] = React.useState(0);
  React.useEffect(() => {
    if (!active) return;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setValue(target);
      return;
    }
    let raf = 0;
    let start: number | null = null;
    const tick = (t: number) => {
      if (start === null) start = t;
      const p = Math.min(1, (t - start) / duration);
      setValue(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
      else setValue(target);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, active, duration]);
  return value;
}

/** A short, one-time haptic tap on supporting devices — silent no-op elsewhere. */
function haptic(pattern: number | number[] = 18) {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      /* unsupported — ignore */
    }
  }
}

/** A role discovered by the scan — the only shape the live feed needs. */
type FoundRole = { num: string; company: string; role: string; score: number | null };

/** Deterministic blip coordinates (percent) around the radar face, per index. */
function blipPos(i: number): { top: string; left: string } {
  const golden = 2.399963; // golden-angle spread → even, organic scatter
  const a = i * golden;
  const r = 18 + ((i * 13) % 26); // 18–44% radius from centre
  return {
    top: `${50 + Math.sin(a) * r}%`,
    left: `${50 + Math.cos(a) * r}%`,
  };
}

// ── small presentational atoms ───────────────────────────────────────────────

/**
 * Where the person is in the flow: "Step 2 of 3" over a three-part bar, read off the phase
 * and nothing else. A step that is behind is ink, the current one is the signal colour, and
 * one still ahead is empty.
 */
function StepIndicator({ phase }: { phase: Phase }) {
  const current = STEPS.findIndex((s) => s.phase === phase);
  return (
    <div className="mb-8 sm:mb-10">
      <p className="label" aria-live="polite">
        Step <span className="num">{current + 1}</span> of <span className="num">{STEPS.length}</span>
      </p>
      <ol className="mt-2.5 grid grid-cols-3 gap-1.5">
        {STEPS.map((s, i) => (
          <li key={s.phase} className="min-w-0" aria-current={i === current ? "step" : undefined}>
            <span className="block h-1 overflow-hidden rounded-full bg-muted">
              <span
                className={cn(
                  "block h-full origin-left rounded-full transition-[transform,background-color] duration-500 ease-out",
                  i < current ? "bg-foreground" : "bg-primary",
                )}
                style={{ transform: `scaleX(${i <= current ? 1 : 0})` }}
              />
            </span>
            <span
              className={cn(
                "mt-2 block truncate text-xs font-medium transition-colors duration-300",
                i === current ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {s.name}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Counter({ label, value, accent }: { label: string; value: number | null; accent?: boolean }) {
  // Remount the number node with a value-derived key so it re-fires the
  // `count-flash` animation each time the live figure ticks up — the increment
  // becomes something you *feel*, not just read.
  return (
    <div className="min-w-0 animate-fade-in-up">
      <div className="label">{label}</div>
      <div className="mt-1.5">
        <span
          key={value ?? "empty"}
          className={cn(
            "num inline-block origin-left text-[2rem] font-semibold leading-none",
            value !== null && value > 0 && "animate-count-flash",
            accent ? "text-primary" : "text-foreground",
            value === null && "text-muted-foreground",
          )}
        >
          {value === null ? "—" : value}
        </span>
      </div>
    </div>
  );
}

/**
 * The scan's radar: hairline rings, a centre node and one sweep line.
 * It is ink until a run is live; then the sweep turns to the signal colour and goes round,
 * and a blip lights up for each role scored. When the run is done the sweep stops and the
 * centre shows the done mark.
 */
function ScanRadar({ stage, blips }: { stage: ScanStage; blips: number }) {
  const live = stage === "scanning" || stage === "scoring";
  return (
    <div className="relative mx-auto h-36 w-36" aria-hidden="true">
      <svg viewBox="0 0 144 144" className="absolute inset-0 h-full w-full" fill="none">
        <circle cx="72" cy="72" r="71.5" className="stroke-border" />
        <circle cx="72" cy="72" r="47.5" className="stroke-border" />
        <circle cx="72" cy="72" r="23.5" className="stroke-border" />
      </svg>
      {stage !== "done" && (
        // At rest the line points up and to the right; a sweep starts from there.
        <div className="absolute inset-0 rotate-45">
          <div
            className={cn(
              "absolute inset-0 rounded-full",
              live &&
                "animate-sweep bg-[conic-gradient(from_-70deg,transparent_0deg,hsl(var(--primary)/0.16)_70deg,transparent_70deg)]",
            )}
          >
            <span
              className={cn(
                "absolute left-1/2 top-0 -ml-px h-1/2 w-0.5 rounded-full transition-colors duration-300",
                live ? "bg-primary" : "bg-foreground/25",
              )}
            />
          </div>
        </div>
      )}
      {/* Detected-role blips — one lights up per scored role, capped so
          the radar stays legible. Turns an abstract count into motion. */}
      {stage !== "idle" &&
        Array.from({ length: blips }).map((_, i) => {
          const pos = blipPos(i);
          return (
            <span
              key={i}
              className="absolute -ml-[3px] -mt-[3px] h-1.5 w-1.5 animate-blip-in rounded-full bg-primary"
              style={{ top: pos.top, left: pos.left, animationDelay: `${(i % 6) * 60}ms` }}
            />
          );
        })}
      <div className="absolute inset-0 flex items-center justify-center">
        {stage === "done" ? (
          <span className="flex h-9 w-9 animate-scale-in items-center justify-center rounded-full bg-foreground text-background">
            <Check className="h-4 w-4" strokeWidth={3} />
          </span>
        ) : (
          <span className="h-2 w-2 rounded-full bg-foreground" />
        )}
      </div>
    </div>
  );
}

/** Live feed of the roles the scan finds — role + company only. Shows every
 * role found so far, newest first, in a scrollable list so the count can grow
 * without limit while staying legible. */
function ActivityFeed({ roles, active }: { roles: FoundRole[]; active: boolean }) {
  if (!active && roles.length === 0) return null;
  // Newest-first: `roles` arrives in ascending discovery order, so reverse it
  // for display — new finds should appear at the top, not get buried below.
  const shown = [...roles].reverse();

  return (
    <div className="pb-3">
      <div className="flex items-center gap-2 px-5 pt-4 sm:px-6">
        <span className="relative flex h-2 w-2">
          {active && (
            <span className="absolute inline-flex h-full w-full animate-ring-pulse rounded-full bg-primary" />
          )}
          <span className={cn("relative inline-flex h-2 w-2 rounded-full", active ? "bg-primary" : "bg-muted-foreground/40")} />
        </span>
        <h2 className="label">{active ? "Live activity" : "Found roles"}</h2>
        {shown.length > 0 && (
          <span className="num ml-auto text-xs text-muted-foreground">{shown.length}</span>
        )}
      </div>
      <div className="max-h-64 overflow-y-auto px-5 pb-1 pt-2 sm:px-6">
        {shown.length === 0 ? (
          <p className="py-1 text-sm text-muted-foreground">Warming up the scanners…</p>
        ) : (
          shown.map((r) => (
            <div key={r.num} className="flex animate-ticker-in items-baseline gap-1.5 py-1 text-sm">
              <span dir="auto" className="min-w-0 truncate font-medium">{r.role}</span>
              <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">· <span dir="auto">{r.company}</span></span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ── the flow ──────────────────────────────────────────────────────────────────

export function OnboardingFlow({
  initial,
  activeCommand = null,
}: {
  initial: OnboardingState;
  /** A scan/evaluate job still running on the server at page load, if any. */
  activeCommand?: PipelineCommand | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const { run, running, lastOutcome, log, percent, progressLabel } = usePipeline();

  const [onboarding, setOnboarding] = React.useState<OnboardingState>(initial);
  // An in-flight scan/evaluate means we're still on the score step — never the
  // reveal, even if `phaseFor` would jump there off partial server state.
  const [phase, setPhase] = React.useState<Phase>(() =>
    activeCommand ? "scan" : phaseFor(initial),
  );

  const [resumeState, setResumeState] = React.useState<ResumeState>(
    initial.profile.done ? "done" : "idle",
  );
  const [extracted, setExtracted] = React.useState<Record<string, unknown> | null>(null);
  const [scanStage, setScanStage] = React.useState<ScanStage>(() =>
    activeCommand == null ? "idle" : activeCommand.startsWith("evaluate") ? "scoring" : "scanning",
  );
  // The concrete roles the scan discovered (role + company) for the live feed.
  const [foundRoles, setFoundRoles] = React.useState<FoundRole[]>([]);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const workPrefs = React.useRef<WorkPrefsHandle>(null);
  // The extracted fields are open for editing: what is typed there isn't saved yet.
  const [editingFields, setEditingFields] = React.useState(false);
  const [leaving, setLeaving] = React.useState(false);
  // They came from the preferences, so look for roles again even when some were found before.
  const [scanFirst, setScanFirst] = React.useState(false);

  // Leave onboarding for good: persist the one-way `onboardedAt` marker so the
  // `/` gate unlocks permanently, then navigate. If the POST fails we still
  // navigate — the gate re-checks server-side and will bounce back here only if
  // the marker truly didn't stick, so the user is never stranded.
  const finishOnboarding = React.useCallback(async () => {
    try {
      await fetch("/api/onboarding", { method: "POST" });
    } catch {
      /* non-fatal — the `/` gate re-checks and redirects here if needed */
    }
    router.push("/");
  }, [router]);

  // Refreshes can overlap, so an answer never replaces that of a later request.
  const refreshes = React.useRef({ asked: 0, shown: 0 });
  const refetchOnboarding = React.useCallback(async (): Promise<OnboardingState | null> => {
    const request = ++refreshes.current.asked;
    try {
      const res = await fetch("/api/onboarding", { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      const next = data.onboarding as OnboardingState;
      if (request > refreshes.current.shown) {
        refreshes.current.shown = request;
        setOnboarding(next);
      }
      return next;
    } catch {
      return null;
    }
  }, []);

  // Persist edits the user makes to the parsed results, then refresh both the
  // shown data and the onboarding gates (a corrected name/title can flip
  // profile readiness). Both cards wait for a save: each sends `location`
  // whole, so two at once would undo each other.
  const [savingFields, setSavingFields] = React.useState(false);
  const saveExtracted = React.useCallback(
    async (patch: { name?: string; profile?: Record<string, unknown>; cv?: Record<string, unknown> }) => {
      setSavingFields(true);
      try {
        const res = await fetch("/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j.error || "Couldn't save your changes");
        }
        const data = await res.json();
        setExtracted({ profile: data.profile ?? null, cv: data.cv ?? null });
        // The save is done, so the cards don't wait for this. It never throws.
        void refetchOnboarding();
      } finally {
        setSavingFields(false);
      }
    },
    [refetchOnboarding],
  );

  // Exact-position resume: if the profile was already filled in, by a résumé
  // read before this load or by hand on /profile, rehydrate the extracted
  // fields so the profile step shows the real data instead of an empty "add
  // details" state.
  const profileDone = onboarding.profile.done;
  const hasExtracted = extracted !== null;
  React.useEffect(() => {
    if (!profileDone || hasExtracted) return;
    let stop = false;
    void (async () => {
      try {
        const res = await fetch("/api/profile", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (stop) return;
        setExtracted({ profile: data.profile ?? null, cv: data.cv ?? null });
        setResumeState((state) => (state === "idle" ? "done" : state));
      } catch {
        /* non-fatal — the manual editor still works */
      }
    })();
    return () => {
      stop = true;
    };
  }, [profileDone, hasExtracted]);

  // Re-check onboarding gates when the page opens and when the tab regains
  // focus, so filling fields on the /profile page and coming back immediately
  // reflects here (e.g. enables "Find my roles") instead of showing stale
  // state: the browser's Back button shows the page as it was first loaded.
  React.useEffect(() => {
    const onFocus = () => void refetchOnboarding();
    onFocus();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refetchOnboarding]);

  // The Job preferences that scanning needs are derived from the target
  // roles. If the profile is complete (target roles are a required field) but
  // matching prefs aren't set yet — e.g. the user filled the profile by hand
  // instead of via a résumé — derive and save them so "Find my roles" isn't
  // stuck disabled on a requirement the user can't see.
  const seedingMatching = React.useRef(false);
  React.useEffect(() => {
    if (!onboarding.profile.done || onboarding.keywords.done || seedingMatching.current) return;
    seedingMatching.current = true;
    void (async () => {
      try {
        const res = await fetch("/api/profile", { cache: "no-store" });
        const p = res.ok ? ((await res.json()).profile ?? {}) : {};
        const matching = deriveMatchingDefaults(p);
        if (matching.include_titles.length > 0) {
          await fetch("/api/profile", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ profile: { matching } }),
          });
          await refetchOnboarding();
        }
      } catch {
        /* non-fatal — the Job preferences section still lets them fill this in by hand */
      } finally {
        seedingMatching.current = false;
      }
    })();
  }, [onboarding.profile.done, onboarding.keywords.done, refetchOnboarding]);

  // ── résumé upload → extract → seed keywords ──
  async function handleFile(file: File) {
    setResumeState("uploading");
    try {
      const form = new FormData();
      form.append("file", file);
      const up = await fetch("/api/profile/resume", { method: "POST", body: form });
      if (!up.ok) {
        const j = await up.json().catch(() => ({}));
        throw new Error(j.error || "Upload failed");
      }
      setResumeState("extracting");
      // Another file replaces what the one before it filled in.
      const ex = await fetch("/api/profile/resume/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "restart" }),
      });
      if (!ex.ok) {
        const j = await ex.json().catch(() => ({}));
        throw new Error(j.error || "Couldn't extract your résumé");
      }
      const { profile, cv } = await ex.json();
      setExtracted({ profile: profile ?? null, cv: cv ?? null });
      setResumeState("done");
      await refetchOnboarding();
    } catch (e) {
      setResumeState("error");
      toast.error(e instanceof Error ? e.message : "Something went wrong");
    }
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) void handleFile(f);
  }

  // ── scan → score chain ──
  // Progression is driven by the pipeline's `running` state (see the two
  // effects below), NOT by chained onDone callbacks. That's deliberate: the
  // scan runs on the server, so a refresh (or leaving and coming back) must be
  // able to resume the exact same run and keep advancing the chain — and after
  // a reload the provider re-attaches to the live job but the original
  // callbacks are gone. Deriving from `running` makes both the fresh and the
  // resumed paths behave identically.
  function startScan() {
    setScanStage("scanning");
    run("scan:fallback");
  }

  // "Find my roles" uses what the preferences card shows, saved or not.
  async function findRoles() {
    setLeaving(true);
    try {
      if (workPrefs.current && !(await workPrefs.current.saveEdits())) return;
      setScanFirst(true);
      setScanStage("idle");
      setPhase("scan");
    } finally {
      setLeaving(false);
    }
  }

  // If the user already scanned but hasn't evaluated, the scan step goes
  // straight to scoring.
  function startScoreOnly() {
    setScanStage("scoring");
    run("evaluate:all");
  }

  // Reflect the live (possibly re-attached, post-refresh) pipeline job in the
  // scan-screen stage, so a running scan never looks like it stopped or reset.
  // A running job also means we're NOT done — pull back from the reveal if a
  // reattach lands after mount (safety net for the server-side activeCommand).
  React.useEffect(() => {
    if (running === "scan:fallback") {
      setScanStage("scanning");
      setPhase((ph) => (ph === "reveal" ? "scan" : ph));
    } else if (running && running.startsWith("evaluate")) {
      setScanStage("scoring");
      setPhase((ph) => (ph === "reveal" ? "scan" : ph));
    }
  }, [running]);

  const applyStep = React.useCallback(
    (step: ChainStep) => {
      if (step === "score") {
        setScanFirst(false);
        run("evaluate:all");
      } else {
        setScanStage(step);
      }
    },
    [run],
  );

  // Advance the chain whenever a run attempt ends — including a run that was
  // re-attached after a reload, whose original onDone no longer exists. A
  // finished scan starts scoring; finished scoring settles on "done"; a
  // refused, failed or canceled run goes back to the button. It never starts
  // scoring again on its own — see stepAfterRun for why that looped.
  const prevRunningRef = React.useRef<PipelineCommand | null>(running);
  React.useEffect(() => {
    const prev = prevRunningRef.current;
    prevRunningRef.current = running;
    if (!prev || running) return; // only act on a non-null → null transition
    const outcome = lastOutcome ?? "failed";
    void refetchOnboarding().then((next) => {
      if (next) applyStep(stepAfterRun(prev, outcome, chainState(next)));
    });
  }, [running, lastOutcome, refetchOnboarding, applyStep]);

  // Safety net for a missed hand-off: the server rendered this page mid-run
  // (`activeCommand`), but the run finished before the provider could
  // re-attach, so `running` never goes non-null → null and the effect above
  // never fires. Without this the screen would sit on "Scoring…" forever.
  // If we show a live stage with nothing attached for a few seconds, re-read
  // server state and settle on whatever is true now.
  React.useEffect(() => {
    if (running || (scanStage !== "scanning" && scanStage !== "scoring")) return;
    const stage = scanStage;
    const id = setTimeout(() => {
      void refetchOnboarding().then((next) => {
        if (next) applyStep(stepAfterUnseenRun(stage, chainState(next)));
      });
    }, 4000);
    return () => clearTimeout(id);
  }, [running, scanStage, refetchOnboarding, applyStep]);

  const profileReady = onboarding.profile.done && onboarding.keywords.done;
  // Before a run: roles are found, and what is left is to score them.
  const toScore = onboarding.scan.done && !scanFirst;
  const tel = parseScanTelemetry(log);
  // The résumé is on its way to us or being read.
  const reading = resumeState === "uploading" || resumeState === "extracting";

  // Pull the concrete matched roles (role + company) for the live feed, polling
  // while the scan/scoring runs and fetching once when done.
  React.useEffect(() => {
    if (scanStage === "idle") return;
    let stop = false;
    const fetchRoles = async () => {
      try {
        // 500 = the server's max page size — comfortably above any single
        // scan's yield, so every job found shows up in the live feed.
        const res = await fetch("/api/applications?limit=500", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (stop) return;
        setFoundRoles(
          (data.applications ?? []).map(
            (a: { num: string; company: string; role: string; score: number | null }) => ({
              num: a.num,
              company: a.company,
              role: a.role,
              score: a.score ?? null,
            }),
          ),
        );
      } catch {
        /* transient — retry on the next tick */
      }
    };
    void fetchRoles();
    if (scanStage === "scanning" || scanStage === "scoring") {
      const id = setInterval(fetchRoles, 2000);
      return () => {
        stop = true;
        clearInterval(id);
      };
    }
    return () => {
      stop = true;
    };
  }, [scanStage]);

  // Counters reveal progressively as the run advances: "Roles found" is present
  // from the scan step on; "Scored" joins once evaluation starts; "Top score"
  // appears at the end — so by "done" all three read together.
  // Read from the saved rows, not the run's log: the log is a per-run rolling
  // tail, so a retry run (or a long one) would reset a log-derived count.
  const scoredRoles = foundRoles.filter((r) => r.score !== null);
  const scoredCount = scoredRoles.length;
  const topScored = scoredCount
    ? Math.max(...scoredRoles.map((r) => r.score as number))
    : (tel.topScore ?? null);
  const scanCounters = [
    // Matches the live-activity feed exactly — both read off the same
    // `foundRoles` list, so "Roles found" never disagrees with what's shown
    // scrolling underneath it.
    // Before a run the feed isn't loaded, so the count comes from the server.
    {
      label: "Roles found",
      value: (scanStage === "idle" ? onboarding.scan.count : foundRoles.length) as number | null,
    },
    {
      label: "Scored",
      value: scanStage === "scoring" || scanStage === "done" ? scoredCount : null,
    },
    { label: "Top score", value: scanStage === "done" ? topScored : null, accent: true },
  ].filter((c) => c.value !== null);

  return (
    <div className="mx-auto max-w-3xl px-4 pb-20 pt-8 sm:px-6 sm:pt-10">
      <StepIndicator phase={phase} />

      {/* ── PHASE: PROFILE (résumé-first, reciprocity) ── */}
      {phase === "profile" && (
        <div>
          <div className="enter">
            <h1 className="h-page">We fill in the rest.</h1>
            <p className="mt-1.5 max-w-prose text-[0.9375rem] text-muted-foreground">
              No twelve-field form. Drop a PDF and watch your profile build itself — we do the work before we
              ask you for any.
            </p>
          </div>

          <div className="enter mt-7 grid gap-5 md:grid-cols-2" style={{ "--i": 1 } as React.CSSProperties}>
            {/* dropzone */}
            <div
              className={cn(
                "relative flex min-h-[260px] min-w-0 flex-col items-center justify-center gap-4 rounded-2xl border border-dashed p-6 text-center transition-[border-color,background-color] duration-150 ease-out sm:p-8",
                dragOver ? "border-primary bg-primary/5" : "border-input",
                reading && "overflow-hidden",
              )}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFile(f);
              }}
            >
              {reading && (
                <div className="pointer-events-none absolute inset-0 animate-shimmer bg-[linear-gradient(115deg,transparent_30%,hsl(var(--foreground)/0.06)_50%,transparent_70%)] bg-[length:220%_100%]" />
              )}
              <span
                className={cn(
                  "flex h-11 w-11 items-center justify-center rounded-full transition-colors duration-300",
                  resumeState === "done"
                    ? "bg-foreground text-background"
                    : reading
                      ? "bg-primary/10 text-primary"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {resumeState === "done" ? (
                  <Check className="h-5 w-5" strokeWidth={3} />
                ) : reading ? (
                  <Spinner className="h-5 w-5" />
                ) : (
                  <UploadCloud className="h-5 w-5" />
                )}
              </span>
              <div>
                <p className="text-[0.9375rem] font-semibold">
                  {resumeState === "idle" && "Drop your résumé here"}
                  {resumeState === "uploading" && "Uploading…"}
                  {resumeState === "extracting" && "Reading your résumé…"}
                  {resumeState === "done" && "Profile built"}
                  {resumeState === "error" && "That didn't work"}
                </p>
                <p className="mt-0.5 text-sm text-muted-foreground">PDF or DOCX · we never make you type it again</p>
                <AiNote className="mt-1.5" />
              </div>
              <input
                ref={fileInput}
                type="file"
                accept=".pdf,.doc,.docx"
                className="hidden"
                onChange={onPickFile}
              />
              {/* The phase's one primary action is this until the profile is ready, then "Find my roles". */}
              <Button
                variant={resumeState === "done" || profileReady ? "outline" : "default"}
                onClick={() => fileInput.current?.click()}
                disabled={reading}
              >
                <FileText className="h-4 w-4" />
                {resumeState === "done" || resumeState === "error" ? "Choose another file" : "Choose file"}
              </Button>
            </div>

            {/* auto-filled profile */}
            <Card className="flex min-w-0 flex-col p-5 sm:p-6">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="h-section">Extracted profile</h2>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      resumeState === "done"
                        ? "bg-ctp-green"
                        : resumeState === "extracting"
                          ? "animate-pulse-dot bg-primary"
                          : "bg-muted-foreground/40",
                    )}
                  />
                  {resumeState === "done" ? "Built" : resumeState === "extracting" ? "Extracting…" : "Idle"}
                </span>
              </div>
              <ExtractedFields
                extracted={extracted}
                visible={resumeState === "done"}
                onSave={saveExtracted}
                busy={savingFields}
                onEditing={setEditingFields}
              />
            </Card>
          </div>

          {(resumeState === "done" || onboarding.profile.done) && extracted && (
            <WorkPrefsCard ref={workPrefs} extracted={extracted} onSave={saveExtracted} busy={savingFields} />
          )}

          <div
            className="enter mt-7 flex flex-wrap items-center gap-x-4 gap-y-3"
            style={{ "--i": 2 } as React.CSSProperties}
          >
            <Button
              size="lg"
              variant={profileReady ? "default" : "secondary"}
              disabled={!profileReady || editingFields || savingFields || leaving}
              onClick={() => void findRoles()}
            >
              Find my roles <ArrowRight className="h-4 w-4" />
            </Button>
            {profileReady && editingFields && (
              <p className="min-w-0 text-sm text-muted-foreground">
                Save or cancel your changes to the extracted profile first.
              </p>
            )}
            {!profileReady && onboarding.profile.done && (
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <Spinner className="h-3.5 w-3.5" /> Setting up your role filters…
              </p>
            )}
            {!profileReady && !onboarding.profile.done && (
              <p className="min-w-0 text-sm text-muted-foreground">
                {onboarding.profile.started ? (
                  <>
                    {resumeState === "done" && "Almost there. "}
                    Still missing: {missingSummary(onboarding.profile.missing)}.{" "}
                    <Link href="/profile" className="font-medium text-primary underline underline-offset-2 hover:text-foreground">
                      Finish your profile →
                    </Link>
                  </>
                ) : (
                  <>
                    Upload your résumé above, or{" "}
                    <Link href="/profile" className="font-medium text-primary underline underline-offset-2 hover:text-foreground">
                      fill in your profile yourself →
                    </Link>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      )}

      {/* ── PHASE: SCAN (authority + variable-reward anticipation) ── */}
      {phase === "scan" && (
        <div>
          <div className="enter">
            <h1 className="h-page">
              {scanStage === "idle"
                ? toScore
                  ? "Ready to score your roles."
                  : "Ready to scan the boards."
                : scanStage === "scanning"
                  ? "Scanning the boards, live."
                  : scanStage === "scoring"
                    ? "Scoring every match against your CV."
                    : scanStage === "empty"
                      ? "No open roles fit your preferences yet."
                      : "Done — here's what we found."}
            </h1>
            <p className="mt-1.5 max-w-prose text-[0.9375rem] text-muted-foreground">
              {scanStage === "empty"
                ? "We checked the openings we know of, and none fits your job titles, places, work setup and pay together. Try adding a title or a place, or allowing remote work, then look again."
                : "We search openings from company job boards and score the best matches on a weighted rubric — you watch it happen, so the result is earned, not arbitrary."}
            </p>
          </div>

          {/* One panel: the radar and its figures over faint rings, then what was found. */}
          <Card
            className="enter mt-7 divide-y divide-border/70 overflow-hidden"
            style={{ "--i": 1 } as React.CSSProperties}
          >
            {/* The rings are centred on the radar: the middle of the panel on a phone, its left on a wider screen. */}
            <div className="relative grid items-center gap-x-8 gap-y-6 p-6 [--rings-x:50%] [--rings-y:6rem] sm:grid-cols-[9rem_minmax(0,1fr)] sm:[--rings-x:6rem]">
              <div aria-hidden="true" className="bg-rings pointer-events-none absolute inset-0" />
              <ScanRadar stage={scanStage} blips={Math.min(scoredCount, 14)} />

              <div className="relative min-w-0">
                {scanCounters.length > 0 ? (
                  <div className="grid grid-cols-3 gap-4">
                    {scanCounters.map((c) => (
                      <Counter key={c.label} label={c.label} value={c.value} accent={c.accent} />
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {scanStage === "idle"
                      ? "Your results will appear here as the scan runs."
                      : "Working…"}
                  </p>
                )}
                {/* On a wider screen it hangs under the figures, so they don't move when a run starts. */}
                <div className="mt-4 empty:hidden sm:absolute sm:inset-x-0 sm:top-full sm:mt-3">
                  {(scanStage === "scanning" || scanStage === "scoring") && (
                    <RunProgress
                      percent={percent}
                      progressLabel={progressLabel}
                      className="mt-0 max-w-sm"
                    />
                  )}
                </div>
              </div>
            </div>

            <ActivityFeed roles={foundRoles} active={scanStage === "scanning" || scanStage === "scoring"} />
          </Card>

          <div
            className="enter mt-7 flex flex-wrap items-center gap-x-4 gap-y-3"
            style={{ "--i": 2 } as React.CSSProperties}
          >
            {scanStage === "idle" &&
              (toScore ? (
                <Button size="lg" onClick={startScoreOnly}>
                  <Sparkles className="h-4 w-4" /> Score my roles
                </Button>
              ) : (
                <Button size="lg" onClick={startScan}>
                  <Radar className="h-4 w-4" /> Start the scan
                </Button>
              ))}
            {scanStage === "idle" && toScore && canFinish(onboarding) && (
              <Button size="lg" variant="outline" onClick={() => setPhase("reveal")}>
                See my matches <ArrowRight className="h-4 w-4" />
              </Button>
            )}
            {(scanStage === "idle" || scanStage === "empty") && (
              <Button
                size="lg"
                variant={scanStage === "empty" ? "default" : "ghost"}
                onClick={() => setPhase("profile")}
              >
                <Pencil className="h-4 w-4" /> Change my preferences
              </Button>
            )}
            {scanStage === "empty" && (
              <Button size="lg" variant="outline" onClick={startScan}>
                <RotateCw className="h-4 w-4" /> Scan again
              </Button>
            )}
            {(scanStage === "scanning" || scanStage === "scoring") && (
              <Button size="lg" disabled>
                <Spinner className="h-4 w-4" />
                {scanStage === "scanning" ? "Scanning…" : "Scoring…"}
              </Button>
            )}
            {scanStage === "done" && (
              <Button size="lg" onClick={() => setPhase("reveal")}>
                See my matches <ArrowRight className="h-4 w-4" />
              </Button>
            )}
            {running && (
              <span className="min-w-0 text-sm text-muted-foreground">
                This runs on our servers — you can leave and come back
              </span>
            )}
          </div>
        </div>
      )}

      {/* ── PHASE: REVEAL (peak-end + variable reward) ── */}
      {phase === "reveal" && (
        <RevealStep
          onboarding={onboarding}
          telTop={tel.topScore}
          onFinish={finishOnboarding}
          onRescan={() => {
            setPhase("scan");
            startScan();
          }}
        />
      )}
    </div>
  );
}

// ── extracted-field list with staggered reveal ────────────────────────────────

function Chips({ items }: { items: string[] }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {items.map((t) => (
        <span key={t} className="chip max-w-full [overflow-wrap:anywhere]">
          {t}
        </span>
      ))}
    </span>
  );
}

const inputCls = "field h-10";

function EditRow({
  label,
  hint,
  children,
}: {
  label: string;
  /** Shown under the field. */
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="label mb-1.5 block">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

function ExtractedFields({
  extracted,
  visible,
  onSave,
  busy,
  onEditing,
}: {
  extracted: Record<string, unknown> | null;
  visible: boolean;
  /** A save is running, from this card or the other. */
  busy: boolean;
  /** Told when the form opens and closes. */
  onEditing: (editing: boolean) => void;
  onSave: (patch: { name?: string; profile?: Record<string, unknown>; cv?: Record<string, unknown> }) => Promise<void>;
}) {
  const src = (extracted ?? {}) as { profile?: any; cv?: any };
  const p = src.profile ?? {};
  const c = src.cv ?? {};

  const nonEmpty = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;
  const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

  // Profile-side signal
  const name: string = p?.candidate?.full_name ?? "";
  const headline: string = p?.narrative?.headline ?? "";
  const titles: string[] = p?.matching?.include_titles?.length
    ? p.matching.include_titles
    : (p?.target_roles?.primary ?? []);
  // Read from `matching`, not `target_roles.avoid`: the former is what the scan
  // actually excludes, after `buildMatchingPrefs` drops any inferred keyword
  // that collided with one of the candidate's own target titles. Showing the
  // raw inference would promise an exclusion that isn't in effect.
  const avoid: string[] = arr(p?.matching?.exclude_titles);
  const city: string = p?.location?.city || p?.candidate?.location || "";
  const visa: string = p?.location?.visa_status ?? "";
  const email: string = p?.candidate?.email ?? "";
  const phone: string = p?.candidate?.phone ?? "";
  const links: string[] = [
    nonEmpty(p?.candidate?.linkedin) && "LinkedIn",
    nonEmpty(p?.candidate?.portfolio_url) && "Website",
  ].filter(Boolean) as string[];

  // CV-side signal
  const skills: string[] = arr(c?.skills).flatMap((g: any) => arr(g?.items));
  const experience = arr(c?.experience);
  const education = arr(c?.education);
  const certs = arr(c?.certifications);
  const projects = arr(c?.projects);
  const languages: string[] = arr(c?.languages)
    .map((l: any) => (typeof l === "string" ? l : l?.language))
    .filter(nonEmpty);

  // Build only the rows we actually have data for — never a blank "—".
  const rows: { label: string; value: React.ReactNode }[] = [];
  const add = (label: string, value: React.ReactNode) => rows.push({ label, value });

  if (nonEmpty(name)) add("Name", name);
  if (nonEmpty(headline)) add("Headline", headline);
  if (titles.length) add("Target titles", <Chips items={titles.slice(0, 4)} />);
  if (avoid.length) add("Not matching", <Chips items={avoid.slice(0, 6)} />);
  if (skills.length) add("Skills", <Chips items={skills.slice(0, 8)} />);
  if (experience.length) {
    const top = experience[0] ?? {};
    const lead = [top.role, top.company].filter(Boolean).join(" · ");
    add(
      "Experience",
      <span>
        {nonEmpty(lead) ? <span className="font-medium">{lead}</span> : `${experience.length} roles`}
        {experience.length > 1 && nonEmpty(lead) && (
          <span className="text-muted-foreground"> +{experience.length - 1} more</span>
        )}
      </span>,
    );
  }
  if (projects.length) {
    const names = projects.map((x: any) => x?.name).filter(nonEmpty);
    add(
      "Projects",
      names.length ? <Chips items={names.slice(0, 3)} /> : `${projects.length} projects`,
    );
  }
  if (education.length) {
    const e = education[0] ?? {};
    const lead = [e.degree, e.institution].filter(Boolean).join(", ");
    add(
      "Education",
      <span>
        {nonEmpty(lead) ? <span className="font-medium">{lead}</span> : `${education.length} entries`}
        {education.length > 1 && nonEmpty(lead) && (
          <span className="text-muted-foreground"> +{education.length - 1} more</span>
        )}
      </span>,
    );
  }
  if (certs.length) {
    const names = certs.map((x: any) => x?.name).filter(nonEmpty);
    add("Certifications", names.length ? <Chips items={names.slice(0, 3)} /> : `${certs.length}`);
  }
  if (languages.length) add("Languages", <Chips items={languages.slice(0, 5)} />);
  const summary: string = p?.narrative?.exit_story || c?.summary || "";
  if (nonEmpty(city)) add("Location", city);
  if (links.length) add("Links", <Chips items={links} />);
  if (nonEmpty(email)) add("Email", <span className="break-all">{email}</span>);
  if (nonEmpty(phone)) add("Phone", phone);
  if (nonEmpty(visa)) add("Visa", visa);

  // ── editing ──
  const [editing, setEditing] = React.useState(false);
  React.useEffect(() => onEditing(editing && visible), [editing, visible, onEditing]);
  const [saving, setSaving] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [dName, setDName] = React.useState("");
  const [dHeadline, setDHeadline] = React.useState("");
  const [dTitles, setDTitles] = React.useState("");
  const [dCity, setDCity] = React.useState("");
  // Null until typed in: the preferences card can save a visa status while this
  // form is open, and a copy made on opening would put the old one back.
  const [dVisa, setDVisa] = React.useState<string | null>(null);
  const [dSummary, setDSummary] = React.useState("");

  const beginEdit = () => {
    setErr(null);
    setDName(name);
    setDHeadline(headline);
    setDTitles(titles.join(", "));
    setDCity(city);
    setDVisa(null);
    setDSummary(summary);
    setEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setErr(null);
    try {
      const primary = dTitles
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const nextProfile: Record<string, any> = {
        candidate: { ...(p.candidate ?? {}), full_name: dName.trim() },
        narrative: { ...(p.narrative ?? {}), headline: dHeadline.trim(), exit_story: dSummary.trim() },
        target_roles: { ...(p.target_roles ?? {}), primary },
        location: { ...(p.location ?? {}), city: dCity.trim(), visa_status: (dVisa ?? visa).trim() },
      };
      // Keep the scan's matching prefs aligned with the edited titles/location.
      // From the whole profile: the patch above omits fields this form doesn't
      // edit, like the relocation places in `compensation`.
      nextProfile.matching = matchingAfterEdit(p, { ...p, ...nextProfile });
      await onSave({
        name: dName.trim(),
        profile: nextProfile,
        cv: { summary: dSummary.trim() },
      });
      setEditing(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save your changes");
    } finally {
      setSaving(false);
    }
  };

  if (!visible) {
    return (
      <p className="my-auto py-8 text-center text-sm text-muted-foreground">
        Your name, roles, skills, experience, education and more will appear here — pulled straight from your
        résumé.
      </p>
    );
  }

  if (editing) {
    return (
      <div className="space-y-4">
        <SavingFieldset saving={busy} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-1">
          <EditRow label="Name">
            <input className={inputCls} value={dName} onChange={(e) => setDName(e.target.value)} placeholder="Full name" />
          </EditRow>
          <EditRow label="Headline">
            <input className={inputCls} value={dHeadline} onChange={(e) => setDHeadline(e.target.value)} placeholder="e.g. Senior Backend Engineer" />
          </EditRow>
        </div>
        <EditRow label="Target titles (comma-separated)" hint={TITLES_HINT}>
          <input className={inputCls} value={dTitles} onChange={(e) => setDTitles(e.target.value)} placeholder="Backend Engineer, Platform Engineer" />
        </EditRow>
        <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-1">
          <EditRow label="Location">
            <input className={inputCls} value={dCity} onChange={(e) => setDCity(e.target.value)} placeholder="City / region" />
          </EditRow>
          <EditRow label="Visa status">
            <input className={inputCls} value={dVisa ?? visa} onChange={(e) => setDVisa(e.target.value)} placeholder="e.g. Citizen, Needs sponsorship" />
          </EditRow>
        </div>
        <EditRow label="Professional summary">
          <textarea
            className="field min-h-[5.5rem] resize-y"
            value={dSummary}
            onChange={(e) => setDSummary(e.target.value)}
            placeholder="A short summary of your background and what you're looking for…"
          />
        </EditRow>
        </SavingFieldset>

        {err && <p role="alert" className="notice-error">{err}</p>}

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleSave} disabled={saving || busy}>
            {saving ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
            Save changes
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
            <X className="h-3.5 w-3.5" /> Cancel
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Skills, experience &amp; education parsed from your résumé are saved — fine-tune them anytime in{" "}
          <Link href="/profile" className="font-medium text-primary underline underline-offset-2 hover:text-foreground">
            your full profile
          </Link>
          .
        </p>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="my-auto py-6 text-center">
        <p className="text-sm text-muted-foreground">
          We read your résumé but couldn&apos;t pull structured fields from it.
        </p>
        <Button size="sm" variant="outline" className="mt-3" onClick={beginEdit}>
          <Pencil className="h-3.5 w-3.5" /> Add details
        </Button>
      </div>
    );
  }

  return (
    <div>
      <dl className="max-h-[380px] divide-y divide-border/70 overflow-y-auto pb-5 pr-1 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)]">
        {rows.map((r, i) => (
          <div
            key={r.label}
            className="enter grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-3 py-2.5"
            style={{ "--i": Math.min(i, 4) } as React.CSSProperties}
          >
            <dt className="label">{r.label}</dt>
            <dd className="min-w-0 text-sm [overflow-wrap:anywhere]">{r.value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">Parsed from your résumé — correct anything that&apos;s off.</p>
        <Button size="sm" variant="outline" onClick={beginEdit}>
          <Pencil className="h-3.5 w-3.5" /> Edit
        </Button>
      </div>
    </div>
  );
}

// ── reveal ─────────────────────────────────────────────────────────────────────

function RevealStep({
  onboarding,
  telTop,
  onFinish,
  onRescan,
}: {
  onboarding: OnboardingState;
  telTop: number | null;
  onFinish: () => void;
  onRescan: () => void;
}) {
  const top = onboarding.topScore ?? telTop ?? 0;
  const { strong, pending } = onboarding.evaluate;
  const screened = onboarding.scan.count - pending;
  const unscored = pending > 0 && (
    <p className="mt-1.5 max-w-prose text-[0.9375rem] text-muted-foreground">
      {pending} more role{pending === 1 ? " has" : "s have"} no score yet. Press &ldquo;Score roles&rdquo; in
      your command center to finish.
    </p>
  );
  const shown = useCountUp(top, true);
  const [barsIn, setBarsIn] = React.useState(false);
  const [celebrate, setCelebrate] = React.useState(false);
  React.useEffect(() => {
    const t = setTimeout(() => setBarsIn(true), 400);
    return () => clearTimeout(t);
  }, []);

  // Peak-end payoff: fire confetti + a haptic tap once, right as the score ring
  // finishes filling — but only when there's actually something to celebrate.
  React.useEffect(() => {
    if (strong === 0) return;
    const t = setTimeout(() => {
      setCelebrate(true);
      haptic([12, 40, 18]);
    }, 900);
    return () => clearTimeout(t);
  }, [strong]);

  // Honest weak-scan branch: setup done, nothing cleared the bar.
  if (strong === 0) {
    return (
      <div>
        <div className="enter">
          <h1 className="h-page">Nothing cleared your bar yet — and that&apos;s the point.</h1>
          <p className="mt-1.5 max-w-prose text-[0.9375rem] text-muted-foreground">
            We screened {screened} role{screened === 1 ? "" : "s"}; none were
            strong matches. We&apos;d rather show you zero great roles than a pile of mediocre ones — widen
            the net and we&apos;ll keep looking.
          </p>
          {unscored}
        </div>
        <div className="enter mt-7 flex flex-wrap gap-2" style={{ "--i": 1 } as React.CSSProperties}>
          <Link href="/profile" className="inline-flex">
            <Button>
              <MapPin className="h-4 w-4" /> Widen locations
            </Button>
          </Link>
          <Button variant="outline" onClick={onRescan}>
            <RotateCw className="h-4 w-4" /> Scan again
          </Button>
          <Button variant="ghost" onClick={onFinish}>
            Go to dashboard
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <Confetti fire={celebrate} onDone={() => setCelebrate(false)} />
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-7">
        {/* The one reward in the flow: the top score lands on an ink tile, with one pass of light. */}
        <div className="relative flex h-28 w-28 shrink-0 animate-pop flex-col items-center justify-center overflow-hidden rounded-2xl bg-foreground text-background shadow-lift">
          <span aria-hidden="true" className="absolute inset-1 rounded-xl border border-background/20" />
          <span className="num text-[2.5rem] font-semibold leading-none">
            <span aria-hidden="true">{shown.toFixed(1)}</span>
            <span className="sr-only">{top.toFixed(1)}</span>
            <span className="text-base font-medium opacity-70">/5</span>
          </span>
          <span className="mt-2 text-xs font-medium opacity-70">Top match</span>
          {/* The light is a band inside a tile-wide carrier, so it starts and ends fully off the tile. */}
          <span aria-hidden="true" className="absolute inset-0 animate-sheen motion-reduce:hidden">
            <span className="absolute inset-y-0 left-1/3 w-1/3 bg-background/30 blur-[2px]" />
          </span>
        </div>

        <div className="enter min-w-0" style={{ "--i": 1 } as React.CSSProperties}>
          <h1 className="h-page">
            We found {strong} role{strong === 1 ? "" : "s"} that fit you.
          </h1>
          <p className="mt-1.5 max-w-prose text-[0.9375rem] text-muted-foreground">
            Your best scores {top.toFixed(1)}/5. Every match is graded on the same weighted rubric — here&apos;s
            what we measured:
          </p>
          {unscored}
        </div>
      </div>

      {/* What the score is made of. Each bar is as long as its share of the score. */}
      <Card className="enter mt-7 divide-y divide-border/70" style={{ "--i": 2 } as React.CSSProperties}>
        {DIMENSIONS.map((d, i) => (
          <div
            key={d.label}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-3.5 sm:grid-cols-[11rem_minmax(0,1fr)_2.5rem] sm:px-6"
          >
            <span className="text-sm font-medium">{d.label}</span>
            <span className="num text-right text-sm text-muted-foreground sm:order-last">{d.weight}%</span>
            <div className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted sm:col-span-1">
              <div
                className="h-full origin-left rounded-full bg-foreground/70 transition-transform duration-700 ease-out"
                style={{ transform: `scaleX(${barsIn ? d.weight / 100 : 0})`, transitionDelay: `${i * 90}ms` }}
              />
            </div>
          </div>
        ))}
      </Card>

      <div className="enter mt-7" style={{ "--i": 3 } as React.CSSProperties}>
        <Button size="lg" onClick={onFinish}>
          Go to my command center <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

// ── work preferences a résumé rarely states ─────────────────────────────────

/**
 * Answers that decide whether a role is even possible — where they can work
 * without a sponsor, the languages they work in, work authorization, where
 * they'd move, and pay — and that résumés rarely state in full. Without them
 * the scan finds no on-site jobs abroad and only some at home (none for a résumé
 * with no address), and the fit check can't tell whether a job would need a
 * sponsor. Relocation places also join the scan's locations so those roles get
 * found in the first place.
 */
export function WorkPrefsCard({
  ref,
  extracted,
  onSave,
  busy = false,
}: {
  ref?: React.Ref<WorkPrefsHandle>;
  extracted: Record<string, unknown>;
  /** A save is running, from this card or the other. */
  busy?: boolean;
  onSave: (patch: { profile?: Record<string, unknown> }) => Promise<void>;
}) {
  const p = ((extracted as { profile?: any }).profile ?? {}) as any;
  const savedProfile = (extracted as { profile?: any }).profile ?? null;
  const savedCv = (extracted as { cv?: any }).cv ?? null;
  const flex: string = p?.compensation?.location_flexibility ?? "";
  const savedVisa: string = p?.location?.visa_status ?? "";
  const savedRelocate = relocationPlaces(flex).join(", ");
  // As strings, so the effects below follow what's saved only when it changes.
  const savedCountries = savedWorkCountries(savedProfile).join(",");
  const savedLanguages = React.useMemo(() => {
    const cvLanguages = (Array.isArray(savedCv?.languages) ? savedCv.languages : []).map((l: any) =>
      typeof l === "string" ? { language: l } : { language: l?.language, proficiency: l?.proficiency },
    );
    return JSON.stringify(prefillLanguages(savedProfile, cvLanguages));
  }, [savedProfile, savedCv]);
  const currency = React.useMemo(() => profileCurrency(savedProfile), [savedProfile]);
  const savedSalary = React.useMemo(
    () => JSON.stringify(salaryDraft(savedProfile?.compensation, profileCountry(savedProfile), currency)),
    [savedProfile, currency],
  );

  const [countries, setCountries] = React.useState<string[]>(() => (savedCountries ? savedCountries.split(",") : []));
  const [languages, setLanguages] = React.useState<WorkLanguage[]>(() => JSON.parse(savedLanguages));
  const [salary, setSalary] = React.useState<SalaryDraft>(() => JSON.parse(savedSalary));
  // What is typed in the two chip boxes but not added; a save adds it.
  const [countryText, setCountryText] = React.useState("");
  const [languageText, setLanguageText] = React.useState("");
  // Languages and salary may be pre-filled from the résumé; only what the user changed is saved.
  const [countriesChanged, setCountriesChanged] = React.useState(false);
  const [languagesChanged, setLanguagesChanged] = React.useState(false);
  const [salaryChanged, setSalaryChanged] = React.useState(false);
  const [visa, setVisa] = React.useState<string>(savedVisa);
  // The countries follow the visa status as typed.
  const countrySources = React.useMemo(
    () => workCountrySources({ ...savedProfile, location: { ...savedProfile?.location, visa_status: visa } }),
    [savedProfile, visa],
  );
  const [relocate, setRelocate] = React.useState<string>(savedRelocate);
  const savedSetups = setupsOf(savedProfile?.matching).join(",");
  const [setups, setSetups] = React.useState<WorkSetup[]>(() => savedSetups.split(",") as WorkSetup[]);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  // The box that stopped the last save, until it is edited.
  const [problem, setProblem] = React.useState<WorkProblem | null>(null);
  const cardRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const box = problem ? cardRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') : null;
    if (!box) return;
    // The browser counts a box behind the sticky header as in view, so it's scrolled to by hand.
    box.focus({ preventScroll: true });
    box.scrollIntoView({ block: "center" });
  }, [problem]);

  /** Something was edited since the last save. */
  const unsaved = React.useRef(false);

  /** Any edit makes "Saved" out of date, and an edit to the box a save stopped at clears its error. */
  function edited(...boxes: Array<WorkProblem["box"]>) {
    unsaved.current = true;
    setSaved(false);
    setProblem((before) => (before && boxes.includes(before.box) ? null : before));
  }

  // The résumé fields above save some of the same answers (visa), so follow
  // what's saved; otherwise saving here would put back an older value. A save
  // here counts too, even one that stores what was there before: the chips
  // then differ from it, as when one was removed and typed again.
  const [saves, setSaves] = React.useState(0);
  React.useEffect(() => { setCountries(savedCountries ? savedCountries.split(",") : []); setCountriesChanged(false); }, [savedCountries, saves]);
  React.useEffect(() => { setLanguages(JSON.parse(savedLanguages)); setLanguagesChanged(false); }, [savedLanguages, saves]);
  React.useEffect(() => setVisa(savedVisa), [savedVisa]);
  React.useEffect(() => setRelocate(savedRelocate), [savedRelocate]);
  React.useEffect(() => setSetups(savedSetups.split(",") as WorkSetup[]), [savedSetups]);
  React.useEffect(() => {
    const stored: SalaryDraft = JSON.parse(savedSalary);
    // A period is stored only with an amount; without one, keep what was picked.
    setSalary((shown) => (stored.from || stored.to ? stored : { ...stored, period: shown.period }));
    setSalaryChanged(false);
  }, [savedSalary, saves]);

  /** Save the card. True when that worked. */
  async function save(): Promise<boolean> {
    setSaving(true);
    setErr(null);
    setSaved(false);
    try {
      const work = onboardingWorkSave(
        p,
        {
          salary: { value: salary, changed: salaryChanged },
          relocate,
          setups,
          visaStatus: visa,
          countries: { value: countries, changed: countriesChanged, text: countryText },
          languages: { value: languages, changed: languagesChanged, text: languageText },
        },
        localTimeZone(),
      );
      setProblem(work.ok ? null : work);
      if (!work.ok) return false;
      await onSave({ profile: work.profile });
      unsaved.current = false;
      // Show what is stored now, the text left in the boxes included.
      setCountryText("");
      setLanguageText("");
      setSaves((n) => n + 1);
      setSaved(true);
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save");
      return false;
    } finally {
      setSaving(false);
    }
  }
  React.useImperativeHandle(ref, () => ({ saveEdits: async () => !unsaved.current || save() }));

  return (
    <Card ref={cardRef} className="enter mt-5 p-5 sm:p-6">
      <h2 className="h-section">
        What résumés rarely say{" "}
        <span className="ml-1 text-xs font-medium text-muted-foreground">Optional</span>
      </h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        These decide whether a role is even possible for you. Leave them blank and we&apos;ll skip most jobs
        abroad, and may skip on-site jobs in your own country too.
      </p>
      <SavingFieldset saving={saving || busy}>
      <div className="mt-5">
        <WorkSetupField
          value={setups}
          onChange={(next) => { setSetups(next); edited("setups"); }}
          error={problem?.box === "setups" ? problem.error : null}
        />
      </div>
      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <WorkCountriesField
          value={countries}
          sources={countrySources}
          onChange={(next) => { setCountries(next); setCountriesChanged(true); edited(); }}
          text={countryText}
          onText={(next) => { setCountryText(next); edited("countries"); }}
          problem={problem}
          editing
        />
        <WorkLanguagesField
          value={languages}
          onChange={(next) => { setLanguages(next); setLanguagesChanged(true); edited(); }}
          text={languageText}
          onText={(next) => { setLanguageText(next); edited("languages"); }}
          problem={problem}
          editing
        />
      </div>
      <div className="mt-5 grid gap-x-5 gap-y-4 sm:grid-cols-2">
        <EditRow label="Work authorization / visa">
          <input
            className={inputCls}
            value={visa}
            onChange={(e) => { setVisa(e.target.value); edited(); }}
            placeholder="e.g. Indian citizen; need sponsorship abroad"
          />
        </EditRow>
        <EditRow label="Open to relocating to" hint={LOCATIONS_HINT}>
          <input
            className={inputCls}
            value={relocate}
            onChange={(e) => { setRelocate(e.target.value); edited(); }}
            placeholder="Cities or countries, separated by commas"
          />
        </EditRow>
      </div>
      <div className="mt-5">
        <span className="label mb-1.5 block">Target salary</span>
        <SalaryFields
          draft={salary}
          onChange={(next) => { setSalary(next); setSalaryChanged(true); edited("from", "to", "currency"); }}
          currencyHint={currency}
          inputClassName={inputCls}
          problem={problem}
        />
      </div>
      </SavingFieldset>
      {err && <p role="alert" className="notice-error mt-4">{err}</p>}
      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button size="sm" variant="outline" onClick={() => void save()} disabled={saving || busy}>
          {saving ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          Save preferences
        </Button>
        {saved && <span className="text-xs font-medium text-ctp-green">Saved — your next scan and fit check will use these.</span>}
      </div>
    </Card>
  );
}
