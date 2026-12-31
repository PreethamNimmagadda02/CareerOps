import { db } from "../../src/lib/db";
import { isoDay } from "../../src/lib/dates";
import { checkJobUrl } from "../../src/lib/job-url";
import {
  jobNeed,
  readEligibilityFacts,
  unknownEligibilityContext,
  type EligibilityContext,
} from "../../src/lib/eligibility";
import { sovereignOf } from "../../src/lib/geo/free-movement";
import { readOtherPlaces } from "../../src/lib/job-copies";
import { setupUnstated } from "../../src/lib/matching";
import { sponsorHistoryFor, USCIS_H1B, type SponsorHistory } from "../../src/lib/sponsorship";
import { isTrustLevel } from "../../src/lib/trust";
import { otherCityNames } from "./city-names";
import { toEligibilityView } from "./eligibility-view";
import { JD_PASTE_MAX_CHARS, NOTES_MAX_CHARS } from "./limits";
import { normalizeStatus } from "./status";
import type { Application, ApplicationDetails, ScoreDimensionView } from "./types";
import { AppStatus, Prisma } from "@prisma/client";

/** The most jobs one request gives, and what it gives when not told. */
export const APPLICATIONS_PAGE_SIZE = 500;

export interface ReadApplicationsOptions {
  /** Page size (clamped to APPLICATIONS_PAGE_SIZE). */
  limit?: number;
  /** Opaque cursor — the `id` of the last row from the previous page. */
  cursor?: string | null;
  /** Only the jobs scored at this time or later. */
  scoredSince?: Date;
  /**
   * Where the candidate can work and where they live, for judging each job's
   * stored eligibility facts where the job is. Defaults to a context that knows
   * nothing, which blocks nothing and shows no sponsor line.
   */
  eligibility?: EligibilityContext;
}

export interface ApplicationsPage {
  applications: Application[];
  /** Pass back as `cursor` to fetch the next page; null when exhausted. */
  nextCursor: string | null;
  /** Pass back as `scoredSince` to get what was scored after this read. */
  asOf: string;
}

/**
 * How far back `asOf` is from the read. Scores carry the worker's time, whose clock may be behind,
 * and one can be saved a moment after its time was taken.
 */
const AS_OF_OVERLAP_MS = 5_000;

type StoredInsights = Pick<ApplicationDetails, "dimensions" | "gaps" | "recommendationNote">;

/** Keeps the string entries of a stored `trustReasons` array; anything else gives []. */
function readTrustReasons(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((reason): reason is string => typeof reason === "string")
    : [];
}

/** Safely unwrap the `insights` JSON column. */
function readInsights(value: unknown): StoredInsights {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    dimensions: Array.isArray(v.dimensions) ? (v.dimensions as ScoreDimensionView[]) : [],
    gaps: Array.isArray(v.gaps) ? (v.gaps as string[]) : [],
    recommendationNote: typeof v.recommendationNote === "string" ? v.recommendationNote : null,
  };
}

// Leading report number from either the current filename form
// ("001-acme-….md") or the legacy markdown-link form ("[001](reports/…)").
const reReportNum = /^\[?(\d+)/;
const reScore = /(\d+\.?\d*)\/5/;

/**
 * Fetch one page of a user's applications, mapped to the UI `Application`
 * format. Cursor-paginated on a stable (createdAt, id) ordering so the request
 * is always bounded — a power user with thousands of tracked roles no longer
 * loads the entire set into memory on every dashboard render.
 *
 * What the evaluation wrote about each job stays out: it is most of a row's
 * size, and only an opened job shows it (`readApplicationDetails`).
 */
export async function readApplications(
  userId: string,
  opts: ReadApplicationsOptions = {},
): Promise<ApplicationsPage> {
  const limit = Math.min(
    Math.max(1, Math.floor(opts.limit ?? APPLICATIONS_PAGE_SIZE)),
    APPLICATIONS_PAGE_SIZE,
  );
  const asOf = new Date(Date.now() - AS_OF_OVERLAP_MS).toISOString();

  // Fetch one extra row to detect whether a further page exists without a
  // second count query.
  const dbApps = await db.application.findMany({
    where: { userId, ...(opts.scoredSince && { evaluatedAt: { gte: opts.scoredSince } }) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    omit: {
      archetype: true,
      tldr: true,
      remote: true,
      comp: true,
      insights: true,
      pdf: true,
      reportUrl: true,
      scoredText: true,
      manual: true,
    },
    // The row's Tailor button and download icon need only these two; drafts stay unread.
    include: { tailoredResume: { select: { status: true, pdfKey: true } } },
  });

  const hasMore = dbApps.length > limit;
  const pageRows = hasMore ? dbApps.slice(0, limit) : dbApps;
  const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

  // One lookup for the whole page: which of these jobs the employer has taken
  // down, and each open listing's trust. Jobs added by hand outside the corpus
  // have no posting row, so they never show a closed notice or any trust.
  const urls = [...new Set(pageRows.map((app) => app.url).filter((url): url is string => !!url))];
  const postings =
    urls.length > 0
      ? await db.posting.findMany({
          where: { url: { in: urls } },
          select: {
            url: true,
            active: true,
            closedAt: true,
            lastSeenAt: true,
            postedAt: true,
            firstSeenAt: true,
            trustLevel: true,
            trustReasons: true,
          },
        })
      : [];
  const postingByUrl = new Map(postings.map((posting) => [posting.url, posting]));

  // One sponsor lookup per country the page's jobs are in, and only for the jobs
  // the candidate needs a sponsor for, so each job gets its own country's line. A
  // territory reads its sovereign's data (Puerto Rico and Guam are on the US H-1B
  // list), and a job whose country can't be placed reads the US data, as every job
  // did before there was more than one list. A failed lookup is logged and that
  // country's jobs list without the line.
  const eligibility = opts.eligibility ?? unknownEligibilityContext();
  const sponsorCountry = new Map<string, string>();
  const companiesByCountry = new Map<string, string[]>();
  for (const app of pageRows) {
    const { need, country: jobCountry } = jobNeed(
      readEligibilityFacts(app.eligibility),
      eligibility,
      app.location ?? null,
    );
    if (need !== "needs") continue;
    const country =
      jobCountry === null ? USCIS_H1B.country : (sovereignOf(jobCountry) ?? jobCountry);
    sponsorCountry.set(app.id, country);
    const companies = companiesByCountry.get(country) ?? [];
    companies.push(app.company ?? "");
    companiesByCountry.set(country, companies);
  }
  const sponsors = new Map(
    await Promise.all(
      [...companiesByCountry].map(async ([country, companies]) => {
        let found = new Map<string, SponsorHistory>();
        try {
          found = await sponsorHistoryFor(companies, country);
        } catch (err) {
          // No country: it would say where this user needs a sponsor.
          console.error(
            `[tracker] sponsor lookup failed for user ${userId}:`,
            err instanceof Error ? err.name : "unknown error",
          );
        }
        return [country, found] as const;
      }),
    ),
  );

  const { setups = [] } = eligibility;
  const wantsOneOfTwo = setups.includes("hybrid") !== setups.includes("on_site");
  const apps: Application[] = [];

  for (const app of pageRows) {
    const scoreMatch = (app.score ?? "").match(reScore);
    const status = app.status ?? "";
    const numMatch = (app.reportName ?? "").match(reReportNum);
    const posting = app.url ? postingByUrl.get(app.url) : undefined;
    // Postings closed before `closedAt` existed fall back to the last scan that saw them.
    const postingClosedAt =
      posting && !posting.active ? (posting.closedAt ?? posting.lastSeenAt) : null;
    // Trust describes an open listing only; a closed or unknown one shows none.
    const openPosting = posting?.active ? posting : undefined;
    // The sponsor data for the job's country, when the candidate needs a sponsor there.
    const listCountry = sponsorCountry.get(app.id);
    const sponsor = listCountry
      ? (sponsors.get(listCountry)?.get(app.company ?? "") ?? null)
      : null;

    apps.push({
      num: app.id,
      date: app.date ?? "",
      company: app.company ?? "",
      role: app.role ?? "",
      score: app.scoreNumeric ?? (scoreMatch ? parseFloat(scoreMatch[1] as string) : null),
      status,
      normStatus: normalizeStatus(status),
      tailorStatus: app.tailoredResume?.status ?? null,
      // The review's `hasPdf` rule: a stored PDF downloads whatever the status (P5-FW-I1).
      tailoredPdf: app.tailoredResume?.pdfKey != null,
      reportNumber: numMatch ? (numMatch[1] as string) : null,
      jobUrl: app.url ?? null,
      location: app.location ?? null,
      setupUnstated: wantsOneOfTwo && setupUnstated(app.location ?? ""),
      cityNames: otherCityNames(app.location ?? null),
      otherPlaces: readOtherPlaces(app.otherPlaces),
      notes: app.notes ?? null,
      jdError: app.jdError ?? null,
      appliedAt: app.appliedAt?.toISOString() ?? null,
      lastFollowUpAt: app.lastFollowUpAt?.toISOString() ?? null,
      postingClosedAt: postingClosedAt?.toISOString() ?? null,
      trustLevel:
        openPosting && isTrustLevel(openPosting.trustLevel) ? openPosting.trustLevel : null,
      trustReasons: openPosting ? readTrustReasons(openPosting.trustReasons) : [],
      postingPostedAt: openPosting?.postedAt?.toISOString() ?? null,
      postingFirstSeenAt: openPosting?.firstSeenAt.toISOString() ?? null,
      eligibility: toEligibilityView(app.eligibility, eligibility, app.location ?? null, sponsor),
      recommendation: app.recommendation ?? null,
    });
  }

  return { applications: apps, nextCursor, asOf };
}

/**
 * What the evaluation stored about one of the user's jobs; null when they have no such job. The
 * fields are empty for a job that isn't scored yet.
 */
export async function readApplicationDetails(
  userId: string,
  id: string,
): Promise<ApplicationDetails | null> {
  const app = await db.application.findFirst({
    where: { id, userId },
    select: { archetype: true, tldr: true, remote: true, comp: true, insights: true },
  });
  if (!app) return null;
  const { insights, ...rest } = app;
  return { ...rest, ...readInsights(insights) };
}

/**
 * Resolve a single application's id from a report number, scoped to one user,
 * with a targeted indexed query rather than loading the user's whole set.
 *
 * `reportName` is stored either as the filename form ("005-acme-….md") or the
 * legacy markdown-link form ("[005](…)"), so we match a small set of leading
 * prefixes. The trailing "-"/"]" prevents "5" from matching "50-…". Returns the
 * id, or null when the user has no matching report.
 */
export async function findAppIdByReportNumber(
  userId: string,
  reportNumber: number,
): Promise<string | null> {
  if (!Number.isFinite(reportNumber)) return null;
  const padded = String(reportNumber).padStart(3, "0");
  const app = await db.application.findFirst({
    where: {
      userId,
      OR: [
        { reportName: { startsWith: `${padded}-` } },
        { reportName: { startsWith: `[${padded}]` } },
        { reportName: { startsWith: `${reportNumber}-` } },
        { reportName: { startsWith: `[${reportNumber}]` } },
      ],
    },
    select: { id: true },
  });
  return app?.id ?? null;
}

/**
 * Application ids are UUIDs. Anything else can't name a row, and Postgres
 * rejects it outright, so check before querying instead of surfacing a raw
 * database error.
 */
const APPLICATION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Statuses that mean the candidate has applied; the first move into one sets `appliedAt`. */
export const APPLIED_OR_LATER: AppStatus[] = [
  AppStatus.Applied,
  AppStatus.Responded,
  AppStatus.Interview,
  AppStatus.Offer,
];

/** Where a job stands. `changeId` names the change a call wrote; null when it wrote none. */
export interface StatusNow {
  status: AppStatus;
  appliedAt: Date | null;
  changeId: string | null;
}

/**
 * Move an application to a new status, stamp the dates and log the change.
 *
 * - `statusChangedAt` is set on every real change.
 * - `appliedAt` is set once, the first time the job reaches an applied-or-later
 *   status, and never cleared or moved afterwards. A job already applied-or-later
 *   with no date (applied to before dates were tracked) stays dateless.
 * - Every real change also writes a `status` event carrying the job's grade at
 *   that moment. A request for the status the job already has writes nothing.
 *
 * Returns where the job stands after the call, also when another change won, or null when the
 * signed-in user has no matching row. Unexpected database errors are not swallowed: they
 * propagate so the caller answers with a server error, not a false "not found".
 */
export async function updateApplicationStatus(opts: {
  userId: string;
  num?: string;
  reportNumber?: string;
  newStatus: AppStatus;
}): Promise<StatusNow | null> {
  let targetId = opts.num;

  if (targetId === undefined && opts.reportNumber) {
    targetId =
      (await findAppIdByReportNumber(opts.userId, parseInt(opts.reportNumber, 10))) ?? undefined;
  }

  if (targetId === undefined || !APPLICATION_ID_RE.test(targetId)) return null;

  // The userId in the filter guarantees a user can only ever change their own
  // rows, even if they guess another row's id.
  const row = await db.application.findFirst({
    where: { id: targetId, userId: opts.userId },
    select: { id: true, status: true, appliedAt: true, scoreNumeric: true, recommendation: true },
  });
  if (!row) return null;
  if (row.status === opts.newStatus) {
    return { status: row.status, appliedAt: row.appliedAt, changeId: null };
  }

  const now = new Date();
  // A job that is already applied-or-later but has no date was applied to before
  // dates were tracked: don't make one up now.
  const firstApplied =
    row.appliedAt === null &&
    APPLIED_OR_LATER.includes(opts.newStatus) &&
    !APPLIED_OR_LATER.includes(row.status);

  // The write only lands if the job still has the status we read, and, on a
  // first apply, still has no applied date. A request that lost the race
  // (another change, or the row was deleted) writes no event.
  const changeId = await db.$transaction(async (tx) => {
    const { count } = await tx.application.updateMany({
      where: {
        id: row.id,
        userId: opts.userId,
        status: row.status,
        ...(firstApplied ? { appliedAt: null } : {}),
      },
      data: {
        status: opts.newStatus,
        statusChangedAt: now,
        ...(firstApplied ? { appliedAt: now } : {}),
      },
    });
    if (count === 0) return null;
    const event = await tx.applicationEvent.create({
      data: {
        userId: opts.userId,
        applicationId: row.id,
        kind: "status",
        fromStatus: row.status,
        toStatus: opts.newStatus,
        scoreNumeric: row.scoreNumeric,
        recommendation: row.recommendation,
        // The same moment as the job's applied date: `undoStatusChange` tells by it whose date
        // that is.
        at: now,
      },
      select: { id: true },
    });
    return event.id;
  });
  if (changeId !== null) {
    return { status: opts.newStatus, appliedAt: firstApplied ? now : row.appliedAt, changeId };
  }

  // Lost the race: report what the job looks like now, or not found if it's gone.
  const current = await db.application.findFirst({
    where: { id: row.id, userId: opts.userId },
    select: { status: true, appliedAt: true },
  });
  return current && { status: current.status, appliedAt: current.appliedAt, changeId: null };
}

/**
 * Takes back a status change that was a slip: the job gets the status it had, loses the applied
 * date if that change gave it one, and the change leaves the history, and with it the points.
 *
 * Only the job's newest change can go, and only while the job still has the status it gave.
 * Otherwise nothing is written and `undone` is false. Returns where the job stands, or null when
 * the signed-in user has no such job.
 */
export async function undoStatusChange(opts: {
  userId: string;
  num: string;
  changeId: string;
}): Promise<{ undone: boolean; status: AppStatus; appliedAt: Date | null } | null> {
  if (!APPLICATION_ID_RE.test(opts.num)) return null;
  const mine = { id: opts.num, userId: opts.userId };
  const current = () =>
    db.application.findFirst({ where: mine, select: { status: true, appliedAt: true } });
  const row = await current();
  if (!row) return null;

  const [change, before] = await db.applicationEvent.findMany({
    where: { applicationId: opts.num, userId: opts.userId, kind: "status" },
    orderBy: { at: "desc" },
    take: 2,
    select: { id: true, fromStatus: true, toStatus: true, at: true },
  });
  const from = change?.fromStatus;
  if (change?.id !== opts.changeId || !from || change.toStatus !== row.status) {
    return { undone: false, status: row.status, appliedAt: row.appliedAt };
  }

  const gaveDate = row.appliedAt?.getTime() === change.at.getTime();
  const undone = await db.$transaction(async (tx) => {
    const { count } = await tx.application.updateMany({
      where: { ...mine, status: row.status },
      data: {
        status: from,
        statusChangedAt: before?.at ?? null,
        ...(gaveDate ? { appliedAt: null } : {}),
      },
    });
    if (count === 0) return false;
    await tx.applicationEvent.delete({ where: { id: change.id } });
    return true;
  });
  if (undone) return { undone, status: from, appliedAt: gaveDate ? null : row.appliedAt };
  const now = await current();
  return now && { undone, status: now.status, appliedAt: now.appliedAt };
}

/**
 * Note that the candidate followed up on a job they applied to.
 *
 * - "done" means they did it; "dismiss" means "not now". Both stamp
 *   `lastFollowUpAt`, which is what holds the next nudge back.
 * - "done" also logs a `follow_up` event with the job's grade at that moment;
 *   "dismiss" logs nothing, since no outcome happened.
 * - Only a job that is still Applied can be followed up on. The stamp and the
 *   event are written together, and only when the stamp landed.
 *
 * Returns the new `lastFollowUpAt`, or null when the signed-in user has no
 * Applied job with this id. Database errors propagate.
 */
export async function recordFollowUp(opts: {
  userId: string;
  num: string;
  action: "done" | "dismiss";
}): Promise<Date | null> {
  if (!APPLICATION_ID_RE.test(opts.num)) return null;

  const now = new Date();
  return db.$transaction(async (tx) => {
    const { count } = await tx.application.updateMany({
      where: { id: opts.num, userId: opts.userId, status: AppStatus.Applied },
      data: { lastFollowUpAt: now },
    });
    if (count === 0) return null;
    if (opts.action === "done") {
      const row = await tx.application.findFirst({
        where: { id: opts.num, userId: opts.userId },
        select: { scoreNumeric: true, recommendation: true },
      });
      await tx.applicationEvent.create({
        data: {
          userId: opts.userId,
          applicationId: opts.num,
          kind: "follow_up",
          fromStatus: null,
          toStatus: null,
          scoreNumeric: row?.scoreNumeric ?? null,
          recommendation: row?.recommendation ?? null,
        },
      });
    }
    return now;
  });
}

/**
 * Log that the candidate copied a referral request for one of their jobs, with
 * the job's grade at that moment. Nothing is sent by CareerOps; this only
 * records the copy. Returns true when the signed-in user's job exists and the
 * copy was logged.
 */
export async function recordReferralDraft(opts: { userId: string; num: string }): Promise<boolean> {
  if (!APPLICATION_ID_RE.test(opts.num)) return false;
  const row = await db.application.findFirst({
    where: { id: opts.num, userId: opts.userId },
    select: { id: true, scoreNumeric: true, recommendation: true },
  });
  if (!row) return false;
  await db.applicationEvent.create({
    data: {
      userId: opts.userId,
      applicationId: row.id,
      kind: "referral_draft",
      fromStatus: null,
      toStatus: null,
      scoreNumeric: row.scoreNumeric,
      recommendation: row.recommendation,
    },
  });
  return true;
}

/**
 * Save the candidate's private notes on one of their applications.
 * Returns true when a row was updated (scoped to the user).
 */
export async function updateApplicationNotes(opts: {
  userId: string;
  num: string;
  notes: string;
}): Promise<boolean> {
  if (!APPLICATION_ID_RE.test(opts.num)) return false;
  const notes = opts.notes.slice(0, NOTES_MAX_CHARS);
  const { count } = await db.application.updateMany({
    where: { id: opts.num, userId: opts.userId },
    data: { notes: notes.trim() ? notes : null, updatedAt: new Date() },
  });
  return count > 0;
}

/**
 * Save a job description the candidate pasted for one of their applications,
 * usually because its link needs a login. Clears the "couldn't read" marker,
 * so the next scoring run scores the pasted text. Returns true when a row was
 * updated (scoped to the user).
 */
export async function saveJobDescription(opts: {
  userId: string;
  num: string;
  jdText: string;
}): Promise<boolean> {
  if (!APPLICATION_ID_RE.test(opts.num)) return false;
  const jdText = opts.jdText.trim().slice(0, JD_PASTE_MAX_CHARS);
  const { count } = await db.application.updateMany({
    where: { id: opts.num, userId: opts.userId },
    data: { jdText: jdText || null, jdError: null, updatedAt: new Date() },
  });
  return count > 0;
}

export type AddJobResult = { ok: true; id: string } | { ok: false; status: number; error: string };

const ALREADY_TRACKED = "You're already tracking this job.";

/**
 * Track a job the candidate found themselves (e.g. on LinkedIn or a company
 * site). The link is put in canonical form (no tracking tags, the job's own
 * page for LinkedIn/Indeed/Naukri) and refused if it points into a private
 * network, since the scoring worker opens it in a browser. If the job is
 * already in the shared posting corpus, its company, title and location fill
 * any blanks. The row starts unscored ("N/A"), so the next "check how well
 * they fit" run scores it like any scanned job — from `jdText` when the
 * candidate pasted the description — and it is flagged `manual` so a scan
 * never prunes it for being absent from the corpus.
 */
export async function addManualApplication(opts: {
  userId: string;
  url: string;
  company?: string;
  role?: string;
  location?: string;
  jdText?: string;
  /** The user's zone, for the day the row is stamped with. UTC when missing or unknown. */
  timeZone?: string;
}): Promise<AddJobResult> {
  const link = await checkJobUrl(opts.url);
  if (!link.ok) return { ok: false, status: 400, error: link.error };

  // The corpus (and the tracker) may hold this job under another form of the
  // link, e.g. with a trailing slash — look it up by every form.
  const posting = await db.posting.findFirst({
    where: { url: { in: link.variants } },
    select: { url: true, company: true, title: true, location: true },
  });
  const url = posting?.url ?? link.url;
  const company = (opts.company ?? "").trim() || posting?.company || "";
  const role = (opts.role ?? "").trim() || posting?.title || "";
  const location = (opts.location ?? "").trim() || posting?.location || "";
  if (!company || !role) {
    return { ok: false, status: 400, error: "Add the company and job title for this link." };
  }

  const existing = await db.application.findFirst({
    where: { userId: opts.userId, url: { in: [...new Set([url, ...link.variants])] } },
    select: { id: true },
  });
  if (existing) return { ok: false, status: 409, error: ALREADY_TRACKED };

  const jdText = (opts.jdText ?? "").trim().slice(0, JD_PASTE_MAX_CHARS);
  try {
    const row = await db.application.create({
      data: {
        userId: opts.userId,
        date: isoDay(new Date(), opts.timeZone),
        company: company.slice(0, 200),
        role: role.slice(0, 300),
        url,
        location: location ? location.slice(0, 300) : null,
        jdText: jdText || null,
        manual: true,
        score: "N/A",
        status: AppStatus.Evaluated,
        pdf: "❌",
        reportName: "",
      },
      select: { id: true },
    });
    return { ok: true, id: row.id };
  } catch (err) {
    // The same link added twice at once: the (userId, url) unique index wins.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { ok: false, status: 409, error: ALREADY_TRACKED };
    }
    throw err;
  }
}
