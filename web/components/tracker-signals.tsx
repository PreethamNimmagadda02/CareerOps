"use client";

import * as React from "react";
import { BellRing, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { showsAppliedLine, showsClosedNotice } from "@/lib/tracker-rules";
import type { Application } from "@/lib/types";
import { formatDay, localTimeZone } from "../../src/lib/dates";
import { followUpState } from "../../src/lib/follow-up";

/** The browser's time zone, read once per page load rather than for every row. */
let zone: string | undefined;
const browserZone = () => (zone ??= localTimeZone());

/**
 * An ISO timestamp as a day ("9 Dec 2026") in the browser's time zone; "" when it
 * can't be read. Shown only under data fetched in the browser: on the server the
 * zone is UTC.
 */
const day = (iso: string) => formatDay(new Date(iso), browserZone());

/** Words for a posting the employer's board stopped listing. */
function closedNotice(closedAt: string): string {
  const when = day(closedAt);
  return when
    ? `Taken down from the employer's site around ${when}`
    : "Taken down from the employer's site";
}

/**
 * The one line under a row's role that says what the tracker knows: the
 * posting is gone, a follow-up is due, or when the candidate applied. Shows
 * the most pressing of those and nothing else.
 */
export function RowSignal({ app }: { app: Application }) {
  if (showsClosedNotice(app)) {
    return (
      <span className="mt-0.5 block text-xs text-ctp-yellow">
        {closedNotice(app.postingClosedAt)}
      </span>
    );
  }
  if (followUpState(app, new Date()).due) {
    return <span className="mt-0.5 block text-xs font-medium text-foreground">Follow-up due</span>;
  }
  const applied = showsAppliedLine(app) ? day(app.appliedAt) : "";
  if (applied) {
    return <span className="mt-0.5 block text-xs text-muted-foreground/80">Applied {applied}</span>;
  }
  return null;
}

/**
 * What the candidate can act on for an expanded row: close out a job whose
 * posting is gone, or answer a follow-up nudge. Renders nothing otherwise.
 */
export function TrackerActions({
  app,
  onChangeStatus,
  onFollowUp,
}: {
  app: Application;
  onChangeStatus: (app: Application, status: string) => void;
  onFollowUp: (app: Application, action: "done" | "dismiss") => Promise<void>;
}) {
  const [busy, setBusy] = React.useState(false);

  const showClosed = showsClosedNotice(app);
  const followUp = followUpState(app, new Date());

  if (!showClosed && !followUp.due) return null;

  async function answer(action: "done" | "dismiss") {
    setBusy(true);
    try {
      await onFollowUp(app, action);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 space-y-2">
      {showClosed && (
        <div className="rounded-md border border-ctp-yellow/40 bg-ctp-yellow/5 p-3">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <TriangleAlert className="h-4 w-4 shrink-0 text-ctp-yellow" />
            {closedNotice(app.postingClosedAt)}
          </p>
          <div className="mt-2">
            <Button size="sm" variant="outline" onClick={() => onChangeStatus(app, "Discarded")}>
              Mark as closed
            </Button>
          </div>
        </div>
      )}
      {followUp.due && (
        <div className="rounded-md border border-border bg-card/40 p-3">
          <p className="flex items-center gap-2 text-sm text-foreground">
            <BellRing className="h-4 w-4 shrink-0 text-muted-foreground" />
            {followUp.message}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <Button size="sm" onClick={() => void answer("done")} disabled={busy}>
              I followed up
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void answer("dismiss")}
              disabled={busy}
            >
              Not now
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
