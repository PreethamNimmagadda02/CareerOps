/**
 * What the dashboard shows of a tailored résumé, built from the stored row and the user's CV.
 *
 * Pure: the review modal (a client component) imports this module, so Prisma and the stores
 * are imported as types only. `src/lib/tailor.ts` and `src/lib/text.ts` are pure.
 */
import type { TailoredResume } from "@prisma/client";

import type { CV } from "../../src/lib/cv-store";
import { foldText } from "../../src/lib/geo/fold";
import {
  describeFlag,
  isDraftStale,
  readStoredDraft,
  resolveSource,
  TAILOR_ERRORS,
  TAILOR_LINE_MAX_CHARS,
  TAILOR_STATUSES,
  type TailoredCv,
  type TailorStatus,
} from "../../src/lib/tailor";
import { slugify } from "../../src/lib/text";

export type TailorViewStatus = TailorStatus | "none";

export interface TailoredResumeView {
  status: TailorViewStatus;
  error: string | null;
  draft: TailoredCv | null;
  /** CV text for every `source` path in the draft. */
  originals: Record<string, string>;
  /** Header for each draft entry, copied from the CV. */
  jobs: Array<{ source: number; company: string; role: string; period: string }>;
  /** A PDF is stored and downloads. Unless the status is `ready`, it's the last one made. */
  hasPdf: boolean;
  cvChanged: boolean;
}

const isTailorStatus = (value: string): value is TailorStatus =>
  (TAILOR_STATUSES as readonly string[]).includes(value);

/**
 * The view of a row. The stored draft is read with `readStoredDraft`, which keeps the flags the
 * server computed, and is never checked again: the check runs once, before the draft is saved.
 */
export function buildTailoredView(
  row: Pick<TailoredResume, "status" | "draft" | "error" | "pdfKey" | "createdAt"> | null,
  cv: CV | null,
): TailoredResumeView {
  if (!row) {
    return {
      status: "none",
      error: null,
      draft: null,
      originals: {},
      jobs: [],
      hasPdf: false,
      cvChanged: false,
    };
  }

  // The column is free text. A state this code doesn't know can't be edited or downloaded, so
  // show it as failed: the user can try again.
  const known = isTailorStatus(row.status) ? row.status : null;
  const status: TailorStatus = known ?? "failed";
  const draft = readStoredDraft(row.draft);

  const originals: Record<string, string> = {};
  const jobs: TailoredResumeView["jobs"] = [];
  if (draft) {
    const lines = [draft.summary, ...draft.experience.flatMap((entry) => entry.highlights)];
    for (const { source } of lines) originals[source] = (cv && resolveSource(cv, source)) ?? "";
    for (const { source } of draft.experience) {
      const job = cv?.experience[source];
      jobs.push({
        source,
        company: job?.company ?? "",
        role: job?.role ?? "",
        period: job?.period ?? "",
      });
    }
  }

  return {
    status,
    error: known ? row.error : (row.error ?? TAILOR_ERRORS.unknown),
    draft,
    originals,
    jobs,
    // P5-FW-I1: the key is never cleared, so an edit or "Tailor again" leaves the last PDF on
    // offer (labelled as such), as `Application.pdf` and the PDF route do.
    hasPdf: row.pdfKey !== null,
    cvChanged: isDraftStale(cv?.updatedAt, row.createdAt),
  };
}

/**
 * A score cell the dashboard reads as a score (`reScore` in web/lib/tracker.ts). The dashboard
 * shows the Tailor button when `Application.score !== null`, which is `scoreNumeric`, else this
 * pattern's number. Using the same rule here means the button never shows for a job the API
 * then refuses. Scores are written as `${score}/5`.
 */
const SCORE_CELL = /(\d+\.?\d*)\/5/;

/** Why this job can't be tailored yet, in plain words, or null if it can. */
export function tailorPreconditions(
  app: { score: string; scoreNumeric: number | null },
  cv: CV | null,
): string | null {
  if (app.scoreNumeric === null && !SCORE_CELL.test(app.score)) return TAILOR_ERRORS.notScored;
  if (!cv) return TAILOR_ERRORS.noCv;
  if (!Array.isArray(cv.experience) || cv.experience.length === 0) {
    return TAILOR_ERRORS.noExperience;
  }
  return null;
}

/**
 * The download's file name: "resume-acme-corp.pdf", or "resume.pdf" when the slug is empty.
 * Accented letters become plain ones, so "Müller" gives "muller", not "m-ller".
 */
export function cvPdfFilename(company: string): string {
  const slug = slugify(foldText(company));
  return slug ? `resume-${slug}.pdf` : "resume.pdf";
}

/**
 * The review's download button. Only a ready résumé's PDF matches its draft; in any other state
 * the stored PDF is the last one made, from before the draft changed.
 */
export function pdfDownloadLabel(status: string | null): string {
  return status === "ready" ? "Download PDF" : "Download last PDF";
}

/** The job row's download icon: its name and tooltip, by the same rule. */
export function rowPdfLabel(status: string | null): string {
  return status === "ready"
    ? "Download tailored résumé (PDF)"
    : "Download tailored résumé (last PDF)";
}

// ─── Review screen ────────────────────────────────────────────────────────────

/** How often the review asks for news while a draft or a PDF is being made. */
export const TAILOR_POLL_MS = 3000;

/** How long to wait after a 429 that has no usable `Retry-After`: the API's rate-limit window. */
const RETRY_FALLBACK_MS = 10_000;

/** Where a line sits in a draft. `entry` is the index in `draft.experience`, not a CV index. */
export type LineAt = { kind: "summary" } | { kind: "highlight"; entry: number; index: number };

/** The draft with one line's text replaced. Everything else, `draft` included, is untouched. */
export function setLineText(draft: TailoredCv, at: LineAt, text: string): TailoredCv {
  if (at.kind === "summary") return { ...draft, summary: { ...draft.summary, text } };
  return {
    ...draft,
    experience: draft.experience.map((entry, e) =>
      e === at.entry
        ? {
            ...entry,
            highlights: entry.highlights.map((line, i) =>
              i === at.index ? { ...line, text } : line,
            ),
          }
        : entry,
    ),
  };
}

/** True while a job is working on the résumé: the review keeps asking until it's done. */
export function shouldPoll(status: TailorViewStatus): boolean {
  return status === "drafting" || status === "rendering";
}

/** The Tailor button on a job's row, by the row's tailored-résumé status (null: none yet). */
export function tailorButtonLabel(status: string | null): string {
  if (status === null) return "Tailor my résumé";
  if (status === "drafting") return "Tailoring your résumé…";
  if (status === "rendering") return "Making your PDF…";
  return "Review tailored résumé";
}

/**
 * Whether saving `next` over a line now reading `current` would change nothing. The server
 * drops NUL characters and trims what it's sent, so this does too. Such a save isn't sent: a
 * save of a ready résumé makes it a draft again, to be approved again.
 */
export function isUnchangedText(current: string, next: string): boolean {
  return next === current || next.replaceAll("\u0000", "").trim() === current;
}

/**
 * Whether closing the review must ask first: an edit box is open (`editing` is its line's text
 * when it opened, and the box's text now) and holds a real change, which closing would lose.
 * A difference only in whitespace is no change.
 */
export function shouldConfirmClose(editing: { original: string; text: string } | null): boolean {
  if (editing === null) return false;
  const words = (s: string) => s.replace(/\s+/g, " ").trim();
  return words(editing.text) !== words(editing.original);
}

/**
 * The edit box's `maxLength`. Only the user's own words are capped (the server allows a longer
 * line from the CV), so a line that's already over the cap gets no `maxLength`: the box shows
 * the count, and the server's "keep each line under 500 characters" has the last word.
 */
export function editMaxLength(initial: string): number | undefined {
  return initial.length <= TAILOR_LINE_MAX_CHARS ? TAILOR_LINE_MAX_CHARS : undefined;
}

/** How long a 429 asks the user to wait, from its `Retry-After` seconds: 1 s to 60 s. */
export function retryAfterMs(header: string | null): number {
  const seconds = header === null || header.trim() === "" ? NaN : Number(header);
  if (!Number.isFinite(seconds)) return RETRY_FALLBACK_MS;
  return Math.min(Math.max(Math.ceil(seconds), 1), 60) * 1000;
}

export type BadgeTone = "neutral" | "blue" | "amber";

/** A line's flags as badges: "Reworded" neutral, "Your words" blue, "Put back: …" amber.
 *  Flags `describeFlag` doesn't name get no badge. */
export function lineBadges(flags: readonly string[]): Array<{ label: string; tone: BadgeTone }> {
  return flags.flatMap((flag) => {
    const label = describeFlag(flag);
    if (label === null) return [];
    const tone: BadgeTone =
      flag === "yours" ? "blue" : flag.startsWith("reverted:") ? "amber" : "neutral";
    return [{ label, tone }];
  });
}

/** What the review offers in each state. */
export interface ReviewActions {
  /** The lines can be edited and put back. */
  canEdit: boolean;
  /** "Approve and make PDF". Shown disabled while the CV has changed since the draft. */
  approve: boolean;
  /** "Tailor again": replaces the draft, after the user confirms. */
  tailorAgain: boolean;
  /** "Try again": the draft itself failed, so there's nothing to approve. */
  tryAgain: boolean;
  /** "Tailor my résumé": nothing has been tailored for this job yet. */
  start: boolean;
  /** "Download PDF", or "Download last PDF" when the résumé isn't ready (`pdfDownloadLabel`). */
  download: boolean;
}

/**
 * The actions for a view. Nothing can be changed while a job works on it (`drafting`,
 * `rendering`). A stored PDF downloads from every other state: an edit or a failed "Tailor
 * again" doesn't take away the PDF the user already made. A failed résumé with a draft failed
 * making its PDF, so it can be approved again.
 */
export function reviewActions(
  view: Pick<TailoredResumeView, "status" | "draft" | "hasPdf">,
): ReviewActions {
  const actions: ReviewActions = {
    canEdit: false,
    approve: false,
    tailorAgain: false,
    tryAgain: false,
    start: false,
    download: false,
  };
  const hasDraft = view.draft !== null;
  const download = view.hasPdf;
  switch (view.status) {
    case "none":
      return { ...actions, start: true };
    case "draft":
      return { ...actions, canEdit: hasDraft, approve: hasDraft, tailorAgain: true, download };
    case "ready":
      return { ...actions, canEdit: hasDraft, download, tailorAgain: true };
    case "failed":
      return hasDraft
        ? { ...actions, canEdit: true, approve: true, tailorAgain: true, download }
        : { ...actions, tryAgain: true, download };
    default:
      return actions;
  }
}
