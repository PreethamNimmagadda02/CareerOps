import { Clock } from "lucide-react";

import type { Application } from "@/lib/types";
import { trustLabel } from "@/lib/trust-view";
import { cn } from "@/lib/utils";
import { localTimeZone } from "../../src/lib/dates";

/** The browser's time zone, read once per page load rather than for every row. */
let zone: string | undefined;
const browserZone = () => (zone ??= localTimeZone());

/**
 * How long a listing has been up, and why it may be stale. Neutral for a fresh
 * listing, yellow for a low-trust one. Renders nothing for a job we haven't rated,
 * or when there is nothing to say.
 * Render it only under data fetched in the browser: on the server the zone is UTC,
 * and a server component never re-renders, so its dates would stay in UTC.
 */
export function TrustLabel({ app, variant }: { app: Application; variant: "row" | "detail" }) {
  const label = trustLabel(app, new Date(), browserZone());
  if (!label?.text) return null;

  const row = variant === "row";
  return (
    <span
      className={cn(
        "flex gap-1 text-xs",
        row ? "min-w-0 items-center" : "items-start",
        label.tone === "caution" ? "text-ctp-yellow" : "text-muted-foreground/80",
      )}
      title={row ? label.text : undefined}
    >
      <Clock className={cn("h-3 w-3 shrink-0", !row && "mt-0.5")} />
      <span className={row ? "line-clamp-1" : undefined}>{label.text}</span>
    </span>
  );
}
