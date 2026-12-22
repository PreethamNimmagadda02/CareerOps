/**
 * What the dashboard shows of a tailored résumé, built from the stored row and the user's CV.
 *
 * Pure: the review modal (a client component) imports this module, so Prisma and the stores
 * are imported as types only. `src/lib/tailor.ts` and `src/lib/text.ts` are pure.
 */
import type { TailoredResume } from "@prisma/client";

import type { CV } from "../../src/lib/cv-store";
import {
  isDraftStale,
  readStoredDraft,
  resolveSource,
  TAILOR_ERRORS,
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
    // The PDF route serves only a ready row's PDF. After an edit the row is a draft again and
    // keeps its old key, but that PDF no longer matches the draft.
    hasPdf: status === "ready" && row.pdfKey !== null,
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

/** The download's file name: "resume-acme-corp.pdf", or "resume.pdf" when the slug is empty. */
export function cvPdfFilename(company: string): string {
  const slug = slugify(company);
  return slug ? `resume-${slug}.pdf` : "resume.pdf";
}
