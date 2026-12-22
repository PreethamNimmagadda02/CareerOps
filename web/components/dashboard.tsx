"use client";

import * as React from "react";
import {
  ArrowUpDown,
  ChevronRight,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Inbox,
  Layers,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShieldX,
  Sparkles,
  X,
} from "lucide-react";
import { useSession } from "next-auth/react";

import { ApplicationInsights } from "@/components/application-detail";
import { ApplicationNotes } from "@/components/application-notes";
import { AddJobDialog } from "@/components/add-job-dialog";
import { useAlerts } from "@/components/alerts-provider";
import { NewForYou } from "@/components/new-for-you";
import { PasteJobDescription } from "@/components/paste-job-description";
import { ReferralDraft } from "@/components/referral-draft";
import { RowSignal, TrackerActions } from "@/components/tracker-signals";
import { TrustLabel } from "@/components/trust-label";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { MetricsCards } from "@/components/metrics-cards";
import { usePipelineStatus } from "@/components/pipeline-provider";
import { LaunchPad } from "@/components/launch-pad";
import { ReportModal } from "@/components/report-modal";
import { RecommendationBadge, ScoreBadge } from "@/components/status-badge";
import { StatusSelect } from "@/components/status-menu";
import { TailoredResumeModal } from "@/components/tailored-resume-modal";
import { useToast } from "@/components/ui/toast";
import { blockedLast, isBlocked, isBlockedUnapplied } from "@/lib/eligibility-sort";
import { normalizeStatus, statusLabel, statusPriority } from "@/lib/status";
import { retryAfterMs, rowPdfLabel, tailorButtonLabel } from "@/lib/tailored-resume";
import { byScoreThenTrust, filterLikelyStale, hiddenStaleNote } from "@/lib/trust-view";
import type { Application, Metrics, OnboardingState, TabCounts } from "@/lib/types";
import type { PipelineCommand } from "@/lib/pipeline";
import { cn } from "@/lib/utils";
import { TAILOR_ERRORS } from "../../src/lib/tailor";

type SortMode = "score" | "date" | "company" | "status";

/** How stale the loaded data must be before a window refocus refetches it. */
const REFRESH_STALE_MS = 30_000;

const TABS = [
  { key: "all", label: "All" },
  { key: "apply", label: "Apply now" },
  { key: "evaluated", label: "Evaluated" },
  { key: "applied", label: "Applied" },
  { key: "interview", label: "Interview" },
  { key: "skip", label: "Skip" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

/** Whether an application belongs under a given filter tab. */
function inTab(app: Application, key: TabKey): boolean {
  const norm = normalizeStatus(app.status);
  if (key === "all") return true;
  if (key === "apply") {
    // The evaluation's verdict when we have one; a strong score otherwise
    // (covers rows evaluated before verdicts were persisted).
    if (norm === "skip") return false;
    if (app.recommendation) return app.recommendation === "APPLY_NOW";
    return (app.score ?? 0) >= 4;
  }
  if (key === "evaluated") {
    return norm === "evaluated" && (app.score !== null || app.recommendation !== null);
  }
  return norm === key;
}

export function Dashboard() {
  return <DashboardInner />;
}

function DashboardInner() {
  // Status only — the table must not re-render on every poll tick of a run's
  // log (see the two-context note in pipeline-provider).
  const { run, running, percent, progressLabel } = usePipelineStatus();
  const { count: alertCount, refresh: refreshAlerts } = useAlerts();
  const toast = useToast();
  const senderName = useSession().data?.user?.name ?? null;

  const [apps, setApps] = React.useState<Application[]>([]);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [metrics, setMetrics] = React.useState<Metrics | null>(null);
  const [tabCounts, setTabCounts] = React.useState<TabCounts | null>(null);
  const [onboarding, setOnboarding] = React.useState<OnboardingState | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<TabKey>("all");
  const [sort, setSort] = React.useState<SortMode>("score");
  const [grouped, setGrouped] = React.useState(true);
  const [hideStale, setHideStale] = React.useState(false);
  const [hideBlocked, setHideBlocked] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [openReport, setOpenReport] = React.useState<{ num: string; title: string } | null>(null);
  const [openTailor, setOpenTailor] = React.useState<{ num: string; title: string } | null>(null);
  const [savingNum, setSavingNum] = React.useState<string | null>(null);
  /** The row whose "Tailor my résumé" request is in flight. */
  const [tailoringNum, setTailoringNum] = React.useState<string | null>(null);
  /** The row asked to wait before tailoring again (the server answered 429). */
  const [tailorWaitNum, setTailorWaitNum] = React.useState<string | null>(null);
  const [expandedNum, setExpandedNum] = React.useState<string | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  /** Epoch ms of the last successful load — gates the on-focus refresh. */
  const lastLoadedAtRef = React.useRef(0);

  // Metrics + tab counts are aggregated server-side (SQL), so they stay correct
  // and cheap regardless of how many application rows are actually loaded below.
  const refreshMetrics = React.useCallback(async () => {
    try {
      const res = await fetch("/api/metrics", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setMetrics(data.metrics as Metrics);
      setTabCounts(data.tabCounts as TabCounts);
    } catch {
      /* non-fatal — the table still renders without the metric cards */
    }
  }, []);

  const load = React.useCallback(async ({ background = false } = {}) => {
    // A background refresh keeps the current table on screen and leaves the
    // Refresh button alone — only a cold load is allowed to show placeholders.
    if (!background) setLoading(true);
    setError(null);
    try {
      const [appsRes, onbRes] = await Promise.all([
        // First page only — subsequent pages load on demand via "Load more".
        fetch("/api/applications", { cache: "no-store" }),
        fetch("/api/onboarding", { cache: "no-store" }),
        refreshMetrics(),
      ]);
      const appsData = await appsRes.json();
      if (!appsRes.ok) throw new Error(appsData.error || "Failed to load");
      setApps(appsData.applications as Application[]);
      setNextCursor((appsData.nextCursor as string | null) ?? null);
      if (onbRes.ok) {
        const onbData = await onbRes.json();
        setOnboarding(onbData.onboarding as OnboardingState);
      }
      lastLoadedAtRef.current = Date.now();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      if (!background) setLoading(false);
    }
  }, [refreshMetrics]);

  const loadMore = React.useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/applications?cursor=${encodeURIComponent(nextCursor)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load more");
      setApps((prev) => [...prev, ...(data.applications as Application[])]);
      setNextCursor((data.nextCursor as string | null) ?? null);
    } catch (err) {
      toast.error("Couldn't load more", (err as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, toast]);

  React.useEffect(() => {
    void load();
  }, [load]);

  // Keep the "next step" accurate after the user edits their profile on the
  // /profile route and navigates/tabs back.
  //
  // Reading a job posting in another tab and flicking back is the core loop of
  // this app, so an unconditional refetch here fired three requests every few
  // seconds and briefly disabled the toolbar each time. Refresh in the
  // background, no more than once per REFRESH_STALE_MS, and never while a run
  // is live — that run's own `onDone` already reloads.
  React.useEffect(() => {
    const onFocus = () => {
      if (running) return;
      if (Date.now() - lastLoadedAtRef.current < REFRESH_STALE_MS) return;
      void load({ background: true });
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load, running]);

  // Background refreshes score jobs without the user pressing anything. When a
  // poll finds more new matches than before, reload the table so those jobs show
  // up there too — unless a run is live, since its own `onDone` reloads.
  const prevAlertCountRef = React.useRef(alertCount);
  React.useEffect(() => {
    const prev = prevAlertCountRef.current;
    prevAlertCountRef.current = alertCount;
    if (alertCount > prev && !running) void load({ background: true });
  }, [alertCount, running, load]);

  const launchRun = React.useCallback(
    (command: PipelineCommand) =>
      run(command, {
        onDone: () => {
          void load();
          void refreshAlerts();
        },
      }),
    [run, load, refreshAlerts],
  );

  const {
    rows: filtered,
    hiddenStale,
    hiddenBlocked,
  } = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = apps.filter((a) => {
      if (!inTab(a, tab)) return false;
      if (!q) return true;
      return (
        a.company.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q) ||
        (a.location ?? "").toLowerCase().includes(q) ||
        (a.notes ?? "").toLowerCase().includes(q) ||
        (a.status ?? "").toLowerCase().includes(q)
      );
    });

    // Never hides a job already applied to (see isBlockedUnapplied).
    const visible = hideBlocked ? list.filter((a) => !isBlockedUnapplied(a)) : list;
    const blockedHidden = list.length - visible.length;

    const { shown, hidden } = filterLikelyStale(visible, hideStale);

    const byMode = (a: Application, b: Application) => {
      switch (sort) {
        case "score":
          return byScoreThenTrust(a, b);
        case "date":
          return b.date.localeCompare(a.date);
        case "company":
          return a.company.toLowerCase().localeCompare(b.company.toLowerCase());
        case "status":
          return statusPriority(a.status) - statusPriority(b.status);
      }
    };

    const rows = shown.sort((a, b) => {
      if (grouped) {
        const pi = statusPriority(a.status);
        const pj = statusPriority(b.status);
        if (pi !== pj) return pi - pj;
      }
      const byBlocked = blockedLast(a, b);
      if (byBlocked !== 0) return byBlocked;
      return byMode(a, b);
    });
    return { rows, hiddenStale: hidden, hiddenBlocked: blockedHidden };
  }, [apps, tab, sort, grouped, search, hideStale, hideBlocked]);

  const changeStatus = React.useCallback(
    async (app: Application, newStatus: string) => {
      setSavingNum(app.num);
      try {
        const res = await fetch("/api/applications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            num: app.num,
            reportNumber: app.reportNumber ?? undefined,
            newStatus,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update");
        const appliedAt = (data.appliedAt as string | null | undefined) ?? null;
        setApps((prev) =>
          prev.map((a) =>
            a.num === app.num
              ? { ...a, status: newStatus, normStatus: normalizeStatus(newStatus), appliedAt }
              : a,
          ),
        );
        toast.success(
          "Status updated",
          `${app.company} → ${statusLabel(normalizeStatus(newStatus))}`,
        );
        // A status change shifts the funnel — refresh the SQL-aggregated
        // metrics + tab counts so the cards and tab badges stay accurate.
        void refreshMetrics();
        // A job that is no longer "Evaluated" stops being a new match: drop it
        // from the strip and the badge now, not at the next poll.
        void refreshAlerts();
      } catch (err) {
        toast.error("Couldn't update status", (err as Error).message);
      } finally {
        setSavingNum(null);
      }
    },
    [toast, refreshMetrics, refreshAlerts],
  );

  // "I followed up" / "Not now" on a follow-up nudge. The server stamps the
  // answer, and storing that stamp on the row is what clears the nudge.
  const followUp = React.useCallback(
    async (app: Application, action: "done" | "dismiss") => {
      try {
        const res = await fetch("/api/applications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ num: app.num, followUp: action }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 404) {
          throw new Error("This job's status has changed. Refresh to see the latest.");
        }
        if (!res.ok) throw new Error(data.error || "Failed to save");
        const lastFollowUpAt = data.lastFollowUpAt as string | undefined;
        if (!lastFollowUpAt) throw new Error("Failed to save");
        setApps((prev) => prev.map((a) => (a.num === app.num ? { ...a, lastFollowUpAt } : a)));
      } catch (err) {
        toast.error("Couldn't save that", (err as Error).message);
      }
    },
    [toast],
  );

  // Records that a referral request was copied. The copy already happened, so
  // a failure here is only logged, never shown.
  const referralCopied = React.useCallback(async (num: string) => {
    try {
      const res = await fetch("/api/applications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ num, referralCopied: true }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to record the copy");
      }
    } catch (err) {
      console.error("Couldn't record the referral request", err);
    }
  }, []);

  const saveNotes = React.useCallback(
    async (num: string, notes: string) => {
      try {
        const res = await fetch("/api/applications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ num, notes }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Failed to save");
        setApps((prev) => prev.map((a) => (a.num === num ? { ...a, notes } : a)));
      } catch (err) {
        toast.error("Couldn't save notes", (err as Error).message);
        throw err;
      }
    },
    [toast],
  );

  // A hand-added job starts unscored: reload, then score it right away unless
  // another run is already going (it'd be picked up by the next score run).
  const onJobAdded = React.useCallback(() => {
    if (running) {
      toast.success("Job added", "It'll be scored on your next fit check.");
      void load({ background: true });
    } else {
      toast.success("Job added", "Scoring it against your CV now.");
      void load({ background: true });
      launchRun("evaluate:all");
    }
  }, [running, toast, load, launchRun]);

  // A pasted description stands in for a page scoring couldn't read: save it,
  // then score it now unless a run is already going.
  const saveJobDescription = React.useCallback(
    async (num: string, jdText: string) => {
      try {
        const res = await fetch("/api/applications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ num, jdText }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Failed to save");
        setApps((prev) => prev.map((a) => (a.num === num ? { ...a, jdError: null } : a)));
        if (running) {
          toast.success("Description saved", "It'll be scored on your next fit check.");
        } else {
          toast.success("Description saved", "Scoring this job now.");
          launchRun("evaluate:all");
        }
      } catch (err) {
        toast.error("Couldn't save the description", (err as Error).message);
        throw err;
      }
    },
    [running, toast, launchRun],
  );

  const openReportFor = React.useCallback(
    (r: { num: string; title: string }) => setOpenReport(r),
    [],
  );

  // The row's Tailor button. A job with a tailored résumé opens its review. One without starts
  // tailoring first, then opens the review, which follows the job as it runs.
  const tailorWaitTimerRef = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(tailorWaitTimerRef.current), []);

  const startTailor = React.useCallback(
    async (app: Application) => {
      const open = () => setOpenTailor({ num: app.num, title: `${app.company} — ${app.role}` });
      if (app.tailorStatus !== null) {
        open();
        return;
      }
      setTailoringNum(app.num);
      try {
        const res = await fetch(`/api/applications/${app.num}/tailored-resume`, {
          method: "POST",
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          const tailorStatus = typeof data.status === "string" ? data.status : "drafting";
          setApps((prev) => prev.map((a) => (a.num === app.num ? { ...a, tailorStatus } : a)));
        } else if (res.status === 409) {
          // Already being made (say, from another tab): the review shows how it's going, and
          // the reload gives the row its real status.
          void load({ background: true });
        } else {
          // Only the status is logged: the body can carry the user's details.
          console.warn(`[tailored-resume] couldn't start tailoring (HTTP ${res.status})`);
          toast.error("Couldn't start tailoring", data.error || TAILOR_ERRORS.unknown);
          if (res.status === 429) {
            // Too soon after the last start: hold the button for as long as the server asks.
            setTailorWaitNum(app.num);
            window.clearTimeout(tailorWaitTimerRef.current);
            tailorWaitTimerRef.current = window.setTimeout(
              () => setTailorWaitNum(null),
              retryAfterMs(res.headers.get("Retry-After")),
            );
          }
          return;
        }
        open();
      } catch (err) {
        console.warn(
          `[tailored-resume] couldn't start tailoring (${err instanceof Error ? err.name : "unknown error"})`,
        );
        toast.error("Couldn't start tailoring", TAILOR_ERRORS.unknown);
      } finally {
        setTailoringNum(null);
      }
    },
    [toast, load],
  );

  const closeTailor = React.useCallback(
    (changed: boolean) => {
      setOpenTailor(null);
      // `load` refreshes the metrics too, so the "With PDF" count follows the row's download icon.
      if (changed) void load({ background: true });
    },
    [load],
  );

  const toggleExpanded = React.useCallback(
    (num: string) => setExpandedNum((cur) => (cur === num ? null : num)),
    [],
  );

  const cycleSort = () => {
    const order: SortMode[] = ["score", "date", "company", "status"];
    setSort((s) => order[(order.indexOf(s) + 1) % order.length]);
  };

  const hasApps = apps.length > 0;
  const staleNote = hiddenStaleNote(hiddenStale);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      {/* Page heading */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Command center</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Discover, score, and track every role — all in one place.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" /> Add a job
          </Button>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            {loading ? <Spinner className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
            Refresh
          </Button>
        </div>
      </div>

      <NewForYou />

      <AddJobDialog open={addOpen} onClose={() => setAddOpen(false)} onAdded={onJobAdded} />

      {/* Guided activation — the single focal point that tells the user what's next. */}
      <LaunchPad
        onboarding={onboarding}
        loading={loading && onboarding === null}
        running={running}
        percent={percent}
        progressLabel={progressLabel}
        onRun={launchRun}
      />

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {hasApps ? (
        <>
          {metrics && <MetricsCards metrics={metrics} />}

          {/* Controls */}
          <div className="flex flex-col gap-3">
            {/* Search bar */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                id="app-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by company, role, location, status, or notes…"
                aria-label="Search applications"
                className="h-9 w-full rounded-lg border border-border/70 bg-card/60 pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Tab filters + sort/group */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex flex-wrap gap-1 rounded-lg border border-border/70 bg-card/60 p-1"
                role="tablist"
                aria-label="Filter applications"
              >
                {TABS.map((t) => (
                  <button
                    key={t.key}
                    role="tab"
                    aria-selected={tab === t.key}
                    onClick={() => setTab(t.key)}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                      tab === t.key
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {t.label}{" "}
                    <span className="text-xs tabular-nums opacity-70">
                      {tabCounts ? tabCounts[t.key] : ""}
                    </span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={cycleSort}>
                  <ArrowUpDown className="h-4 w-4" /> Sort: {sort}
                </Button>
                <Button
                  variant={grouped ? "default" : "outline"}
                  size="sm"
                  onClick={() => setGrouped((g) => !g)}
                >
                  <Layers className="h-4 w-4" /> Group
                </Button>
                <Button
                  variant={hideStale ? "default" : "outline"}
                  size="sm"
                  aria-pressed={hideStale}
                  onClick={() => setHideStale((h) => !h)}
                >
                  <EyeOff className="h-4 w-4" /> Hide likely-stale listings
                </Button>
                <Button
                  variant={hideBlocked ? "default" : "outline"}
                  size="sm"
                  aria-pressed={hideBlocked}
                  onClick={() => setHideBlocked((h) => !h)}
                >
                  <ShieldX className="h-4 w-4" /> Hide jobs I can&apos;t get
                </Button>
              </div>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-hidden rounded-xl border border-border/80 bg-card/40">
            <div className="max-h-[70vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-card text-xs uppercase tracking-wide text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="w-8 px-2 py-2.5" aria-label="Expand" />
                    <th className="px-3 py-2.5 text-left font-semibold">Score</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Company</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Role</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Verdict</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Status</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  <Rows
                    apps={filtered}
                    grouped={grouped}
                    savingNum={savingNum}
                    expandedNum={expandedNum}
                    onToggleExpanded={toggleExpanded}
                    senderName={senderName}
                    onChangeStatus={changeStatus}
                    onFollowUp={followUp}
                    onOpenReport={openReportFor}
                    onReferralCopied={referralCopied}
                    onSaveNotes={saveNotes}
                    onSaveJd={saveJobDescription}
                    tailoringNum={tailoringNum}
                    tailorWaitNum={tailorWaitNum}
                    onTailor={startTailor}
                  />
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-10 text-center text-muted-foreground">
                        {hiddenStale > 0
                          ? "Only likely-stale listings match. Turn off “Hide likely-stale listings” to see them."
                          : hiddenBlocked > 0
                            ? "Only jobs you can't get match. Turn off “Hide jobs I can't get” to see them."
                            : search.trim()
                              ? `No applications match "${search.trim()}".`
                              : "No applications match this filter."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {staleNote && <p className="text-xs text-muted-foreground">{staleNote}</p>}

          {/* Pagination — the list is fetched a page at a time so a large
              account never loads its whole history at once. Search/sort above
              operate on the rows loaded so far. */}
          {nextCursor && !search.trim() && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? (
                  <Spinner className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
                Load more
              </Button>
            </div>
          )}
        </>
      ) : loading ? (
        <div className="overflow-hidden rounded-xl border border-border/80 bg-card/40 p-3 space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-2 py-2">
              <Skeleton className="h-4 w-8 rounded-full" />
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-6 w-20 rounded-md" />
            </div>
          ))}
        </div>
      ) : (
        <EmptyRoles onboarding={onboarding} onRun={launchRun} running={running} />
      )}

      <ReportModal
        reportNumber={openReport?.num ?? null}
        title={openReport?.title}
        onClose={() => setOpenReport(null)}
      />
      <TailoredResumeModal
        applicationId={openTailor?.num ?? null}
        title={openTailor?.title}
        onClose={closeTailor}
      />
    </div>
  );
}

/** Friendly placeholder shown until the first roles are discovered. */
function EmptyRoles({
  onboarding,
  onRun,
  running,
}: {
  onboarding: OnboardingState | null;
  onRun: (command: PipelineCommand) => void;
  running: PipelineCommand | null;
}) {
  const ready = onboarding?.nextStep === "scan";
  const message = ready
    ? "You're ready — run a scan to discover roles that match your keywords."
    : "Finish the steps above, then run a scan to discover matching roles.";

  return (
    <Card className="bg-grid relative flex flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="brand-gradient flex h-12 w-12 items-center justify-center rounded-2xl opacity-90">
        <Inbox className="h-6 w-6 text-white" />
      </span>
      <div>
        <p className="font-display text-base font-semibold">No roles yet</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{message}</p>
      </div>
      {ready && (
        <Button size="sm" onClick={() => onRun("scan:fallback")} disabled={running !== null}>
          {running === "scan" || running === "scan:fallback" ? (
            <Spinner className="h-4 w-4" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          Run scan
        </Button>
      )}
    </Card>
  );
}

interface RowHandlers {
  savingNum: string | null;
  expandedNum: string | null;
  onToggleExpanded: (num: string) => void;
  onChangeStatus: (app: Application, status: string) => void;
  onFollowUp: (app: Application, action: "done" | "dismiss") => Promise<void>;
  onOpenReport: (r: { num: string; title: string }) => void;
  onReferralCopied: (num: string) => void;
  onSaveNotes: (num: string, notes: string) => Promise<void>;
  onSaveJd: (num: string, jdText: string) => Promise<void>;
  tailoringNum: string | null;
  tailorWaitNum: string | null;
  onTailor: (app: Application) => void;
}

/**
 * One application row. Memoized so status updates / row expansion / console
 * streams only re-render the rows whose props actually changed. Clicking the
 * row toggles the insights drawer; interactive children stop propagation.
 */
const AppRow = React.memo(function AppRow({
  app,
  saving,
  expanded,
  onToggleExpanded,
  onChangeStatus,
  onOpenReport,
}: {
  app: Application;
  saving: boolean;
  expanded: boolean;
  onToggleExpanded: RowHandlers["onToggleExpanded"];
  onChangeStatus: RowHandlers["onChangeStatus"];
  onOpenReport: RowHandlers["onOpenReport"];
}) {
  const blockedReason = isBlocked(app)
    ? app.eligibility?.reasons.find((r) => r.level === "blocked")
    : undefined;
  return (
    <tr
      className={cn(
        "cursor-pointer border-t border-border/60 transition-colors hover:bg-accent/40",
        expanded && "bg-accent/30",
      )}
      onClick={() => onToggleExpanded(app.num)}
      aria-expanded={expanded}
    >
      <td className="px-2 py-2 text-center">
        <ChevronRight
          className={cn(
            "h-4 w-4 text-muted-foreground/50 transition-transform",
            expanded && "rotate-90 text-muted-foreground",
          )}
        />
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        <ScoreBadge score={app.score} />
      </td>
      <td className="px-3 py-2 font-medium">{app.company}</td>
      <td className="max-w-[24rem] px-3 py-2 text-muted-foreground">
        <span className="line-clamp-1" title={app.role}>
          {app.role}
        </span>
        {(app.location || app.trustLevel != null) && (
          <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            {app.location && (
              <span
                className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground/80"
                title={app.location}
              >
                <MapPin className="h-3 w-3 shrink-0" />
                <span className="line-clamp-1">{app.location}</span>
              </span>
            )}
            <TrustLabel app={app} variant="row" />
          </span>
        )}
        <RowSignal app={app} />
        {app.score === null && app.jdError && (
          <span className="mt-0.5 block text-xs text-ctp-yellow">
            Couldn&apos;t read the job description. Open to paste it.
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        <RecommendationBadge recommendation={app.recommendation} />
        {blockedReason && (
          <span className="mt-0.5 block whitespace-normal text-xs text-ctp-red">
            {blockedReason.text}
          </span>
        )}
      </td>
      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
        <StatusSelect
          status={app.status}
          saving={saving}
          onChange={(s) => onChangeStatus(app, s)}
        />
      </td>
      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-end gap-1">
          {app.reportNumber && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                onOpenReport({
                  num: app.reportNumber!,
                  title: `${app.company} — ${app.role}`,
                })
              }
              title={`Open report #${app.reportNumber}`}
            >
              <FileText className="h-4 w-4" /> #{app.reportNumber}
            </Button>
          )}
          {app.tailoredPdf && (
            <a
              href={`/api/applications/${app.num}/tailored-resume/pdf`}
              download
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title={rowPdfLabel(app.tailorStatus)}
              aria-label={rowPdfLabel(app.tailorStatus)}
            >
              <Download className="h-4 w-4" />
            </a>
          )}
          {app.jobUrl && (
            <a
              href={app.jobUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Open job posting"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
        </div>
      </td>
    </tr>
  );
});

function Rows({
  apps,
  grouped,
  savingNum,
  expandedNum,
  onToggleExpanded,
  senderName,
  onChangeStatus,
  onFollowUp,
  onOpenReport,
  onReferralCopied,
  onSaveNotes,
  onSaveJd,
  tailoringNum,
  tailorWaitNum,
  onTailor,
}: RowHandlers & { apps: Application[]; grouped: boolean; senderName: string | null }) {
  const rows: React.ReactNode[] = [];
  let prevStatus = "";

  for (const app of apps) {
    const norm = normalizeStatus(app.status);
    if (grouped && norm !== prevStatus) {
      prevStatus = norm;
      rows.push(
        <tr key={`group-${norm}`} className="bg-background/60">
          <td
            colSpan={7}
            className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
          >
            {statusLabel(norm)}
          </td>
        </tr>,
      );
    }

    const expanded = expandedNum === app.num;
    const tailorHeld = tailoringNum === app.num || tailorWaitNum === app.num;
    rows.push(
      <AppRow
        key={app.num}
        app={app}
        saving={savingNum === app.num}
        expanded={expanded}
        onToggleExpanded={onToggleExpanded}
        onChangeStatus={onChangeStatus}
        onOpenReport={onOpenReport}
      />,
    );

    if (expanded) {
      rows.push(
        <tr key={`${app.num}-detail`} className="border-t border-border/40 bg-accent/15">
          <td />
          <td colSpan={6} className="animate-fade-in px-3 pb-4 pt-2">
            <ApplicationInsights app={app} />
            {app.score !== null && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {/* aria-disabled, not disabled: the button keeps keyboard focus while its
                    request runs, and the review hands focus back to it when it closes. */}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-disabled={tailorHeld}
                  onClick={() => {
                    if (!tailorHeld) onTailor(app);
                  }}
                  className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                >
                  {tailoringNum === app.num ? (
                    <Spinner className="h-3.5 w-3.5" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {tailorButtonLabel(app.tailorStatus)}
                </Button>
                {tailorWaitNum === app.num && (
                  <span className="text-xs text-muted-foreground">
                    Wait a few seconds, then try again.
                  </span>
                )}
              </div>
            )}
            {app.score === null && app.jdError && (
              <PasteJobDescription
                key={`jd-${app.num}`}
                reason={app.jdError}
                onSave={(jdText) => onSaveJd(app.num, jdText)}
              />
            )}
            <TrackerActions app={app} onChangeStatus={onChangeStatus} onFollowUp={onFollowUp} />
            <ReferralDraft
              key={`referral-${app.num}`}
              app={app}
              senderName={senderName}
              onCopied={onReferralCopied}
            />
            <ApplicationNotes
              key={app.num}
              initial={app.notes}
              onSave={(notes) => onSaveNotes(app.num, notes)}
            />
          </td>
        </tr>,
      );
    }
  }

  return <>{rows}</>;
}
