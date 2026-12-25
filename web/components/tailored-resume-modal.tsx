"use client";

import * as React from "react";
import { CircleCheck, Download, FileCheck, RotateCcw, Sparkles, TriangleAlert } from "lucide-react";

import { TailoredLine, type OpenEdit } from "@/components/tailored-line";
import { Button, buttonVariants } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import {
  isUnchangedText,
  pdfDownloadLabel,
  retryAfterMs,
  reviewActions,
  setLineText,
  shouldConfirmClose,
  shouldPoll,
  TAILOR_POLL_MS,
  type LineAt,
  type TailoredResumeView,
  type TailorViewStatus,
} from "@/lib/tailored-resume";
import { TAILOR_ERRORS, type Line, type TailoredCv } from "../../src/lib/tailor";

/** What the dashboard is told when the review closes. */
interface Session {
  /** A POST or PUT succeeded, the résumé was seen ready, or it moved on while open. */
  changed: boolean;
  /** Requests still running when the review closes may yet change the résumé. */
  pending: number;
}

// Busy buttons are aria-disabled with a click guard, never `disabled`: a focused button that
// becomes disabled loses keyboard focus. Button's own disabled styles don't apply, so these do.
const BUSY = "aria-disabled:pointer-events-none aria-disabled:opacity-50";

const errorName = (err: unknown) => (err instanceof Error ? err.name : "unknown error");

/** The plain-words `error` of an API response, if it has one. */
function errorOf(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  const error = (data as { error?: unknown }).error;
  return typeof error === "string" && error !== "" ? error : null;
}

/** What the status region reads out when the résumé moves from `prev` to `view.status`. */
function announcementFor(prev: TailorViewStatus, view: TailoredResumeView): string {
  switch (view.status) {
    case "drafting":
      return "Tailoring your résumé…";
    case "draft":
      return prev === "drafting" ? "Your tailored résumé is ready to check." : "";
    case "rendering":
      return "Making your PDF…";
    case "ready":
      return "Your PDF is ready.";
    case "failed":
      return view.error ?? TAILOR_ERRORS.unknown;
    default:
      return "";
  }
}

/**
 * The tailored-résumé review for one job: each tailored line beside the CV line it came from,
 * with revert, edit, and "Approve and make PDF". It asks for news every `TAILOR_POLL_MS` while
 * a draft or a PDF is being made, and stops when that settles or the review closes.
 *
 * `onClose(changed)`: `changed` is true when the job's row may now look different (its Tailor
 * button label, its download icon, the "With PDF" count), so the dashboard reloads it.
 */
export function TailoredResumeModal({
  applicationId,
  title,
  onClose,
}: {
  applicationId: string | null;
  title?: string;
  onClose: (changed: boolean) => void;
}) {
  const session = React.useRef<Session>({ changed: false, pending: 0 });
  const bodyRef = React.useRef<HTMLDivElement>(null);
  /** The open review's say on closing: false keeps it open. Null while none is open. */
  const closeGuard = React.useRef<(() => boolean) | null>(null);

  // The Close button, Escape and the backdrop all come here.
  const close = React.useCallback(() => {
    if (closeGuard.current && !closeGuard.current()) return;
    const { changed, pending } = session.current;
    onClose(changed || pending > 0);
  }, [onClose]);

  // Modal neither moves focus in nor hands it back. Move it to the review when it opens, and
  // back to the button that opened it (the row's Tailor button) when it closes.
  React.useEffect(() => {
    if (!applicationId) return;
    session.current = { changed: false, pending: 0 };
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    bodyRef.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [applicationId]);

  return (
    <Modal
      open={applicationId !== null}
      onClose={close}
      title={title}
      subtitle="Tailored résumé"
      className="max-w-5xl"
    >
      {applicationId && (
        // Keyed, so each job's review starts fresh and everything it runs stops on close.
        <Review
          key={applicationId}
          applicationId={applicationId}
          session={session}
          bodyRef={bodyRef}
          closeGuard={closeGuard}
        />
      )}
    </Modal>
  );
}

function Review({
  applicationId,
  session,
  bodyRef,
  closeGuard,
}: {
  applicationId: string;
  session: React.RefObject<Session>;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  closeGuard: React.RefObject<(() => boolean) | null>;
}) {
  const toast = useToast();
  const url = `/api/applications/${applicationId}/tailored-resume`;
  const id = React.useId();
  const [view, setView] = React.useState<TailoredResumeView | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"start" | "approve" | "line" | null>(null);
  /** After a 429: starting and approving wait until the server's Retry-After has passed. */
  const [waiting, setWaiting] = React.useState(false);
  /** Lines with an edit box open. "Approve" waits for them, so no typed edit is left out. */
  const editsRef = React.useRef(new Set<OpenEdit>());
  const [openEdits, setOpenEdits] = React.useState(0);
  const [announcement, setAnnouncement] = React.useState("");
  // Bumped by every request and on close. A response is used only if nothing was sent after
  // it, so a slow check can't overwrite a save, and nothing lands after the review closes.
  const generationRef = React.useRef(0);
  const openRef = React.useRef(true);
  const waitTimerRef = React.useRef<number | undefined>(undefined);
  const lastStatusRef = React.useRef<TailorViewStatus | null>(null);

  React.useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
      generationRef.current += 1;
      window.clearTimeout(waitTimerRef.current);
    };
  }, []);

  /** GET the résumé's state. Errors are logged by status or name only, never by content. */
  const refresh = React.useCallback(async (): Promise<"shown" | "stale" | "failed"> => {
    const generation = ++generationRef.current;
    try {
      const res = await fetch(url, { cache: "no-store" });
      const data: unknown = await res.json().catch(() => null);
      if (generation !== generationRef.current) return "stale";
      if (res.ok && data) {
        setLoadError(null);
        setView(data as TailoredResumeView);
        return "shown";
      }
      console.warn(`[tailored-resume] couldn't load the review (HTTP ${res.status})`);
      setLoadError(errorOf(data) ?? TAILOR_ERRORS.unknown);
    } catch (err) {
      if (generation !== generationRef.current) return "stale";
      console.warn(`[tailored-resume] couldn't load the review (${errorName(err)})`);
      setLoadError(TAILOR_ERRORS.unknown);
    }
    return "failed";
  }, [url]);

  const holdStarts = React.useCallback((ms: number) => {
    setWaiting(true);
    window.clearTimeout(waitTimerRef.current);
    waitTimerRef.current = window.setTimeout(() => setWaiting(false), ms);
  }, []);

  /** POST or PUT; true when the server took it. A failure is shown as a toast. */
  const send = React.useCallback(
    async (
      method: "POST" | "PUT",
      body: { draft: TailoredCv; approve: boolean } | null,
      failTitle: string,
    ): Promise<boolean> => {
      const generation = ++generationRef.current; // drops a check still in flight
      const current = session.current;
      current.pending += 1;
      try {
        const res = await fetch(url, {
          method,
          ...(body && {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
        });
        const data: unknown = await res.json().catch(() => null);
        if (res.ok && data) {
          current.changed = true;
          if (generation === generationRef.current) setView(data as TailoredResumeView);
          return true;
        }
        if (!openRef.current) return false;
        console.warn(`[tailored-resume] ${method} failed (HTTP ${res.status})`);
        toast.error(failTitle, errorOf(data) ?? TAILOR_ERRORS.unknown);
        if (res.status === 429) holdStarts(retryAfterMs(res.headers.get("Retry-After")));
        // 409: the résumé moved on (a job finished, or another tab). Show where it is now.
        if (res.status === 409) void refresh();
        return false;
      } catch (err) {
        if (!openRef.current) return false;
        console.warn(`[tailored-resume] ${method} failed (${errorName(err)})`);
        toast.error(failTitle, TAILOR_ERRORS.unknown);
        return false;
      } finally {
        current.pending -= 1;
      }
    },
    [url, session, toast, refresh, holdStarts],
  );

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // While a job is working, check again every TAILOR_POLL_MS, skipping ticks while the tab is
  // hidden. Each new view re-runs this effect, which schedules the next check; a failed check
  // schedules its own retry. Closing the review, or the status settling, stops it.
  React.useEffect(() => {
    if (!view || !shouldPoll(view.status)) return;
    let cancelled = false;
    let timer = 0;
    const tick = () => {
      if (document.visibilityState === "hidden") {
        timer = window.setTimeout(tick, TAILOR_POLL_MS);
        return;
      }
      void refresh().then((result) => {
        if (!cancelled && result === "failed") timer = window.setTimeout(tick, TAILOR_POLL_MS);
      });
    };
    timer = window.setTimeout(tick, TAILOR_POLL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [view, refresh]);

  // Tell screen readers when the résumé moves on, and the dashboard that its row has changed.
  React.useEffect(() => {
    if (!view) return;
    const prev = lastStatusRef.current;
    lastStatusRef.current = view.status;
    const moved = prev !== null && prev !== view.status;
    if (view.status === "ready" || moved) session.current.changed = true;
    // A move with nothing to say (a saved edit turning a ready résumé back into a draft) leaves
    // the last message, such as "Saved.", in place.
    const message = moved ? announcementFor(prev, view) : "";
    if (message) setAnnouncement(message);
  }, [view, session]);

  const registerEdit = React.useCallback((edit: OpenEdit) => {
    editsRef.current.add(edit);
    setOpenEdits(editsRef.current.size);
    return () => {
      editsRef.current.delete(edit);
      setOpenEdits(editsRef.current.size);
    };
  }, []);

  // P5-T10unsaved: closing while an edit box holds a change asks first. Cancel keeps the review
  // and the edit open, with focus back in the box. (Escape inside a box only cancels the edit.)
  React.useEffect(() => {
    closeGuard.current = () => {
      const unsaved = [...editsRef.current].find((edit) => shouldConfirmClose(edit.read()));
      if (!unsaved || window.confirm("Discard the line you're editing?")) return true;
      unsaved.focus();
      return false;
    };
    return () => {
      closeGuard.current = null;
    };
  }, [closeGuard]);

  if (!view) {
    return (
      <div ref={bodyRef} tabIndex={-1} className="outline-none">
        <div role="status" className="sr-only">
          {announcement}
        </div>
        {loadError ? (
          <div className="flex flex-col items-start gap-3 py-6">
            <p className="text-sm text-ctp-red">{loadError}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>
              <RotateCcw className="h-3.5 w-3.5" />
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex justify-center py-12">
            <Spinner className="h-6 w-6 text-muted-foreground" />
          </div>
        )}
      </div>
    );
  }

  const actions = reviewActions(view);
  const locked = busy !== null;
  const startBlocked = locked || waiting;
  const approveBlocked = startBlocked || view.cvChanged || openEdits > 0;
  const showCvChanged = view.cvChanged && view.draft !== null;
  // A PDF that failed because the CV changed would say the same thing twice.
  const showError =
    view.status === "failed" && !(showCvChanged && view.error === TAILOR_ERRORS.cvChanged);
  const hint = waiting
    ? "Wait a few seconds, then try again."
    : actions.approve && openEdits > 0
      ? "Save or cancel the line you're editing first."
      : null;
  const hasFooter =
    actions.approve || actions.tailorAgain || actions.tryAgain || actions.start || actions.download;

  /** Keeps focus in the review when the pressed button goes away with the status. */
  const focusReview = () => bodyRef.current?.focus();

  async function start(replacing: boolean) {
    if (startBlocked) return;
    if (
      replacing &&
      !window.confirm("This replaces the current draft, including your edits. Continue?")
    ) {
      return;
    }
    setAnnouncement("");
    setBusy("start");
    const ok = await send("POST", null, "Couldn't start tailoring");
    setBusy(null);
    if (ok) focusReview();
  }

  async function approve() {
    if (approveBlocked || !view?.draft) return;
    setAnnouncement("");
    setBusy("approve");
    const ok = await send("PUT", { draft: view.draft, approve: true }, "Couldn't save");
    setBusy(null);
    if (ok) focusReview();
  }

  /** True when the line is saved, or there was nothing to save. */
  async function saveLine(at: LineAt, line: Line, text: string): Promise<boolean> {
    const draft = view?.draft;
    // Nothing to send: a save that changes nothing would make a ready résumé a draft again.
    if (!draft || isUnchangedText(line.text, text)) return true;
    setAnnouncement("");
    setBusy("line");
    const ok = await send(
      "PUT",
      { draft: setLineText(draft, at, text), approve: false },
      "Couldn't save",
    );
    setBusy(null);
    // False keeps the line's edit box open, with the user's text, to try again.
    if (ok) setAnnouncement("Saved.");
    return ok;
  }

  const approveDescribedBy =
    [showCvChanged ? `${id}-cv` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") ||
    undefined;

  return (
    <div ref={bodyRef} tabIndex={-1} className="space-y-5 outline-none">
      <div role="status" className="sr-only">
        {announcement}
      </div>

      {showCvChanged && (
        <div
          id={`${id}-cv`}
          className="flex items-start gap-2 rounded-md border border-ctp-yellow/40 bg-ctp-yellow/5 p-3 text-sm text-foreground"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-ctp-yellow" aria-hidden />
          {TAILOR_ERRORS.cvChanged}
        </div>
      )}

      {view.status === "none" && (
        <p className="text-sm text-foreground">
          We&apos;ll pick and reword lines from your CV to fit this job. Nothing new gets added.
        </p>
      )}
      {view.status === "drafting" && (
        <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
          <Spinner decorative className="h-6 w-6 text-primary" />
          <p className="font-medium text-foreground">Tailoring your résumé…</p>
          <p className="max-w-md text-sm text-muted-foreground">
            We&apos;re picking and rewording lines from your CV to fit this job. It usually takes
            about a minute. You can close this window; it keeps going.
          </p>
        </div>
      )}
      {view.status === "draft" && (
        <p className="text-sm text-foreground">
          Check each line. The right side goes in your PDF; the left side is the line from your CV
          it came from.
        </p>
      )}
      {view.status === "rendering" && (
        <p className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Spinner decorative className="h-4 w-4" />
          Making your PDF…
        </p>
      )}
      {view.status === "ready" && (
        <p className="flex items-center gap-2 text-sm font-medium text-ctp-green">
          <CircleCheck className="h-4 w-4" aria-hidden />
          Your PDF is ready.
        </p>
      )}
      {showError && (
        <p className="flex items-start gap-2 text-sm text-ctp-red">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {view.error ?? TAILOR_ERRORS.unknown}
        </p>
      )}

      {view.draft && (
        <DraftLines
          view={view}
          draft={view.draft}
          disabled={!actions.canEdit || locked}
          onSave={saveLine}
          registerEdit={registerEdit}
        />
      )}

      {hasFooter && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          {hint && (
            <p id={`${id}-hint`} className="mr-auto text-xs text-muted-foreground">
              {hint}
            </p>
          )}
          {actions.tailorAgain && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={startBlocked}
              onClick={() => void start(true)}
              className={BUSY}
            >
              {busy === "start" ? (
                <Spinner decorative className="h-3.5 w-3.5" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Tailor again
            </Button>
          )}
          {actions.tryAgain && (
            <Button
              type="button"
              size="sm"
              aria-disabled={startBlocked}
              onClick={() => void start(false)}
              className={BUSY}
            >
              {busy === "start" ? (
                <Spinner decorative className="h-3.5 w-3.5" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Try again
            </Button>
          )}
          {actions.start && (
            <Button
              type="button"
              size="sm"
              aria-disabled={startBlocked}
              onClick={() => void start(false)}
              className={BUSY}
            >
              {busy === "start" ? (
                <Spinner decorative className="h-3.5 w-3.5" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Tailor my résumé
            </Button>
          )}
          {actions.download && (
            // `download`: a failed download stays a failed download, not a page of JSON.
            <a
              href={`${url}/pdf`}
              download
              className={buttonVariants({
                size: "sm",
                // The last PDF of a changed draft sits beside "Approve", the main action.
                variant: view.status === "ready" ? "default" : "outline",
              })}
            >
              <Download className="h-3.5 w-3.5" />
              {pdfDownloadLabel(view.status)}
            </a>
          )}
          {actions.approve && (
            <Button
              type="button"
              size="sm"
              aria-disabled={approveBlocked}
              aria-describedby={approveDescribedBy}
              onClick={() => void approve()}
              className={BUSY}
            >
              {busy === "approve" ? (
                <Spinner decorative className="h-3.5 w-3.5" />
              ) : (
                <FileCheck className="h-3.5 w-3.5" />
              )}
              Approve and make PDF
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** The draft as the PDF will have it: the summary, each job's lines, then the skills. */
function DraftLines({
  view,
  draft,
  disabled,
  onSave,
  registerEdit,
}: {
  view: TailoredResumeView;
  draft: TailoredCv;
  disabled: boolean;
  onSave: (at: LineAt, line: Line, text: string) => Promise<boolean>;
  registerEdit: (edit: OpenEdit) => () => void;
}) {
  const original = (line: Line) => view.originals[line.source] ?? "";
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-foreground">Summary</h3>
        <TailoredLine
          original={original(draft.summary)}
          line={draft.summary}
          disabled={disabled}
          onSave={(text) => onSave({ kind: "summary" }, draft.summary, text)}
          registerEdit={registerEdit}
        />
      </section>

      {draft.experience.map((entry, e) => {
        const job = view.jobs[e];
        const header = [job?.role, job?.company, job?.period].filter(Boolean);
        return (
          <section key={e} className="space-y-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                {/* Each part on its own, so an Arabic role beside a Latin company keeps its place. */}
                {header.length === 0
                  ? "A job no longer in your CV"
                  : header.map((part, i) => (
                      <React.Fragment key={i}>
                        {i > 0 && " · "}
                        <span dir="auto">{part}</span>
                      </React.Fragment>
                    ))}
              </h3>
              <p className="text-xs text-muted-foreground">From your CV</p>
            </div>
            <ul className="space-y-2">
              {entry.highlights.map((line, index) => (
                <li key={index}>
                  <TailoredLine
                    original={original(line)}
                    line={line}
                    disabled={disabled}
                    onSave={(text) => onSave({ kind: "highlight", entry: e, index }, line, text)}
                    registerEdit={registerEdit}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {draft.skills.length > 0 && (
        <section className="space-y-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Skills</h3>
            <p className="text-xs text-muted-foreground">Only skills already in your CV.</p>
          </div>
          <ul className="flex flex-wrap gap-1.5">
            {draft.skills.map((skill, i) => (
              <li key={i} className="rounded-full bg-muted px-2.5 py-0.5 text-xs text-foreground">
                {skill}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
