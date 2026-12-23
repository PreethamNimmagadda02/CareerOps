/** Pure listing-trust helpers for the dashboard: label, sort and filter. */

import { isAgeReason, listingAgeLabel } from "../../src/lib/trust";
import type { Application } from "./types";

type TrustFields = Pick<
  Application,
  "trustLevel" | "trustReasons" | "postingPostedAt" | "postingFirstSeenAt"
>;

const toDate = (iso: string | null): Date | null => (iso ? new Date(iso) : null);

/**
 * The label for a rated listing. It leads with the age (the stored "Listed for …"
 * reason if there is one, else the posted or first-seen date), then the other reasons.
 * The trust fields may be missing altogether when an older server answered (during a
 * rolling deploy); that shows no label.
 */
export function trustLabel(
  app: TrustFields,
  now: Date,
  timeZone?: string | null,
): { text: string; tone: "neutral" | "caution" } | null {
  if (app.trustLevel == null) return null;
  const reasons = app.trustReasons ?? [];
  const ageReason = reasons.find(isAgeReason);
  const lead =
    ageReason ??
    listingAgeLabel(toDate(app.postingPostedAt), toDate(app.postingFirstSeenAt), now, timeZone);
  const parts = [lead, ...reasons.filter((r) => r !== ageReason)].filter((p): p is string =>
    Boolean(p),
  );
  return {
    text: parts.join(" · "),
    tone: app.trustLevel === "low" ? "caution" : "neutral",
  };
}

/** Score descending (unscored counts as 0), then low-trust listings last. */
export function byScoreThenTrust(a: Application, b: Application): number {
  const byScore = (b.score ?? 0) - (a.score ?? 0);
  if (byScore !== 0) return byScore;
  return (a.trustLevel === "low" ? 1 : 0) - (b.trustLevel === "low" ? 1 : 0);
}

/** When `hide` is set, drops low-trust (likely-stale) listings and counts them. */
export function filterLikelyStale(
  apps: Application[],
  hide: boolean,
): { shown: Application[]; hidden: number } {
  if (!hide) return { shown: apps, hidden: 0 };
  const shown = apps.filter((a) => a.trustLevel !== "low");
  return { shown, hidden: apps.length - shown.length };
}

/** Footnote for the filter, or null when nothing was hidden. */
export function hiddenStaleNote(hidden: number): string | null {
  if (hidden === 0) return null;
  return hidden === 1 ? "1 likely-stale listing hidden" : `${hidden} likely-stale listings hidden`;
}
