import { ChevronRight } from "lucide-react";

import type { Metrics } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * The search as one line, from every role found to an offer. Each figure counts the jobs at
 * that stage or past it, so the line only ever narrows, and where it narrows is where the
 * search is stuck. It replaces a row of unrelated totals: these six are the ones that move
 * when the candidate does something.
 */
export function PipelineFunnel({ metrics }: { metrics: Metrics }) {
  const at = (status: string) => metrics.byStatus[status] ?? 0;
  const offers = at("offer");
  const interviews = at("interview") + offers;
  const replies = at("responded") + interviews;
  const applied = at("applied") + replies;

  const stages = [
    { label: "Roles found", value: metrics.total },
    { label: "Strong matches", value: metrics.topMatches },
    { label: "Applied", value: applied },
    { label: "Replies", value: replies },
    { label: "Interviews", value: interviews },
    { label: "Offers", value: offers },
  ];

  return (
    <ol
      aria-label="Your search, stage by stage"
      className="grid grid-cols-3 gap-y-4 sm:flex sm:items-center sm:gap-y-0"
    >
      {stages.map((stage, i) => (
        <li key={stage.label} className="flex items-center sm:flex-1">
          <div className="min-w-0">
            <p
              className={cn(
                "num text-xl font-semibold leading-7",
                stage.value === 0 && "text-muted-foreground",
              )}
            >
              {stage.value.toLocaleString("en-US")}
            </p>
            <p className="label truncate">{stage.label}</p>
          </div>
          {i < stages.length - 1 && (
            <ChevronRight
              aria-hidden="true"
              className="mx-auto hidden h-4 w-4 shrink-0 text-border sm:block"
              strokeWidth={2.5}
            />
          )}
        </li>
      ))}
    </ol>
  );
}
