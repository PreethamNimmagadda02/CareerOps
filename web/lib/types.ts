/** Shared types for the web dashboard (mirrors the tracker + report formats). */

import type { OtherPlace } from "../../src/lib/job-copies";
import type { TrustLevel } from "../../src/lib/trust";

export type { OtherPlace };

export interface Application {
  /** UUID primary key (`Application.id`). */
  num: string;
  date: string;
  company: string;
  role: string;
  /** Raw score cell, e.g. "4.2/5" or "N/A". */
  scoreRaw: string;
  /** Parsed numeric score, or null when unscored. */
  score: number | null;
  status: string;
  /** Normalized canonical status (e.g. "evaluated", "applied"). */
  normStatus: string;
  /** The tracker's PDF cell says ✅. Rows made by the old CLI set it too, so it can't link a file. */
  hasPdf: boolean;
  /**
   * The tailored résumé's status: "drafting" | "draft" | "rendering" | "ready" | "failed",
   * or null when none has been started for this job.
   */
  tailorStatus: string | null;
  /**
   * A tailored résumé PDF is stored and downloads from this job's row. Unless `tailorStatus` is
   * "ready", it's the last one made, from before the draft changed.
   */
  tailoredPdf: boolean;
  reportNumber: string | null;
  reportPath: string | null;
  reportUrl: string | null;
  jobUrl: string | null;
  /** Where the role is based, as the job board lists it. */
  location: string | null;
  /**
   * The place doesn't say whether the job is hybrid or on site, and the candidate wants just one
   * of the two.
   */
  setupUnstated: boolean;
  /** Other names of the job's cities, for the search box; absent when `location` has them all. */
  cityNames?: CityNames;
  /** Where else the same job is open, each with that posting's own link; [] for most jobs. */
  otherPlaces: OtherPlace[];
  /** The candidate's private notes on this application. */
  notes: string | null;
  /** True when the candidate added this job by hand. */
  manual: boolean;
  /**
   * Why scoring couldn't read this job's description (e.g. the page needs a
   * login); null when it could, or it hasn't been tried. The row stays
   * unscored until the candidate pastes the description.
   */
  jdError: string | null;
  /** ISO date the candidate first applied (first moved to applied or later); null if never. */
  appliedAt: string | null;
  /** ISO date the candidate last said they followed up; null if never. */
  lastFollowUpAt: string | null;
  /** ISO date the employer's board stopped listing the job; null while listed or off the board. */
  postingClosedAt: string | null;
  /**
   * How much to trust the listing still being live, from the shared scan.
   * Null while the listing is closed, outside the corpus, or not yet assessed.
   */
  trustLevel: TrustLevel | null;
  /** Plain-sentence reasons behind `trustLevel`; empty for a closed or unknown listing. */
  trustReasons: string[];
  /** ISO date the employer published the open listing; null when unknown or closed. */
  postingPostedAt: string | null;
  /** ISO date the scan first saw the open listing; null when closed or outside the corpus. */
  postingFirstSeenAt: string | null;
  /**
   * Whether the candidate can take this job, judged from the facts stored when it was
   * scored against their profile as it is now. Null when there is nothing to show: not
   * checked yet, and no USCIS history to give.
   */
  eligibility: EligibilityView | null;
  /** Parsed verdict: APPLY_NOW | APPLY_WITH_TWEAKS | MONITOR | SKIP. */
  recommendation?: string | null;
}

/**
 * What the evaluation found out about one job. Only an opened row shows it, and it is most of what
 * is stored about a job, so it is read on its own (`GET /api/applications/[id]`).
 */
export interface ApplicationDetails {
  /** From the report's header and summary. */
  archetype: string | null;
  tldr: string | null;
  remote: string | null;
  comp: string | null;
  /** One-line rationale following the verdict. */
  recommendationNote: string | null;
  /** Per-dimension 1–5 ratings behind the overall score. */
  dimensions: ScoreDimensionView[];
  /** Hard-blocker gaps surfaced by the CV-match section. */
  gaps: string[];
}

/** The other names of a job's cities: "Munich" and "Muenchen" for a job listed in München. */
export interface CityNames {
  /** The search finds the job by any beginning of one of these. */
  names: string[];
  /**
   * And by these only when typed in full: codes ("SF"), and names that begin with another city's
   * ("København", which Kobe begins).
   */
  whole?: string[];
}

/** One thing in a posting that may keep the candidate from getting the job. */
export interface EligibilityReasonView {
  level: "blocked" | "check";
  text: string;
  /** The sentence in the posting this rests on; null when the reason doesn't rest on one. */
  quote: string | null;
}

export interface EligibilityView {
  /** Null: not checked yet (the job was scored before eligibility was added). */
  status: "ok" | "check" | "blocked" | null;
  /** Blocked reasons first. Empty when the status is ok or null. */
  reasons: EligibilityReasonView[];
  /** The USCIS line about the company; only for candidates who need sponsorship. */
  sponsorHistory: string | null;
}

export interface ScoreDimensionView {
  key: string;
  label: string;
  /** Contribution to the overall score (0–1). */
  weight: number;
  /** 1–5 rating. */
  score: number;
  reason?: string;
}

export interface Metrics {
  total: number;
  byStatus: Record<string, number>;
  avgScore: number;
  topScore: number;
  withPdf: number;
  topMatches: number;
  scored: number;
}

/** Counts backing the dashboard's filter tabs, computed server-side in SQL. */
export interface TabCounts {
  all: number;
  apply: number;
  evaluated: number;
  applied: number;
  interview: number;
  skip: number;
}

/** The four sequential gates a user clears to activate the pipeline. */
export type OnboardingStep = "profile" | "keywords" | "scan" | "evaluate";

/**
 * Progress across the activation funnel, computed server-side so the dashboard
 * can surface a single "do this next" action in one request.
 */
export interface OnboardingState {
  /**
   * Profile + CV have the minimum fields required to evaluate. `started`: a
   * profile or CV has been saved at all, even an incomplete one.
   */
  profile: { done: boolean; missing: string[]; started: boolean };
  /** At least one positive ("Include") title keyword exists. */
  keywords: { done: boolean; count: number };
  /** At least one role has been discovered (count = total roles). */
  scan: { done: boolean; count: number };
  /**
   * At least one role has been scored. `count` = evaluated roles; `strong` =
   * roles that cleared the bar (APPLY_NOW / APPLY_WITH_TWEAKS, or an unscored
   * verdict with an effective score ≥ 4). `strong` drives the LaunchPad's
   * reveal-vs-reframe branch: a completed scan with `strong === 0` is a
   * weak-scan day, not a success. `pending` = roles another scoring run could
   * still score (0 once `done`).
   */
  evaluate: { done: boolean; count: number; strong: number; pending: number };
  /** Highest effective score across all evaluated roles, or null when none. */
  topScore: number | null;
  /** The first incomplete step, or "done" when fully set up. */
  nextStep: OnboardingStep | "done";
  /** True when every step is complete. */
  complete: boolean;
}

/** One job in the "New for you" strip, as `GET /api/alerts` sends it. */
export interface AlertItemView {
  id: string;
  company: string;
  role: string;
  url: string;
  score: number | null;
  recommendation: string;
  /** When the job was found, as an ISO string. */
  foundAt: string;
}

/** `GET /api/alerts`: every new match counted, and the newest few to show. */
export interface AlertsResponse {
  count: number;
  items: AlertItemView[];
}

export interface ReportPayload {
  number: string;
  path: string;
  absolutePath: string;
  company: string;
  role: string;
  markdown: string;
  url: string | null;
  provider: string | null;
  date: string | null;
}
