import { ALERT_STRIP_LIMIT, newMatchesForUser } from "../../src/lib/alerts";
import { eligibilityContext } from "../../src/lib/eligibility";
import { latestActiveJobForUser } from "../../src/lib/jobs";
import type { Profile } from "../../src/lib/profile-store";
import { otherCityNames } from "./city-names";
import { loadEligibilityContext, toEligibilityView } from "./eligibility-view";
import { readDashboardMetrics } from "./metrics-db";
import { getOnboardingState } from "./onboarding";
import type { PipelineCommand } from "./pipeline";
import { buildProgress, DEFAULT_WEEKLY_GOAL, progressInputFrom, type ProgressView } from "./progress";
import { readProgressRows } from "./progress-db";
import { readApplications } from "./tracker";
import type { AlertsResponse, Metrics, OnboardingState, TabCounts } from "./types";

/*
 * What a page needs, read while the server makes it. Asking for it from the browser instead costs
 * a round trip after the page's code has arrived, which is most of the wait for someone far from
 * the server. The API routes stay for everything after that. A part that can't be read is null,
 * and the browser then asks for it (except the running job, which then isn't followed).
 */

/** What every signed-in page shows around its content. */
export interface ShellData {
  alerts: AlertsResponse | null;
  /** For the usual weekly goal: only the browser knows a different one. */
  progress: ProgressView | null;
  /** The scan or scoring run to follow again after a reload; null when none is going. */
  job: { id: string; command: PipelineCommand } | null;
}

export interface DashboardData {
  /**
   * The first page of jobs (`Application[]`), as JSON: React takes a text as it is, where it would
   * go through a list value by value on the server, twice, and again in the browser.
   */
  applications: string;
  /** Asks for the next page of jobs; null when these are all. */
  nextCursor: string | null;
  /** Asks for the jobs scored since the page was made. */
  asOf: string;
  metrics: Metrics;
  tabCounts: TabCounts;
  onboarding: OnboardingState;
}

async function orNull<T>(what: string, read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (err) {
    console.error(`[page] couldn't read ${what}:`, err instanceof Error ? err.name : "unknown error");
    return null;
  }
}

export async function readShellData(userId: string, timeZone: string | null): Promise<ShellData> {
  const [alerts, rows, job] = await Promise.all([
    orNull("the new matches", newMatchesForUser(userId, ALERT_STRIP_LIMIT)),
    orNull("the progress", readProgressRows(userId)),
    orNull("the running job", latestActiveJobForUser(userId)),
  ]);
  return {
    alerts: alerts && {
      count: alerts.count,
      items: alerts.items.map((item) => ({ ...item, foundAt: item.foundAt.toISOString() })),
    },
    progress:
      rows && buildProgress(progressInputFrom(rows), new Date(), timeZone, DEFAULT_WEEKLY_GOAL),
    job: job && { id: job.id, command: job.command as PipelineCommand },
  };
}

export async function readDashboardData(userId: string): Promise<DashboardData | null> {
  const parts = await orNull(
    "the dashboard",
    Promise.all([
      loadEligibilityContext(userId).then((eligibility) => readApplications(userId, { eligibility })),
      readDashboardMetrics(userId),
      getOnboardingState(userId),
    ]),
  );
  if (!parts) return null;
  const [{ applications, nextCursor, asOf }, { metrics, tabCounts }, onboarding] = parts;
  return {
    applications: JSON.stringify(applications),
    nextCursor,
    asOf,
    metrics,
    tabCounts,
    onboarding,
  };
}

/**
 * Judges a made-up job, for the visit that warms a new server up: that visitor has none, and the
 * first job read makes the tables of countries, cities and languages that every later one uses.
 */
export function judgeSampleJob() {
  const place = "Bengaluru, India or Remote (Non-US)";
  const candidate = eligibilityContext(
    {
      candidate: { languages: [{ name: "English" }] },
      location: { country: "India", work_countries: ["India"], sponsor_countries: ["Germany"] },
    } as Profile,
    null,
  );
  const facts = {
    sponsorship: { value: "no", quote: "No visa sponsorship" },
    workAuthorization: { value: ["United States"], quote: "Authorized to work in the US" },
    minYears: { value: null, quote: null },
    clearance: { value: false, quote: null },
    remoteScope: { value: ["US only", "EMEA hours"], quote: "Remote (US only)" },
    languages: { value: ["German"], quote: "Fluent German" },
  };
  return { ...toEligibilityView(facts, candidate, place, null), cityNames: otherCityNames(place) };
}
