/**
 * The `tailor` and `render-cv` worker runs, for one job (an application).
 *
 * `runTailor` asks the model for a tailored draft, checks every line against the CV with
 * `verifyTailoredCv`, and saves what passes. `runRenderCv` turns an approved draft into a stored
 * PDF. Each ends in `{ ok: true }` or in a plain error from `TAILOR_ERRORS`, which it also writes
 * to the row unless the row has moved on.
 *
 * No I/O here: the stores, the database, the browser, object storage and the AI come in through
 * `deps` and are imported as types only. The CLIs (src/cli/tailor.ts, src/cli/render-cv.ts) wire
 * the real ones.
 *
 * Logs carry ids, counts and error names, never the CV, the profile, the job description or the
 * model's reply: the worker copies every line to its own stdout, which reaches CloudWatch.
 */
import type { TailoredResume } from "@prisma/client";

import { jobPaperFormat, renderCvHtml } from "./cv-render.js";
import type { CV } from "./cv-store.js";
import type { PdfFormat } from "./pdf.js";
import type { Profile } from "./profile-store.js";
import {
  coerceTailoredCv,
  isDraftStale,
  readStoredDraft,
  TAILOR_ERRORS,
  verifyTailoredCv,
  type TailoredCv,
} from "./tailor.js";
import { buildTailorPrompt, extractReportSection, parseTailoredJson } from "./tailor-prompt.js";
import type { OwnedApplication } from "./tailored-resume-store.js";
import { profileCountry } from "./user-locale.js";

export type RunOutcome = { ok: true } | { ok: false; error: string };

export interface TailorDeps {
  loadApplication(userId: string, applicationId: string): Promise<OwnedApplication | null>;
  loadCv(userId: string): Promise<CV | null>;
  /** The job's description, capped in length, or null when it can't be read. */
  loadJobDescription(app: OwnedApplication): Promise<string | null>;
  loadReport(userId: string, reportName: string): Promise<string | null>;
  askModel(prompt: string): Promise<string>;
  /** False when the row was no longer `drafting`. */
  saveDraft(userId: string, applicationId: string, draft: TailoredCv): Promise<boolean>;
  markFailed(userId: string, applicationId: string, error: string): Promise<void>;
  log(line: string): void;
}

export interface RenderDeps {
  loadTailoredResume(
    userId: string,
    applicationId: string,
  ): Promise<Pick<TailoredResume, "status" | "draft" | "createdAt"> | null>;
  loadCv(userId: string): Promise<CV | null>;
  loadProfile(userId: string): Promise<Profile | null>;
  /** The job's location as tracked; optional, and a failure falls back to the user's paper. */
  loadJobLocation?(userId: string, applicationId: string): Promise<string | null>;
  makePdf(html: string, format: PdfFormat): Promise<Buffer>;
  /** Stores the PDF and returns its key. */
  uploadPdf(userId: string, applicationId: string, pdf: Buffer): Promise<string>;
  /** False when the row was no longer `rendering`. */
  markReady(userId: string, applicationId: string, pdfKey: string): Promise<boolean>;
  markFailed(userId: string, applicationId: string, error: string): Promise<void>;
  log(line: string): void;
}

const FENCE = "`".repeat(3);

/** How many times the model is asked for a draft when its reply can't be read. */
const MAX_ASKS = 2;

/** What a log may say about an error: its class, never its message (which can quote data). */
const errorName = (err: unknown): string => (err instanceof Error ? err.name : "unknown");

const yesNo = (value: boolean): string => (value ? "yes" : "no");

/**
 * Facts about a reply that couldn't be read, never its text: the reply is built from the CV.
 * "Ends with }" is read inside a closing fence, so a reply cut off mid-object says "no".
 */
function describeUnreadableReply(raw: string): string {
  const text = raw.trim();
  const fenced = text.startsWith(FENCE);
  const body =
    fenced && text.length > FENCE.length && text.endsWith(FENCE)
      ? text.slice(0, -FENCE.length).trimEnd()
      : text;
  return `AI reply couldn't be read (${raw.length} chars, fenced: ${yesNo(fenced)}, ends with "}": ${yesNo(body.endsWith("}"))})`;
}

/** How many lines the check kept reworded, and how many it put back to the CV's words. */
function countChanges(draft: TailoredCv): { reworded: number; putBack: number } {
  const lines = [draft.summary, ...draft.experience.flatMap((entry) => entry.highlights)];
  return {
    reworded: lines.filter((line) => line.flags.includes("rewritten")).length,
    putBack: lines.filter((line) => line.flags.some((flag) => flag.startsWith("reverted:"))).length,
  };
}

/** `fail(error)`: write the error to the row, then end the run with it. A failed write is
 *  logged and doesn't change the outcome. */
function failWith(
  userId: string,
  applicationId: string,
  deps: Pick<TailorDeps, "markFailed" | "log">,
): (error: string) => Promise<RunOutcome> {
  return async (error) => {
    try {
      await deps.markFailed(userId, applicationId, error);
    } catch (err) {
      deps.log(
        `⚠️  Couldn't mark the résumé failed for user ${userId}, application ${applicationId}: ${errorName(err)}`,
      );
    }
    return { ok: false, error };
  };
}

/**
 * Draft a tailored résumé for one job: ask the model, verify every line against the CV and
 * save the result as the row's draft (`drafting` → `draft`). A reply that can't be read is asked
 * for once more: the same prompt usually gets a good one. Any other failure, or a second such
 * reply, fails the row with a plain error. If the row moved on meanwhile (the user tried again),
 * nothing is saved and the row is left alone.
 */
export async function runTailor(
  userId: string,
  applicationId: string,
  deps: TailorDeps,
): Promise<RunOutcome> {
  const where = `user ${userId}, application ${applicationId}`;
  const fail = failWith(userId, applicationId, deps);

  try {
    const app = await deps.loadApplication(userId, applicationId);
    if (!app) return await fail(TAILOR_ERRORS.noApplication);

    const cv = await deps.loadCv(userId);
    if (!cv) return await fail(TAILOR_ERRORS.noCv);
    if (!Array.isArray(cv.experience) || cv.experience.length === 0) {
      return await fail(TAILOR_ERRORS.noExperience);
    }

    const jdText = await deps.loadJobDescription(app);
    if (!jdText?.trim()) return await fail(TAILOR_ERRORS.noJobDescription);

    // Section E of the fit report is advice, not a requirement: tailor without it if need be.
    let sectionE = "";
    if (app.reportName) {
      try {
        const report = await deps.loadReport(userId, app.reportName);
        if (report) sectionE = extractReportSection(report, "E");
      } catch (err) {
        deps.log(`⚠️  Couldn't read the fit report for ${where}: ${errorName(err)}`);
      }
    }

    const prompt = buildTailorPrompt({
      cv,
      jdText,
      sectionE,
      company: app.company,
      role: app.role,
    });
    let draft: TailoredCv | null = null;
    for (let ask = 1; ask <= MAX_ASKS && draft === null; ask += 1) {
      if (ask > 1) deps.log("Asking the AI once more.");
      let raw: string;
      try {
        raw = await deps.askModel(prompt);
      } catch (err) {
        deps.log(`⚠️  The AI call failed for ${where}: ${errorName(err)}`);
        return await fail(TAILOR_ERRORS.aiFailed);
      }
      const parsed = parseTailoredJson(raw);
      draft = parsed.ok ? coerceTailoredCv(parsed.value) : null;
      if (draft === null) deps.log(describeUnreadableReply(raw));
    }
    if (draft === null) return await fail(TAILOR_ERRORS.unreadable);

    const verified = verifyTailoredCv(draft, cv);
    const { reworded, putBack } = countChanges(verified);
    deps.log(`Reworded ${reworded} line${reworded === 1 ? "" : "s"}; put back ${putBack}`);

    if (!(await deps.saveDraft(userId, applicationId, verified))) {
      deps.log(
        "The résumé for this job changed while it was being tailored, so this draft wasn't saved.",
      );
      return { ok: false, error: TAILOR_ERRORS.unknown };
    }
    return { ok: true };
  } catch (err) {
    deps.log(`⚠️  Tailoring failed for ${where}: ${errorName(err)}`);
    return fail(TAILOR_ERRORS.unknown);
  }
}

/**
 * Turn an approved draft into a stored PDF (`rendering` → `ready`), on the paper of the job's
 * country (else the user's). Every line is checked against the CV once more, for the PDF only:
 * the stored draft keeps its badges. A row that isn't `rendering` is left alone. If the row moved
 * on while the PDF was made (the user edited or tried again), the run doesn't report success and
 * doesn't fail the row; the PDF it stored stays at its key, where the next render overwrites it.
 */
export async function runRenderCv(
  userId: string,
  applicationId: string,
  deps: RenderDeps,
): Promise<RunOutcome> {
  const where = `user ${userId}, application ${applicationId}`;
  const fail = failWith(userId, applicationId, deps);

  try {
    const row = await deps.loadTailoredResume(userId, applicationId);
    if (!row || row.status !== "rendering") {
      deps.log(`No PDF to make: the résumé is ${row ? `"${row.status}"` : "missing"}.`);
      return { ok: false, error: TAILOR_ERRORS.noDraft };
    }

    const draft = readStoredDraft(row.draft);
    if (!draft) return await fail(TAILOR_ERRORS.noDraft);

    const cv = await deps.loadCv(userId);
    if (!cv) return await fail(TAILOR_ERRORS.noCv);
    const profile = await deps.loadProfile(userId);
    // The PDF's header is the profile's name: without one, ask for it (the copy says so).
    if (!profile?.candidate?.full_name?.trim()) return await fail(TAILOR_ERRORS.noProfile);

    if (isDraftStale(cv.updatedAt, row.createdAt)) return await fail(TAILOR_ERRORS.cvChanged);

    // Lines the user typed (`yours`) pass; every other line is re-checked. Never saved back.
    const final = verifyTailoredCv(draft, cv);

    // The paper follows the job's country; the user's country decides when the job doesn't.
    let jobLocation: string | null = null;
    if (deps.loadJobLocation) {
      try {
        jobLocation = await deps.loadJobLocation(userId, applicationId);
      } catch (err) {
        deps.log(`⚠️  Couldn't read the job's location for ${where}: ${errorName(err)}`);
      }
    }
    const paper = jobPaperFormat(jobLocation, profileCountry(profile));
    const html = renderCvHtml(final, cv, profile, undefined, paper);

    let pdf: Buffer;
    try {
      pdf = await deps.makePdf(html, paper);
    } catch (err) {
      deps.log(`⚠️  Printing the PDF failed for ${where}: ${errorName(err)}`);
      return await fail(TAILOR_ERRORS.pdfFailed);
    }

    let pdfKey: string;
    try {
      pdfKey = await deps.uploadPdf(userId, applicationId, pdf);
    } catch (err) {
      deps.log(`⚠️  Storing the PDF failed for ${where}: ${errorName(err)}`);
      return await fail(TAILOR_ERRORS.saveFailed);
    }

    if (!(await deps.markReady(userId, applicationId, pdfKey))) {
      deps.log(
        "The résumé for this job changed while its PDF was being made, so it wasn't marked ready.",
      );
      return { ok: false, error: TAILOR_ERRORS.unknown };
    }
    return { ok: true };
  } catch (err) {
    deps.log(`⚠️  Making the PDF failed for ${where}: ${errorName(err)}`);
    return fail(TAILOR_ERRORS.unknown);
  }
}
