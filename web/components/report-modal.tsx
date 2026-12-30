"use client";

import * as React from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ExternalLink, FileText } from "lucide-react";

import { LinesOnTheirWay, ScoreBreakdown } from "@/components/application-detail";
import { RecommendationBadge, ScoreBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { followReport } from "@/lib/follow-report";
import type { ReportView } from "@/lib/report-view";
import type { Application, ReportPayload } from "@/lib/types";
import type { DetailsState } from "@/lib/use-application-details";
import { cn } from "@/lib/utils";

/** How often the window asks whether the report is there. */
const REPORT_POLL_MS = 2_000;

/** Shown when an answer says nothing about what went wrong. */
const UNKNOWN_ERROR = "We couldn't open this report. Check your connection and try again.";

/** Ends after `ms`, or once the tab is seen again if it is hidden by then. */
const waitWhileSeen = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(() => {
      if (!document.hidden) resolve();
      else document.addEventListener("visibilitychange", () => resolve(), { once: true });
    }, ms);
  });

/** The report of one job. When it isn't written yet, opening it has it written. */
export function ReportModal({
  application,
  details,
  onClose,
}: {
  /** The job whose report is open, or null when none is. */
  application: Application | null;
  details: DetailsState | undefined;
  onClose: () => void;
}) {
  const [report, setReport] = React.useState<ReportPayload | null>(null);
  return (
    <Modal
      open={application !== null}
      onClose={onClose}
      title={application ? `${application.company} — ${application.role}` : "Report"}
      subtitle={report && <ReportLinks report={report} />}
      className="max-w-4xl"
    >
      {application && (
        // Keyed, so each job's report starts fresh and stops asking when the window closes.
        <ReportBody
          key={application.num}
          application={application}
          details={details}
          report={report}
          onReport={setReport}
        />
      )}
    </Modal>
  );
}

function ReportLinks({ report }: { report: ReportPayload }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {report.url && (
        <a
          href={report.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
        >
          View job posting <ExternalLink className="h-3 w-3" />
        </a>
      )}
      <a
        href={`file://${report.absolutePath}`}
        className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
        title={report.absolutePath}
      >
        <FileText className="h-3 w-3" /> Open report file
      </a>
    </div>
  );
}

function ReportBody({
  application: app,
  details,
  report,
  onReport,
}: {
  application: Application;
  details: DetailsState | undefined;
  report: ReportPayload | null;
  onReport: (report: ReportPayload | null) => void;
}) {
  const [state, setState] = React.useState<ReportView["state"] | "asking">("asking");
  const [error, setError] = React.useState<string | null>(null);
  const [retries, setRetries] = React.useState(0);
  const bodyRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    let closed = false;
    const ask = async (method: "GET" | "POST"): Promise<ReportView> => {
      const url = `/api/applications/${app.num}/report`;
      const res = await fetch(url, { method, cache: "no-store" }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!res?.ok || !data) throw new Error(data?.error ?? UNKNOWN_ERROR);
      return data as ReportView;
    };
    const follow = async () => {
      if (retries > 0) await ask("POST");
      if (closed) return;
      await followReport({
        ask,
        show: (view) => {
          setState(view.state);
          if (view.state === "ready") onReport(view.report);
        },
        wait: () => waitWhileSeen(REPORT_POLL_MS),
        closed: () => closed,
      });
    };
    follow().catch((err: Error) => {
      if (!closed) setError(err.message);
    });
    return () => {
      closed = true;
      onReport(null);
    };
  }, [app.num, retries, onReport]);

  const tryAgain = () => {
    // The button goes away: keep the keyboard's place.
    bodyRef.current?.focus();
    setError(null);
    setState("asking");
    setRetries((n) => n + 1);
  };

  const failure = error ?? (state === "failed" ? "We couldn't write this report." : null);
  const opening = state === "asking" && failure === null && app.reportNumber !== null;
  // Keeps the room of the two lines, so that nothing below them moves when they appear.
  const awaited = !failure && !opening && (state === "asking" || state === "writing");
  return (
    <div ref={bodyRef} tabIndex={-1} className="outline-none">
      <div role="status" className={cn("text-sm", awaited && "min-h-11")}>
        {report && <span className="sr-only">Your report is ready.</span>}
        {state === "writing" && (
          <div className="flex animate-fade-in gap-2.5">
            <Spinner decorative className="mt-0.5 h-4 w-4" />
            <div>
              <p className="font-medium">
                Writing your full report. This usually takes under a minute.
              </p>
              <p className="mt-0.5 text-muted-foreground">
                You can close this window: it will be here when you come back.
              </p>
            </div>
          </div>
        )}
        {state === "no_text" && (
          <p>This job&apos;s description is gone, so its report can&apos;t be written.</p>
        )}
        {failure && <p>{failure}</p>}
      </div>

      {failure && (
        <Button size="sm" variant="outline" className="mt-3" onClick={tryAgain}>
          Try again
        </Button>
      )}

      {opening && <ReportOnItsWay />}
      {!opening && !report && app.score !== null && <ScoreSoFar app={app} details={details} />}
      {report && (
        <article className="markdown-body animate-fade-in">
          <Markdown remarkPlugins={[remarkGfm]}>{report.markdown}</Markdown>
        </article>
      )}
    </div>
  );
}

/** Holds the place of a report that is written and being fetched. */
function ReportOnItsWay() {
  return (
    <div aria-hidden="true" className="space-y-3 py-2">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-1/2" />
      <div className="pt-2">
        <Skeleton className="h-4 w-1/3" />
      </div>
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-4/5" />
    </div>
  );
}

/** What is known without the report: the score, the verdict, and what they rest on. */
function ScoreSoFar({ app, details }: { app: Application; details: DetailsState | undefined }) {
  const known = typeof details === "object" ? details : null;
  const waiting = details === undefined || details === "loading";
  return (
    <div className="mt-4 space-y-5 border-t border-border/60 pb-2 pt-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <ScoreBadge score={app.score} />
        <RecommendationBadge recommendation={app.recommendation} />
        {known?.recommendationNote && (
          <span className="text-sm text-muted-foreground">{known.recommendationNote}</span>
        )}
      </div>
      {(waiting || (known && known.dimensions.length > 0)) && (
        <div>
          <p className="label mb-3">Why this score</p>
          {known ? (
            <ScoreBreakdown dimensions={known.dimensions} />
          ) : (
            <LinesOnTheirWay widths={["w-full", "w-10/12", "w-9/12", "w-11/12", "w-2/3"]} />
          )}
        </div>
      )}
    </div>
  );
}
