import { CountUp } from "@/components/ui/count-up";
import { cn } from "@/lib/utils";
import { statusLabel } from "@/lib/status";

/** The dot that says where an application stands. Colour backs the word up; it never replaces it. */
export const STATUS_DOT: Record<string, string> = {
  interview: "bg-ctp-green",
  offer: "bg-ctp-green",
  applied: "bg-ctp-sky",
  responded: "bg-ctp-blue",
  evaluated: "bg-muted-foreground/60",
  skip: "bg-ctp-red",
  rejected: "bg-muted-foreground/40",
  discarded: "bg-muted-foreground/40",
};

/** Statuses that are over: their label steps back. */
const SETTLED = ["skip", "rejected", "discarded"];

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem] font-medium",
        SETTLED.includes(status) ? "text-muted-foreground" : "text-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          STATUS_DOT[status] ?? "bg-muted-foreground/60",
        )}
      />
      {statusLabel(status)}
    </span>
  );
}

/** The evaluation's bottom line, in the fewest marks that carry it: a dot and two words. */
const RECOMMENDATION_STYLES: Record<string, { label: string; dot: string; text: string }> = {
  APPLY_NOW: { label: "Apply now", dot: "bg-ctp-green", text: "text-foreground" },
  APPLY_WITH_TWEAKS: { label: "Tweak & apply", dot: "bg-ctp-yellow", text: "text-foreground" },
  MONITOR: { label: "Monitor", dot: "bg-ctp-sky", text: "text-muted-foreground" },
  SKIP: { label: "Skip", dot: "bg-ctp-red", text: "text-muted-foreground" },
};

/** A mark that has just come in fades in, `landing` ms from now. One that was there stays put. */
const fadeIn = (landing: number | undefined) =>
  landing === undefined ? undefined : { animationDelay: `${landing}ms` };

/**
 * The evaluation verdict (Apply now / Tweak & apply / Monitor / Skip).
 * Answers "what should I do with this role?" without opening the report. One that has just come
 * in fades in with its score (see `ScoreBadge`).
 */
export function RecommendationBadge({
  recommendation,
  landing,
}: {
  recommendation: string | null | undefined;
  landing?: number;
}) {
  if (!recommendation) return <span className="text-xs text-muted-foreground">—</span>;
  const style = RECOMMENDATION_STYLES[recommendation];
  if (!style) return <span className="text-xs text-muted-foreground">{recommendation}</span>;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap text-[0.8125rem] font-medium",
        style.text,
        landing !== undefined && "animate-fade-in",
      )}
      style={fadeIn(landing)}
    >
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 shrink-0 rounded-full", style.dot)} />
      {style.label}
    </span>
  );
}

/**
 * A role's score as a figure. A strong match (4 or more) sits on the signal colour's tint,
 * the one place a list row uses it; a weak one steps back. The number is always there, so
 * the tint is never the only thing that tells them apart. A score that has just come in counts
 * up to its figure, `landing` ms from now.
 */
export function ScoreBadge({ score, landing }: { score: number | null; landing?: number }) {
  if (score === null) {
    return (
      <span className="inline-flex min-w-[2.5rem] justify-center text-sm text-muted-foreground">
        —
      </span>
    );
  }
  const tone =
    score >= 4.0
      ? "bg-primary/10 text-primary"
      : score >= 3.0
        ? "bg-muted text-foreground"
        : "text-muted-foreground";
  return (
    <span
      className={cn(
        "num inline-flex h-7 min-w-[2.5rem] items-center justify-center rounded-lg px-1.5 text-[0.8125rem] font-semibold",
        tone,
        landing !== undefined && "animate-fade-in",
      )}
      style={fadeIn(landing)}
    >
      {landing === undefined ? (
        score.toFixed(1)
      ) : (
        <CountUp value={score} from={0} decimals={1} duration={500} delay={landing} />
      )}
    </span>
  );
}
