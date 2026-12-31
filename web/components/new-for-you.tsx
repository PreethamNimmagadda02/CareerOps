"use client";

import * as React from "react";
import { ExternalLink } from "lucide-react";

import { useAlerts } from "@/components/alerts-provider";
import { RecommendationBadge, ScoreBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { foundAgo, stripSummary } from "@/lib/alerts-view";
import { FOLD_MS, useLast, useLeaving } from "@/lib/use-leaving";
import { useTimeZone } from "./time-zone";

/**
 * "New for you": the jobs that became a good match since the user last looked,
 * newest first. Renders nothing when there are none, after folding away the last ones shown. The
 * header badge links here.
 */
export function NewForYou() {
  const alerts = useAlerts();
  const { marking, markAllSeen } = alerts;
  const any = alerts.items.length > 0;
  const phase = useLeaving(any, FOLD_MS);
  const { count, items } = useLast(alerts, any);
  const headingId = React.useId();
  const zone = useTimeZone();

  if (phase === "gone") return null;
  const now = new Date();

  return (
    <div className="fold" data-leaving={any ? undefined : ""} inert={!any}>
    {/* scroll-mt keeps the sticky header from covering the heading when the badge links here. */}
    <Card
      id="new-for-you"
      role="region"
      aria-labelledby={headingId}
      className="enter scroll-mt-20 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            {/* The radar's blip: something turned up since the last look. */}
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inset-0 animate-ring-pulse rounded-full bg-primary" />
              <span className="relative h-2 w-2 rounded-full bg-primary" />
            </span>
            <h2 id={headingId} className="h-section">
              New for you
            </h2>
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {stripSummary(count, items.length)}
          </p>
        </div>
        {/* aria-disabled, not disabled: a focused button that becomes disabled loses
            keyboard focus, so after a failed save a keyboard user would land on the
            page body. Button's own disabled styles don't apply, so it has its own. */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={marking}
          onClick={() => {
            if (!marking) void markAllSeen();
          }}
          className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
        >
          {marking && <Spinner className="h-4 w-4" />}
          Mark all as seen
        </Button>
      </div>

      <ul className="mt-4 divide-y divide-border/70">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-3 py-3">
            <div className="flex shrink-0 items-center gap-2.5">
              <RecommendationBadge recommendation={item.recommendation} />
              <ScoreBadge score={item.score} />
            </div>
            <div className="min-w-0 flex-1">
              {/* On a phone the role has its own line: beside the company it was cut short. */}
              <p className="flex min-w-0 flex-col gap-x-2 text-sm sm:flex-row sm:items-baseline">
                <span dir="auto" className="font-medium">
                  {item.company}
                </span>
                <span
                  dir="auto"
                  className="line-clamp-2 min-w-0 text-muted-foreground sm:line-clamp-1"
                  title={item.role}
                >
                  {item.role}
                </span>
              </p>
              {/* Minutes pass between the server making the page and the browser taking it over. */}
              <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                {foundAgo(new Date(item.foundAt), now, zone)}
              </p>
            </div>
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open the ${item.role} posting at ${item.company}`}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out hover:bg-foreground/[0.06] hover:text-foreground active:scale-[0.94]"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
    </Card>
    </div>
  );
}
