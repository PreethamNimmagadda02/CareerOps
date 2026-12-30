import { Clock } from "lucide-react";

import { useTimeZone } from "./time-zone";
import type { Application } from "@/lib/types";
import { trustLabel } from "@/lib/trust-view";
import { cn } from "@/lib/utils";

/**
 * How long a listing has been up, and why it may be stale. Neutral for a fresh
 * listing, yellow for a low-trust one. Renders nothing for a job we haven't rated,
 * or when there is nothing to say.
 */
export function TrustLabel({ app, variant }: { app: Application; variant: "row" | "detail" }) {
  const label = trustLabel(app, new Date(), useTimeZone());
  if (!label?.text) return null;

  const row = variant === "row";
  return (
    <span
      className={cn(
        "flex gap-1 text-xs",
        row ? "min-w-0 items-center" : "items-start",
        label.tone === "caution" ? "text-ctp-yellow" : "text-muted-foreground",
      )}
      title={row ? label.text : undefined}
      // A day can turn between the server making the page and the browser taking it over.
      suppressHydrationWarning
    >
      <Clock className={cn("h-3 w-3 shrink-0", !row && "mt-0.5")} />
      <span className={row ? "line-clamp-1" : undefined} suppressHydrationWarning>
        {label.text}
      </span>
    </span>
  );
}
