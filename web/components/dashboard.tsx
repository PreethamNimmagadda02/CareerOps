"use client";

import * as React from "react";
import {
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  MapPin,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";

import { ApplicationInsights } from "@/components/application-detail";
import { ApplicationNotes } from "@/components/application-notes";
import { AddJobDialog } from "@/components/add-job-dialog";
import { useAlerts } from "@/components/alerts-provider";
import { Momentum } from "@/components/momentum";
import { NewForYou } from "@/components/new-for-you";
import { morePlacesLabel, OtherPlaces } from "@/components/other-places";
import { PasteJobDescription } from "@/components/paste-job-description";
import { ReferralDraft } from "@/components/referral-draft";
import { RowSignal, TrackerActions } from "@/components/tracker-signals";
import { TrustLabel } from "@/components/trust-label";

import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { PipelineFunnel } from "@/components/pipeline-funnel";
import { usePipelineStatus } from "@/components/pipeline-provider";
import { useProgress } from "@/components/progress-provider";
import { LaunchPad, PipelineActions } from "@/components/launch-pad";
import { RecommendationBadge, ScoreBadge } from "@/components/status-badge";
import { StatusSelect } from "@/components/status-menu";
import { useToast } from "@/components/ui/toast";
import { hasMoreMatches } from "@/lib/alerts-view";
import { isEvaluated, readAllApplications, trackReads } from "@/lib/all-applications";
import { searchFilter } from "@/lib/app-search";
import { blockedLast, isBlocked, isBlockedUnapplied } from "@/lib/eligibility-sort";
import { nextSteps, type NextStep } from "@/lib/next-steps";
import { normalizeStatus, statusLabel, statusPriority } from "@/lib/status";
import { retryAfterMs, rowPdfLabel, tailorButtonLabel } from "@/lib/tailored-resume";
import { byScoreThenTrust, filterLikelyStale, hiddenStaleNote } from "@/lib/trust-view";
import type {
  Application,
  ApplicationDetails,
  Metrics,
  OnboardingState,
  TabCounts,
} from "@/lib/types";
import type { DashboardData } from "@/lib/page-data";
import type { PipelineCommand } from "@/lib/pipeline";
import { isSetUp } from "@/lib/setup";
import { shownBefore } from "@/lib/shown-before";
import {
  followScores,
  holdOrder,
  landingDelays,
  mergeScored,
  newScores,
} from "@/lib/live-scores";
import { useApplicationDetails, type DetailsState } from "@/lib/use-application-details";
import { GLIDE_MS } from "@/lib/glide";
import { holdScroll, keepPlace } from "@/lib/keep-place";
import { useHydrating } from "@/lib/use-hydrating";
import { FOLD_MS } from "@/lib/use-leaving";
import { useGlide } from "@/lib/use-glide";
import { useInList } from "@/lib/use-in-list";
import { useStatusChanges } from "@/lib/use-status-changes";
import { cn } from "@/lib/utils";
import { waitWhileSeen } from "@/lib/wait-while-seen";
import { followUpState } from "../../src/lib/follow-up";
import { TAILOR_ERRORS } from "../../src/lib/tailor";

/** Stands in for a window whose code didn't arrive, and says so when it is asked for. */
function MissingWindow(props: {
  application?: Application | null;
  applicationId?: string | null;
  onClose: (changed: boolean) => void;
}) {
  const { onClose } = props;
  const toast = useToast();
  const asked = Boolean(props.application ?? props.applicationId);
  React.useEffect(() => {
    if (!asked) return;
    toast.error("Couldn't open that", "Reload the page and try again.");
    onClose(false);
  }, [asked, onClose, toast]);
  return null;
}

// Both open on a click, so the page doesn't wait for their code: it comes once the page is up.
const ReportModal = dynamic<{
  application: Application | null;
  details: DetailsState | undefined;
  onClose: () => void;
}>(
  () => import("@/components/report-modal").then((m) => m.ReportModal, () => MissingWindow),
  { ssr: false },
);
const TailoredResumeModal = dynamic<{
  applicationId: string | null;
  title?: string;
  onClose: (changed: boolean) => void;
}>(
  () =>
    import("@/components/tailored-resume-modal").then(
      (m) => m.TailoredResumeModal,
      () => MissingWindow,
    ),
  { ssr: false },
);

type SortMode = "score" | "date" | "company" | "status";

const SORT_LABELS: Record<SortMode, string> = {
  score: "Score",
  date: "Newest",
  company: "Company",
  status: "Status",
};

/** How long a row opened from "Next up" stays tinted, so the eye finds it. */
const FLASH_MS = 1600;

/** After this long the last of the scores that came together has counted up. */
const LANDED_MS = 1000;
const NOTHING_LANDS: ReadonlyMap<string, number> = new Map();

/** The one line under the greeting: what is waiting, in the candidate's own numbers. */
function summaryLine(toApply: number | null, followUps: number): string {
  if (toApply === null) return "Find, score and track every role in one place.";
  const parts: string[] = [];
  if (toApply > 0) parts.push(`${toApply} ${toApply === 1 ? "role is" : "roles are"} worth applying to`);
  if (followUps > 0) parts.push(`${followUps} ${followUps === 1 ? "follow-up is" : "follow-ups are"} due`);
  if (parts.length === 0) return "Nothing is waiting on you. Your pipeline is up to date.";
  return `${parts.join(", and ")}.`;
}

/** How many jobs the table draws at first, and how many more each "Show more" adds. */
const ROWS_AT_ONCE = 100;
/** How many come with the page: enough for a tall screen. */
const ROWS_AT_FIRST = 20;

/** How long the pointer rests on a row before its details are read, ready for a click. */
const PEEK_MS = 80;

/** What a job without a score has to show: nothing was found out about it yet. */
const NO_DETAILS: ApplicationDetails = {
  archetype: null,
  tldr: null,
  remote: null,
  comp: null,
  recommendationNote: null,
  dimensions: [],
  gaps: [],
};

/** One page of the user's jobs, or of those scored since a time. */
async function readApplicationsPage(cursor: string | null, scoredSince?: string) {
  const query = new URLSearchParams({ ...(cursor && { cursor }), ...(scoredSince && { scoredSince }) });
  const res = await fetch(`/api/applications?${query}`, { cache: "no-store" });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Failed to load");
  return data as { applications: Application[]; nextCursor: string | null; asOf: string };
}

/** Every job, or every one scored since a time, and the time to ask from after this. */
async function readJobs(onPage: (soFar: Application[]) => boolean, scoredSince?: string) {
  let asOf = "";
  const jobs = await readAllApplications(async (cursor) => {
    const page = await readApplicationsPage(cursor, scoredSince);
    asOf ||= page.asOf;
    return page;
  }, onPage);
  return { jobs, asOf };
}

/** The order the rows keep while someone is using the list, and the jobs scored meanwhile. */
interface HeldOrder {
  /** The way of looking at the list that this order belongs to. */
  view: string;
  order: string[];
  scored: ReadonlySet<string>;
}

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

export function Dashboard({
  name,
  seenScore,
  initial,
}: {
  name: string | null;
  /** The best score whose celebration the user has closed. */
  seenScore: number | null;
  /** What came with the page; null when it couldn't be read, and the browser asks for it. */
  initial: DashboardData | null;
}) {
  const firstName = name?.trim().split(/\s+/)[0] || null;
  // Status only — the table must not re-render on every poll tick of a run's
  // log (see the two-context note in pipeline-provider).
  const { run, running, lastOutcome, percent, progressLabel } = usePipelineStatus();
  const { count, counted, refresh: refreshAlerts } = useAlerts();
  const alertCount = counted ? count : null;
  const { refresh: refreshProgress } = useProgress();
  const toast = useToast();

  const [apps, setApps] = React.useState<Application[]>(() =>
    initial ? (JSON.parse(initial.applications) as Application[]) : [],
  );
  const { details, read: readDetails, forget: forgetDetails } = useApplicationDetails();
  const [metrics, setMetrics] = React.useState<Metrics | null>(initial?.metrics ?? null);
  const [tabCounts, setTabCounts] = React.useState<TabCounts | null>(initial?.tabCounts ?? null);
  const [onboarding, setOnboarding] = React.useState<OnboardingState | null>(
    initial?.onboarding ?? null,
  );
  const [loading, setLoading] = React.useState(initial === null);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<TabKey>("all");
  const [sort, setSort] = React.useState<SortMode>("score");
  const [grouped, setGrouped] = React.useState(true);
  const [hideStale, setHideStale] = React.useState(false);
  const [hideBlocked, setHideBlocked] = React.useState(false);
  const [search, setSearch] = React.useState("");
  // The page comes with the rows a screen can show; the browser draws the others itself.
  const [rowsShown, setRowsShown] = React.useState(useHydrating() ? ROWS_AT_FIRST : ROWS_AT_ONCE);
  const [openReport, setOpenReport] = React.useState<Application | null>(null);
  const [openTailor, setOpenTailor] = React.useState<{ num: string; title: string } | null>(null);
  /** The row whose "Tailor my résumé" request is in flight. */
  const [tailoringNum, setTailoringNum] = React.useState<string | null>(null);
  /** The row asked to wait before tailoring again (the server answered 429). */
  const [tailorWaitNum, setTailorWaitNum] = React.useState<string | null>(null);
  const [expandedNum, setExpandedNum] = React.useState<string | null>(null);
  /** The job whose details are folding shut. */
  const [foldingNum, setFoldingNum] = React.useState<string | null>(null);
  /** The job on its way to a place below the rows that are drawn. */
  const [leavingNum, setLeavingNum] = React.useState<string | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);
  /** The row "Next up" just opened: scrolled to once, and tinted for a moment. */
  const [focusNum, setFocusNum] = React.useState<string | null>(null);
  const [flashNum, setFlashNum] = React.useState<string | null>(null);
  const [listRef, inList] = useInList();
  const rowsRef = React.useRef<HTMLTableSectionElement>(null);
  /** Called just before rows change places, so that they glide there. */
  const glide = useGlide(rowsRef);
  const [held, setHeld] = React.useState<HeldOrder | null>(null);
  /** Asks for the jobs scored since the last answer. */
  const asOfRef = React.useRef(initial?.asOf ?? null);
  /** What is on the screen, for answers that arrive later. */
  const screenRef = React.useRef({
    apps,
    rows: [] as Application[],
    view: "",
    inUse: false,
    expandedNum,
  });
  /** Epoch ms of the last successful load — gates the on-focus refresh. */
  const lastLoadedAtRef = React.useRef(0);
  const [reads] = React.useState(trackReads);

  /** Shows a change that was saved, also when a load that began before it is still running. */
  const changeRow = React.useCallback(
    (num: string, change: Partial<Application>) => {
      reads.changed(num, change);
      setApps((prev) => prev.map((a) => (a.num === num ? { ...a, ...change } : a)));
    },
    [reads],
  );

  const { changeStatus, overlay, moved, settleMoved } = useStatusChanges({
    rows: () => screenRef.current.rows,
    glide,
    changeRow,
    onSaved: () => {
      // The cards and the tab badges are counted by the server.
      void refreshMetrics();
      // A job that is no longer "Evaluated" stops being a new match: drop it
      // from the strip and the badge now, not at the next poll.
      void refreshAlerts();
      // An application sent, a reply, an interview: each moves the level.
      void refreshProgress();
    },
  });

  /** New scores must not move the rows under someone who is using the list: they stay put. */
  const holdRows = React.useCallback((scored: string[]) => {
    const { inUse, rows, view } = screenRef.current;
    if (scored.length === 0 || !inUse) return;
    setHeld((now) => ({
      view,
      order: now?.order ?? rows.map((app) => app.num),
      scored: new Set([...(now?.scored ?? []), ...scored]),
    }));
  }, []);

  /** The scores that have just come in, until they have counted up. */
  const [landing, setLanding] = React.useState<ReadonlyMap<string, number>>(NOTHING_LANDS);
  React.useEffect(() => {
    if (landing.size === 0) return;
    const timer = window.setTimeout(() => setLanding(NOTHING_LANDS), LANDED_MS);
    return () => window.clearTimeout(timer);
  }, [landing]);
  const land = React.useCallback((scored: string[]) => {
    const rows = screenRef.current.rows.map((app) => app.num);
    setLanding(landingDelays(rows, scored));
  }, []);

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

  /** The run that is over while its result is still being read. Its button stays busy till then. */
  const [settling, setSettling] = React.useState<PipelineCommand | null>(null);
  const load = React.useCallback(async ({ background = false } = {}) => {
    const isNewest = reads.start();
    // A background refresh keeps the current table on screen and leaves the
    // Refresh button alone — only a cold load is allowed to show placeholders.
    if (!background) setLoading(true);
    setError(null);
    try {
      const showOnboarding = async () => {
        const res = await fetch("/api/onboarding", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!isNewest()) return;
        setOnboarding(data.onboarding as OnboardingState);
        setSettling(null);
      };
      const show = (read: Application[]) => {
        const { apps: shown } = screenRef.current;
        // A job that isn't in the list yet has no place to keep.
        const known = new Set(shown.map((app) => app.num));
        const scored = newScores(shown, read).filter((num) => known.has(num));
        holdRows(scored);
        if (scored.length > 0) {
          land(scored);
          glide();
        }
        setApps(overlay(reads.withChanges(read)));
      };
      const [{ jobs, asOf }] = await Promise.all([
        readJobs((soFar) => {
          if (!isNewest()) return false;
          forgetDetails();
          // The first page of a refresh must not shorten a list that is all here.
          if (soFar.length >= screenRef.current.apps.length) show(soFar);
          return true;
        }),
        showOnboarding(),
        refreshMetrics(),
      ]);
      if (!isNewest()) return;
      show(jobs);
      asOfRef.current = asOf;
      lastLoadedAtRef.current = Date.now();
    } catch (err) {
      if (isNewest()) setError((err as Error).message);
    } finally {
      // Also after a background load: the one it overtook may have shown the placeholders.
      if (isNewest()) setLoading(false);
    }
  }, [reads, overlay, refreshMetrics, forgetDetails, holdRows, land, glide]);

  // Nothing to ask for when every job came with the page, unless Back brought an old page. A click
  // on the logo sends the page again: this one stays, and only notes the new data for Back.
  const started = React.useRef(false);
  React.useEffect(() => {
    const isNew = initial !== null && !shownBefore(initial);
    if (started.current) return;
    started.current = true;
    if (isNew && initial.nextCursor === null) lastLoadedAtRef.current = Date.now();
    else void load({ background: initial !== null });
  }, [load, initial]);

  // Keep the "next step" accurate after the user edits their profile on the
  // /profile route and navigates/tabs back.
  //
  // Reading a job posting in another tab and flicking back is the core loop of
  // this app, so an unconditional refetch here fired three requests every few
  // seconds and briefly disabled the toolbar each time. Refresh in the
  // background, no more than once per REFRESH_STALE_MS, and never while a run
  // is live — its end already reloads.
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
  // up there too — unless a run is live, since its end reloads.
  const prevAlertCountRef = React.useRef(alertCount);
  React.useEffect(() => {
    const prev = prevAlertCountRef.current;
    prevAlertCountRef.current = alertCount;
    if (hasMoreMatches(prev, alertCount) && !running) void load({ background: true });
  }, [alertCount, running, load]);

  // The end of a run, also of one that was going when the page opened. Reading everything again
  // takes off the jobs whose description ruled the user out, too. Before the page is drawn, so that
  // no button shows the count from before the run.
  const wasRunning = React.useRef(running);
  React.useLayoutEffect(() => {
    const ended = running === null ? wasRunning.current : null;
    wasRunning.current = running;
    if (ended === null || lastOutcome === "refused") return;
    setSettling(ended);
    void load().finally(() => setSettling(null));
    void refreshAlerts();
  }, [running, lastOutcome, load, refreshAlerts]);

  // While jobs are being scored, each score shows as soon as it is saved.
  React.useEffect(() => {
    if (running !== "evaluate:all") return;
    let stopped = false;
    void followScores({
      ask: async () => {
        const since = asOfRef.current;
        if (since === null) return; // the list itself is still being read
        const { jobs, asOf } = await readJobs(() => !stopped, since);
        if (stopped) return;
        asOfRef.current = asOf;
        // Each question covers some seconds of the last one too.
        const fresh = new Set(newScores(screenRef.current.apps, jobs));
        const scored = overlay(reads.withChanges(jobs.filter((app) => fresh.has(app.num))));
        forgetDetails([...fresh]);
        holdRows([...fresh]);
        if (fresh.size > 0) {
          land([...fresh]);
          glide();
        }
        setApps((prev) => mergeScored(prev, scored));
      },
      numbers: refreshMetrics,
      wait: waitWhileSeen,
      stopped: () => stopped,
    });
    return () => {
      stopped = true;
    };
  }, [running, reads, overlay, forgetDetails, holdRows, land, refreshMetrics, glide]);

  const {
    rows: sorted,
    hiddenStale,
    hiddenBlocked,
  } = React.useMemo(() => {
    const matchesSearch = searchFilter(search);
    const list = apps.filter((a) => inTab(a, tab) && matchesSearch(a));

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

  const view = [tab, sort, grouped, hideStale, hideBlocked, search].join("|");
  const inUse =
    inList ||
    openReport !== null ||
    openTailor !== null ||
    addOpen ||
    (expandedNum !== null && sorted.some((a) => a.num === expandedNum));
  // Leaving the list, or looking at it another way, puts its rows in order.
  if (held && (!inUse || held.view !== view)) {
    if (held.view === view) glide();
    setHeld(null);
  }

  const filtered = React.useMemo(() => {
    if (!held) return sorted;
    const rows = holdOrder(sorted, held.order);
    // A job whose status was changed still goes to its group.
    return grouped ? rows.sort((a, b) => statusPriority(a.status) - statusPriority(b.status)) : rows;
  }, [sorted, held, grouped]);
  const outOfOrder = held !== null && filtered.some((app, i) => app !== sorted[i]);

  React.useLayoutEffect(() => {
    screenRef.current = { apps, rows: filtered, view, inUse, expandedNum };
  });

  // Rows that change places must not take the page with them, as the browser would have it.
  React.useLayoutEffect(() => {
    const list = document.getElementById("jobs");
    if (list) holdScroll(list)();
  }, [filtered]);

  const showInOrder = () => {
    glide();
    setHeld(null);
    const list = document.getElementById("jobs");
    // The button goes away: the keyboard's place is the list, and its best jobs are at the top.
    list?.focus({ preventScroll: true });
    if (!list || list.getBoundingClientRect().top >= 0) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollIntoView({ behavior: calm ? "auto" : "smooth" });
  };

  // A new way of looking at the list starts at its top again. Drawing the rows can wait for a click.
  React.useEffect(() => {
    React.startTransition(() => setRowsShown(ROWS_AT_ONCE));
  }, [tab, sort, grouped, search, hideStale, hideBlocked]);

  // A job that moves below the rows that are drawn is drawn after them till it is out of sight. Its
  // details fold on the way: open, they would have all the rows above them drawn.
  if (moved !== null) {
    settleMoved();
    if (filtered.findIndex((a) => a.num === moved) >= rowsShown) {
      setLeavingNum(moved);
      if (moved === expandedNum) {
        setExpandedNum(null);
        setFoldingNum(moved);
      }
    }
  }
  React.useEffect(() => {
    if (leavingNum === null) return;
    const timer = window.setTimeout(() => setLeavingNum(null), GLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [leavingNum]);

  // The opened row is always drawn, however far down "Next up" found it.
  const drawn = Math.max(
    rowsShown,
    expandedNum === null ? 0 : filtered.findIndex((a) => a.num === expandedNum) + 1,
  );

  // Closing that row leaves it, and what is above it, where it is.
  React.useEffect(() => {
    setRowsShown((shown) => Math.max(shown, drawn));
  }, [drawn]);

  // An opened job shows its details: read them, and again once the list was refreshed.
  const expandedApp = expandedNum === null ? undefined : apps.find((a) => a.num === expandedNum);
  React.useEffect(() => {
    if (expandedApp && isEvaluated(expandedApp)) void readDetails(expandedApp.num);
  }, [expandedApp, readDetails]);

  // Resting on a row reads its details early, so they are usually there when it opens.
  const peekTimerRef = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(peekTimerRef.current), []);
  const peek = React.useCallback(
    (app: Application | null) => {
      window.clearTimeout(peekTimerRef.current);
      if (!app || !isEvaluated(app)) return;
      peekTimerRef.current = window.setTimeout(() => void readDetails(app.num), PEEK_MS);
    },
    [readDetails],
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
        changeRow(app.num, { lastFollowUpAt });
        if (action === "done") void refreshProgress();
      } catch (err) {
        toast.error("Couldn't save that", (err as Error).message);
      }
    },
    [changeRow, toast, refreshProgress],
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
      void refreshProgress();
    } catch (err) {
      console.error("Couldn't record the referral request", err);
    }
  }, [refreshProgress]);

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
        changeRow(num, { notes });
      } catch (err) {
        toast.error("Couldn't save notes", (err as Error).message);
        throw err;
      }
    },
    [changeRow, toast],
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
      run("evaluate:all");
    }
  }, [running, toast, load, run]);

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
        changeRow(num, { jdError: null });
        if (running) {
          toast.success("Description saved", "It'll be scored on your next fit check.");
        } else {
          toast.success("Description saved", "Scoring this job now.");
          run("evaluate:all");
        }
      } catch (err) {
        toast.error("Couldn't save the description", (err as Error).message);
        throw err;
      }
    },
    [changeRow, running, toast, run],
  );

  // While a report is being written, its window shows what the score rests on.
  const openReportFor = React.useCallback(
    (app: Application) => {
      setOpenReport(app);
      void readDetails(app.num);
    },
    [readDetails],
  );
  const closeReport = React.useCallback(() => setOpenReport(null), []);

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
          changeRow(app.num, { tailorStatus });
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
    [changeRow, toast, load],
  );

  const closeTailor = React.useCallback(
    (changed: boolean) => {
      setOpenTailor(null);
      // The row's download icon follows the review; a résumé made into a PDF earns points.
      if (changed) {
        void load({ background: true });
        void refreshProgress();
      }
    },
    [load, refreshProgress],
  );

  const keepPlaceRef = React.useRef<(() => void) | null>(null);
  const toggleExpanded = React.useCallback((num: string) => {
    const open = screenRef.current.expandedNum;
    const row = document.getElementById(`app-${num}`);
    const openRow = open === null ? null : document.getElementById(`app-${open}`);
    const follows = Node.DOCUMENT_POSITION_FOLLOWING;
    if (row && openRow && openRow.compareDocumentPosition(row) & follows) {
      // Details that fold above the row would take it from under the pointer.
      keepPlaceRef.current = keepPlace(row);
    } else if (open !== null) {
      setFoldingNum(open);
    }
    setExpandedNum(open === num ? null : num);
  }, []);
  React.useLayoutEffect(() => {
    keepPlaceRef.current?.();
    keepPlaceRef.current = null;
  }, [expandedNum]);
  React.useEffect(() => {
    if (foldingNum === null) return;
    const timer = window.setTimeout(() => setFoldingNum(null), FOLD_MS);
    return () => window.clearTimeout(timer);
  }, [foldingNum]);

  const cycleSort = () => {
    const order: SortMode[] = ["score", "date", "company", "status"];
    setSort((s) => order[(order.indexOf(s) + 1) % order.length]);
  };

  // "Next up" and the line under the greeting, from all the jobs.
  const { steps, followUpsDue } = React.useMemo(() => {
    const now = new Date();
    return {
      steps: nextSteps(apps, now),
      followUpsDue: apps.filter((a) => followUpState(a, now).due).length,
    };
  }, [apps]);

  // A step names one job: clear whatever could hide its row, open it, and bring it into view.
  const openStep = React.useCallback((step: NextStep) => {
    setTab("all");
    setSearch("");
    setHideStale(false);
    setHideBlocked(false);
    setExpandedNum(step.app);
    setFocusNum(step.app);
  }, []);

  React.useEffect(() => {
    if (!focusNum) return;
    const row = document.getElementById(`app-${focusNum}`);
    setFocusNum(null);
    if (!row) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
    row.querySelector<HTMLElement>("button[aria-expanded]")?.focus({ preventScroll: true });
    setFlashNum(focusNum);
    const timer = window.setTimeout(() => setFlashNum(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [focusNum]);

  const hasApps = apps.length > 0;
  const staleNote = hiddenStaleNote(hiddenStale);
  const setupDone = onboarding !== null && isSetUp(onboarding);

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 pb-20 pt-8 sm:px-6 sm:pt-10">
      {/* Page heading */}
      <div className="enter flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="h-page">
            Welcome back{firstName ? <>, <span dir="auto">{firstName}</span></> : null}
          </h1>
          <p className="mt-1.5 text-[0.9375rem] text-muted-foreground">
            {summaryLine(loading && !tabCounts ? null : (tabCounts?.apply ?? null), followUpsDue)}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Button variant="ghost" size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" /> Add a job
          </Button>
          {setupDone && (
            <PipelineActions
              pending={onboarding.evaluate.pending}
              running={running ?? settling}
              percent={percent}
              progressLabel={progressLabel}
              onRun={run}
            />
          )}
        </div>
      </div>

      <div className="enter" style={{ "--i": 1 } as React.CSSProperties}>
        <Momentum steps={steps} stepsLoading={loading && !hasApps} onOpenStep={openStep} />
      </div>

      <NewForYou />

      <AddJobDialog open={addOpen} onClose={() => setAddOpen(false)} onAdded={onJobAdded} />

      {/* Guided activation: shown until setup is done, and for a first result worth marking. */}
      <LaunchPad
        onboarding={onboarding}
        loading={loading && onboarding === null}
        seenScore={seenScore}
        running={running ?? settling}
        percent={percent}
        progressLabel={progressLabel}
        onRun={run}
      />

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {hasApps ? (
        <section
          aria-labelledby="pipeline-heading"
          className="enter space-y-5"
          style={{ "--i": 2 } as React.CSSProperties}
        >
          <div className="flex items-center justify-between gap-3">
            <h2 id="pipeline-heading" className="h-title">
              Your pipeline
            </h2>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => void load()}
              disabled={loading}
              aria-label="Refresh"
              title="Refresh"
            >
              {loading ? (
                <Spinner className="h-4 w-4" decorative />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
            </Button>
          </div>

          {/* Their place is kept, so the table below doesn't move when the figures arrive. */}
          {metrics ? (
            <PipelineFunnel metrics={metrics} />
          ) : (
            loading && <Skeleton className="h-[6.5rem] sm:h-11" />
          )}

          {/* Controls */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Segmented
                label="Filter applications"
                value={tab}
                onChange={setTab}
                items={TABS.map((t) => ({ ...t, count: tabCounts ? tabCounts[t.key] : null }))}
              />
              <div className="relative w-full sm:w-80">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  id="app-search"
                  type="search"
                  dir="auto"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search company, role, place, notes"
                  aria-label="Search applications"
                  className="field h-10 pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* How the list is ordered and what it leaves out */}
            <div className="-mx-1 flex flex-wrap items-center gap-x-1 gap-y-1">
              <ViewToggle onClick={cycleSort} label={`Sort: ${SORT_LABELS[sort]}`}>
                <ArrowUpDown className="h-3.5 w-3.5" />
              </ViewToggle>
              <ViewToggle
                pressed={grouped}
                onClick={() => {
                  glide();
                  setGrouped((g) => !g);
                }}
                label="Group by status"
              />
              <ViewToggle
                pressed={hideStale}
                onClick={() => setHideStale((h) => !h)}
                label="Hide likely-stale listings"
              />
              <ViewToggle
                pressed={hideBlocked}
                onClick={() => setHideBlocked((h) => !h)}
                label="Hide jobs I can't get"
              />
            </div>
          </div>

          {/* Table */}
          <div id="jobs" ref={listRef} tabIndex={-1} className="outline-none">
            {/* Takes no room, so the rows don't move when it comes and goes. */}
            <div
              aria-live="polite"
              className="pointer-events-none sticky top-[5.5rem] z-20 flex h-0 justify-center"
            >
              {held && outOfOrder && (
                <Button
                  size="sm"
                  className="pointer-events-auto -mt-5 animate-scale-in shadow-pop"
                  onClick={showInOrder}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                  Show {held.scored.size} new score{held.scored.size === 1 ? "" : "s"} in order
                </Button>
              )}
            </div>
            <div className="surface overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="w-10 py-2.5 pl-3 sm:pl-4">
                      <span className="sr-only">Details</span>
                    </th>
                    <th scope="col" className="px-2 py-2.5 font-medium">
                      Score
                    </th>
                    <th scope="col" className="w-full px-2 py-2.5 font-medium">
                      Role
                    </th>
                    <th scope="col" className="hidden px-3 py-2.5 font-medium md:table-cell">
                      Verdict
                    </th>
                    <th scope="col" className="hidden px-3 py-2.5 font-medium sm:table-cell">
                      Status
                    </th>
                    <th scope="col" className="hidden py-2.5 pl-2 pr-4 text-right font-medium lg:table-cell">
                      <span className="sr-only">Links</span>
                    </th>
                  </tr>
                </thead>
                <tbody ref={rowsRef}>
                  <Rows
                    apps={filtered.filter((app, i) => i < drawn || app.num === leavingNum)}
                    details={details}
                    onRetryDetails={readDetails}
                    onPeek={peek}
                    grouped={grouped}
                    scoring={running === "evaluate:all"}
                    landing={landing}
                    expandedNum={expandedNum}
                    foldingNum={foldingNum}
                    flashNum={flashNum}
                    onToggleExpanded={toggleExpanded}
                    senderName={name}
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
                    <tr className="border-t border-border/60">
                      <td colSpan={COLUMNS} className="px-4 py-14 text-center text-muted-foreground">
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

          {/* Every job is here; only the drawing of a long list is split up. */}
          {filtered.length > drawn && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setRowsShown(drawn + ROWS_AT_ONCE)}>
                Show more ({filtered.length - drawn} left)
              </Button>
            </div>
          )}
        </section>
      ) : loading ? (
        <div className="surface divide-y divide-border/60">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-4">
              <Skeleton className="h-7 w-10 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-3 w-1/4" />
              </div>
              <Skeleton className="hidden h-4 w-20 sm:block" />
              <Skeleton className="h-4 w-16" />
            </div>
          ))}
        </div>
      ) : (
        <EmptyRoles onboarding={onboarding} onRun={run} running={running} />
      )}

      <ReportModal
        application={openReport}
        details={openReport ? details.get(openReport.num) : undefined}
        onClose={closeReport}
      />
      <TailoredResumeModal
        applicationId={openTailor?.num ?? null}
        title={openTailor?.title}
        onClose={closeTailor}
      />
    </div>
  );
}

/** The table's columns: details, score, role, verdict, status, links. */
const COLUMNS = 6;

/**
 * One quiet control above the table. With `pressed` it is an on/off switch that shows a
 * tick while on; without, a plain action (the sort order, which steps through its options).
 */
function ViewToggle({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem] transition-[background-color,color,transform] duration-150 ease-out hover:bg-foreground/[0.06] active:scale-[0.97]",
        pressed ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
      {pressed !== undefined && (
        <span
          aria-hidden="true"
          className={cn(
            "flex h-3.5 w-3.5 items-center justify-center rounded border transition-colors duration-150",
            pressed ? "border-primary bg-primary text-primary-foreground" : "border-input",
          )}
        >
          {pressed && <Check className="h-2.5 w-2.5" strokeWidth={3.5} />}
        </span>
      )}
      {label}
    </button>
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
    ? "You're ready. Run a scan to find roles that match your keywords."
    : "Finish the steps above, then run a scan to find matching roles.";

  return (
    <div className="surface relative overflow-hidden px-6 py-20 text-center">
      <div
        aria-hidden="true"
        className="bg-rings pointer-events-none absolute inset-0"
        style={{ "--rings-y": "38%" } as React.CSSProperties}
      />
      <div className="relative flex flex-col items-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-foreground text-background">
          <Radar className="h-5 w-5" />
        </span>
        <h2 className="h-title mt-5">No roles yet</h2>
        <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">{message}</p>
        {ready && (
          <Button className="mt-5" onClick={() => onRun("scan:fallback")} disabled={running !== null}>
            {running === "scan:fallback" ? (
              <Spinner className="h-4 w-4" decorative />
            ) : (
              <Radar className="h-4 w-4" />
            )}
            Run scan
          </Button>
        )}
      </div>
    </div>
  );
}

interface RowHandlers {
  /** What was found out about the jobs looked at so far. */
  details: ReadonlyMap<string, DetailsState>;
  onRetryDetails: (num: string) => void;
  /** The pointer or the keyboard is on this job's row, or on none any more. */
  onPeek: (app: Application | null) => void;
  expandedNum: string | null;
  foldingNum: string | null;
  onToggleExpanded: (num: string) => void;
  onChangeStatus: (app: Application, status: string) => void;
  onFollowUp: (app: Application, action: "done" | "dismiss") => Promise<void>;
  onOpenReport: (app: Application) => void;
  onReferralCopied: (num: string) => void;
  onSaveNotes: (num: string, notes: string) => Promise<void>;
  onSaveJd: (num: string, jdText: string) => Promise<void>;
  tailoringNum: string | null;
  tailorWaitNum: string | null;
  onTailor: (app: Application) => void;
}

/** The report, the tailored PDF and the posting: icons in the table, named links in the panel. */
function RowLinks({
  app,
  onOpenReport,
  named = false,
}: {
  app: Application;
  onOpenReport: RowHandlers["onOpenReport"];
  named?: boolean;
}) {
  const link = named
    ? "inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[0.8125rem] font-medium shadow-soft transition-[background-color,transform] duration-150 ease-out hover:bg-accent/60 active:scale-[0.97]"
    : "inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out hover:bg-foreground/[0.06] hover:text-foreground active:scale-[0.94]";
  return (
    <>
      {(app.score !== null || app.reportNumber !== null) && (
        <button
          type="button"
          className={link}
          onClick={() => onOpenReport(app)}
          title={named ? undefined : "Open report"}
          aria-label={named ? undefined : "Open report"}
        >
          <FileText className="h-4 w-4" />
          {named && "Report"}
        </button>
      )}
      {app.tailoredPdf && (
        <a
          href={`/api/applications/${app.num}/tailored-resume/pdf`}
          download
          className={link}
          title={named ? undefined : rowPdfLabel(app.tailorStatus)}
          aria-label={rowPdfLabel(app.tailorStatus)}
        >
          <Download className="h-4 w-4" />
          {named && "Résumé PDF"}
        </a>
      )}
      {app.jobUrl && (
        <a
          href={app.jobUrl}
          target="_blank"
          rel="noreferrer"
          className={link}
          title={named ? undefined : "Open job posting"}
          aria-label="Open job posting (opens in a new tab)"
        >
          <ExternalLink className="h-4 w-4" />
          {named && "Posting"}
        </a>
      )}
    </>
  );
}

/**
 * One application row. Memoized so status updates / row expansion / console
 * streams only re-render the rows whose props actually changed. Clicking the
 * row toggles the insights drawer; its first cell holds a real button that does
 * the same for the keyboard. Interactive children stop propagation.
 */
const AppRow = React.memo(function AppRow({
  app,
  waiting,
  landing,
  expanded,
  flash,
  onPeek,
  onToggleExpanded,
  onChangeStatus,
  onOpenReport,
}: {
  app: Application;
  /** A run is going that will score this job. */
  waiting: boolean;
  /** Its score has just come in, and counts up this many ms from now. */
  landing: number | undefined;
  expanded: boolean;
  flash: boolean;
  onPeek: RowHandlers["onPeek"];
  onToggleExpanded: RowHandlers["onToggleExpanded"];
  onChangeStatus: RowHandlers["onChangeStatus"];
  onOpenReport: RowHandlers["onOpenReport"];
}) {
  const blockedReason = isBlocked(app)
    ? app.eligibility?.reasons.find((r) => r.level === "blocked")
    : undefined;
  return (
    <tr
      id={`app-${app.num}`}
      data-glide={app.num}
      className={cn(
        "cursor-pointer border-t border-border/60 align-top transition-colors duration-150 hover:bg-accent/40",
        expanded && "bg-accent/30",
        flash && "bg-primary/10 duration-700",
      )}
      onClick={() => onToggleExpanded(app.num)}
      onPointerEnter={() => onPeek(app)}
      onPointerLeave={() => onPeek(null)}
    >
      <td className="py-2.5 pl-3 sm:pl-4">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={`Details for ${app.role} at ${app.company}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpanded(app.num);
          }}
          onFocus={() => onPeek(app)}
          onBlur={() => onPeek(null)}
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
        >
          <ChevronRight
            className={cn("h-4 w-4 transition-transform duration-200 ease-out", expanded && "rotate-90")}
          />
        </button>
      </td>
      <td className="whitespace-nowrap px-2 py-2.5">
        <ScoreBadge score={app.score} landing={landing} />
      </td>
      <td className="max-w-0 py-3 pl-2 pr-4 sm:pr-2">
        <p className="flex flex-col gap-x-2 sm:flex-row sm:items-baseline">
          <span dir="auto" className="shrink-0 font-medium">
            {app.company}
          </span>
          {/* dir on the clipped element itself, so a right-to-left title loses its end, not its start. */}
          <span dir="auto" className="line-clamp-1 min-w-0 text-left text-muted-foreground" title={app.role}>
            {app.role}
          </span>
        </p>
        {(app.location || app.otherPlaces.length > 0 || app.trustLevel != null) && (
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            {app.location && (
              <span
                className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
                title={app.location}
              >
                <MapPin className="h-3 w-3 shrink-0" />
                <span dir="auto" className="line-clamp-1">{app.location}</span>
              </span>
            )}
            {app.setupUnstated && (
              <span className="-ml-1.5 shrink-0 text-xs text-muted-foreground">· Setup not stated</span>
            )}
            {app.otherPlaces.length > 0 && (
              <span className="num -ml-1.5 shrink-0 text-xs text-muted-foreground">
                {morePlacesLabel(app.otherPlaces.length)}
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
        {/* Below md the verdict has no column of its own; on a phone the status has none either. */}
        <span className="mt-1 flex items-center justify-between gap-3 md:hidden">
          <span className="min-w-0">
            {waiting && <WaitingForScore />}
            {app.recommendation && (
              <RecommendationBadge recommendation={app.recommendation} landing={landing} />
            )}
            {blockedReason && (
              <span className="mt-0.5 block text-xs text-ctp-red">{blockedReason.text}</span>
            )}
          </span>
          <span className="-mr-2 shrink-0 sm:hidden" onClick={(e) => e.stopPropagation()}>
            <StatusSelect
              status={app.status}
              onChange={(s) => onChangeStatus(app, s)}
              align="end"
            />
          </span>
        </span>
      </td>
      <td className="hidden max-w-[14rem] px-3 py-3 md:table-cell">
        {waiting ? (
          <WaitingForScore />
        ) : (
          <RecommendationBadge recommendation={app.recommendation} landing={landing} />
        )}
        {blockedReason && (
          <span className="mt-0.5 block text-xs text-ctp-red">{blockedReason.text}</span>
        )}
      </td>
      <td className="hidden px-3 py-2 sm:table-cell" onClick={(e) => e.stopPropagation()}>
        <StatusSelect
          status={app.status}
          onChange={(s) => onChangeStatus(app, s)}
        />
      </td>
      <td className="hidden py-2 pl-2 pr-3 lg:table-cell" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-end gap-0.5">
          <RowLinks app={app} onOpenReport={onOpenReport} />
        </div>
      </td>
    </tr>
  );
});

const WaitingForScore = () => (
  <span className="whitespace-nowrap text-xs text-muted-foreground">Waiting for its score</span>
);

function Rows({
  apps,
  details,
  onRetryDetails,
  onPeek,
  grouped,
  scoring,
  landing,
  expandedNum,
  foldingNum,
  flashNum,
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
}: RowHandlers & {
  apps: Application[];
  grouped: boolean;
  /** Whether jobs are being scored now. */
  scoring: boolean;
  landing: ReadonlyMap<string, number>;
  senderName: string | null;
  flashNum: string | null;
}) {
  const rows: React.ReactNode[] = [];
  let prevStatus = "";

  for (const app of apps) {
    const norm = normalizeStatus(app.status);
    if (grouped && norm !== prevStatus) {
      prevStatus = norm;
      rows.push(
        <tr key={`group-${norm}`} data-glide={`group-${norm}`} className="border-t border-border/60 bg-muted/50">
          <th
            scope="colgroup"
            colSpan={COLUMNS}
            className="px-4 py-1.5 text-left text-xs font-medium text-muted-foreground"
          >
            {statusLabel(norm)}
          </th>
        </tr>,
      );
    }

    const expanded = expandedNum === app.num;
    const tailorHeld = tailoringNum === app.num || tailorWaitNum === app.num;
    rows.push(
      <AppRow
        key={app.num}
        app={app}
        waiting={scoring && app.score === null && !app.jdError}
        landing={landing.get(app.num)}
        expanded={expanded}
        flash={flashNum === app.num}
        onPeek={onPeek}
        onToggleExpanded={onToggleExpanded}
        onChangeStatus={onChangeStatus}
        onOpenReport={onOpenReport}
      />,
    );

    if (expanded || foldingNum === app.num) {
      const found = isEvaluated(app) ? (details.get(app.num) ?? "loading") : NO_DETAILS;
      rows.push(
        <tr key={`${app.num}-detail`} data-glide={`${app.num}-detail`} className="bg-accent/20">
          <td colSpan={COLUMNS} className="p-0">
            <div className="expand" data-leaving={expanded ? undefined : ""} inert={!expanded}>
              <div>
                <div className="px-4 pb-6 pt-2 sm:pl-[3.75rem] sm:pr-6">
                  {/* What needs an answer comes first: a follow-up due, a posting taken down. */}
                  <TrackerActions app={app} onChangeStatus={onChangeStatus} onFollowUp={onFollowUp} />
                  <ApplicationInsights
                    app={app}
                    details={found}
                    onRetry={() => onRetryDetails(app.num)}
                  />
                  <OtherPlaces places={app.otherPlaces} />
                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    {app.score !== null && (
                      // aria-disabled, not disabled: the button keeps keyboard focus while its
                      // request runs, and the review hands focus back to it when it closes.
                      <Button
                        type="button"
                        size="sm"
                        aria-disabled={tailorHeld}
                        onClick={() => {
                          if (!tailorHeld) onTailor(app);
                        }}
                        className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                      >
                        {tailoringNum === app.num ? (
                          <Spinner className="h-3.5 w-3.5" decorative />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {tailorButtonLabel(app.tailorStatus)}
                      </Button>
                    )}
                    <ReferralDraft
                      key={`referral-${app.num}`}
                      app={app}
                      dimensions={typeof found === "object" ? found.dimensions : undefined}
                      senderName={senderName}
                      onCopied={onReferralCopied}
                    />
                    {/* Below lg the table has no links column, so the panel carries them. */}
                    <span className="contents lg:hidden">
                      <RowLinks app={app} onOpenReport={onOpenReport} named />
                    </span>
                    {tailorWaitNum === app.num && (
                      <span className="text-xs text-muted-foreground">
                        Wait a few seconds, then try again.
                      </span>
                    )}
                  </div>
                  {app.score === null && app.jdError && (
                    <PasteJobDescription
                      key={`jd-${app.num}`}
                      reason={app.jdError}
                      onSave={(jdText) => onSaveJd(app.num, jdText)}
                    />
                  )}
                  <ApplicationNotes
                    key={app.num}
                    initial={app.notes}
                    onSave={(notes) => onSaveNotes(app.num, notes)}
                  />
                </div>
              </div>
            </div>
          </td>
        </tr>,
      );
    }
  }

  return <>{rows}</>;
}
