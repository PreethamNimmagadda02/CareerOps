import {
  Banknote,
  Globe2,
  Landmark,
  Quote,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Tag,
} from "lucide-react";

import { RecommendationBadge } from "@/components/status-badge";
import { GapQuest } from "@/components/gap-quest";
import { TrustLabel } from "@/components/trust-label";
import type { Application, EligibilityView, ScoreDimensionView } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Strong is the signal colour, middling is ink, weak is the one that warns. */
function barTone(score: number): string {
  if (score >= 4) return "bg-primary";
  if (score >= 3) return "bg-foreground/45";
  return "bg-ctp-red";
}

/** Horizontal 1–5 bars for the factors behind the overall score, each with its reason. */
function ScoreBreakdown({ dimensions }: { dimensions: ScoreDimensionView[] }) {
  return (
    <div className="space-y-4">
      {dimensions.map((d, i) => (
        <div key={d.key}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
            <span className="text-foreground">
              {d.label} <span className="text-muted-foreground">{Math.round(d.weight * 100)}%</span>
            </span>
            <span className="num font-semibold">{Math.round(d.score * 10) / 10}/5</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-muted">
            <div
              className={cn("h-full origin-left animate-grow-x rounded-full", barTone(d.score))}
              style={{ transform: `scaleX(${d.score / 5})`, animationDelay: `${i * 45}ms` }}
            />
          </div>
          {d.reason && (
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{d.reason}</p>
          )}
        </div>
      ))}
    </div>
  );
}

/** One plain fact about the role: its kind, where it is done, what it pays. */
function MetaChip({
  icon: Icon,
  children,
  title,
}: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground"
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </span>
  );
}

/**
 * What in the posting may keep the candidate from getting the job, each reason with
 * the sentence it rests on, then the USCIS line about the company when there is one.
 * A job that hasn't been checked (null status) shows no shield line.
 */
function EligibilitySummary({ view }: { view: EligibilityView }) {
  return (
    <div className="space-y-1.5 text-sm">
      {view.reasons.map((reason) =>
        reason.level === "blocked" ? (
          <p key={reason.text} className="flex gap-2">
            <ShieldX className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ctp-red" />
            <span className="min-w-0">
              <span className="font-medium">{reason.text}</span>
              {reason.quote && (
                <span className="italic text-muted-foreground">
                  {" "}
                  — “<span dir="auto">{reason.quote}</span>”
                </span>
              )}
            </span>
          </p>
        ) : (
          <p key={reason.text} className="flex gap-2">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ctp-yellow" />
            <span className="min-w-0">
              {reason.text}
              {reason.quote && (
                <span className="text-xs text-muted-foreground">
                  {" "}
                  — “<span dir="auto">{reason.quote}</span>”
                </span>
              )}
            </span>
          </p>
        ),
      )}
      {view.status === "ok" && (
        <p className="flex gap-2 text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Nothing in the posting rules you out.</span>
        </p>
      )}
      {view.sponsorHistory && (
        <p className="flex gap-2 text-muted-foreground">
          <Landmark className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{view.sponsorHistory}</span>
        </p>
      )}
    </div>
  );
}

/**
 * Row-expansion panel: everything the evaluation learned about a role —
 * verdict + rationale, TL;DR, blocking gaps, dimension scores, and meta —
 * without opening the full report.
 */
export function ApplicationInsights({ app }: { app: Application }) {
  const hasDims = (app.dimensions?.length ?? 0) > 0;
  const hasGaps = (app.gaps?.length ?? 0) > 0;
  // A job with only a USCIS line has nothing to break down, so that line alone doesn't count.
  const hasEligibility =
    app.eligibility != null &&
    (app.eligibility.status !== null || app.eligibility.reasons.length > 0);
  const hasAnything =
    hasDims ||
    hasGaps ||
    hasEligibility ||
    app.tldr ||
    app.recommendation ||
    app.comp ||
    app.archetype;

  if (!hasAnything) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          {app.score === null
            ? app.jdError
              ? "Not scored — we couldn't read the job description."
              : "Not scored yet — it'll be checked against your CV on your next fit check."
            : "No breakdown saved for this role — open the report for the full evaluation."}
        </p>
        {app.eligibility && <EligibilitySummary view={app.eligibility} />}
        <TrustLabel app={app} variant="detail" />
      </div>
    );
  }

  return (
    <div className="grid gap-x-10 gap-y-5 md:grid-cols-[1.2fr_1fr]">
      <div className="min-w-0 space-y-4">
        {/* Verdict + rationale */}
        {app.recommendation && (
          <div className="flex flex-wrap items-center gap-2">
            <RecommendationBadge recommendation={app.recommendation} />
            {app.recommendationNote && (
              <span className="text-sm text-muted-foreground">{app.recommendationNote}</span>
            )}
          </div>
        )}

        {/* What in the posting may rule the candidate out, and the company's USCIS record */}
        {app.eligibility && <EligibilitySummary view={app.eligibility} />}

        {/* TL;DR */}
        {app.tldr && (
          <div className="flex gap-2">
            <Quote className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <p className="max-w-[68ch] text-sm leading-relaxed text-foreground">{app.tldr}</p>
          </div>
        )}

        {/* Blocking gaps — an interactive quest (Commitment + Zeigarnik) */}
        {hasGaps && <GapQuest gaps={app.gaps!} currentScore={app.score} />}

        {/* How long it's been listed */}
        <TrustLabel app={app} variant="detail" />

        {/* Meta chips */}
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {app.archetype && <MetaChip icon={Tag}>{app.archetype}</MetaChip>}
          {app.remote && (
            <MetaChip icon={Globe2} title={app.remote}>
              {app.remote}
            </MetaChip>
          )}
          {app.comp && (
            <MetaChip icon={Banknote} title={app.comp}>
              {app.comp}
            </MetaChip>
          )}
        </div>
      </div>

      {/* Score breakdown */}
      {hasDims && (
        <div className="min-w-0">
          <p className="label mb-3">Why this score</p>
          <ScoreBreakdown dimensions={app.dimensions!} />
        </div>
      )}
    </div>
  );
}
