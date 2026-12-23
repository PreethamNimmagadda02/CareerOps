import { Clock } from "lucide-react";

import type { Application } from "@/lib/types";
import { trustLabel } from "@/lib/trust-view";
import { cn } from "@/lib/utils";
import { localTimeZone } from "../../src/lib/dates";

/**
 * How long a listing has been up, and why it may be stale. Neutral for a fresh
 * listing, yellow for a low-trust one. Renders nothing for a job we haven't rated.
 */
export function TrustLabel({ app, variant }: { app: Application; variant: "row" | "detail" }) {
  const label = trustLabel(app, new Date(), localTimeZone());
  if (!label) return null;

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
