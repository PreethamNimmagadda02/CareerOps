import { db } from "../../src/lib/db";
import { latestJobForTarget } from "../../src/lib/jobs";
import { downloadReport, newestReportNumbered, reportObjectKey } from "../../src/lib/minio";
import { reportText } from "../../src/lib/report-text";
import type { ReportPayload } from "./types";

/** Where one job's report stands. */
export type ReportView =
  | { state: "ready"; report: ReportPayload }
  /**
   * `none`: nobody asked for it yet. `no_text`: nothing is left to write it from. `failed`: the
   * last try didn't work.
   */
  | { state: "writing" | "failed" | "none" | "no_text" };

/** The report's file is named on the job's row, but can't be read. */
export class UnreadableReportError extends Error {
  override readonly name = "UnreadableReportError";
}

const reUrl = /^\*\*URL:\*\*\s*(https?:\/\/\S+)/m;
const reProvider = /^\*\*Provider:\*\*\s*(.+)$/m;
const reDate = /^\*\*Date:\*\*\s*(.+)$/m;
const reTitle = /^#\s*Evaluation:\s*(.+?)\s+[—-]\s+(.+)$/m;

/** What the top of a report's text says about it. */
function parseReportSummary(text: string) {
  const head = text.slice(0, 4000);
  const title = head.match(reTitle);
  return {
    url: head.match(reUrl)?.[1] ?? null,
    provider: head.match(reProvider)?.[1]?.trim() ?? null,
    date: head.match(reDate)?.[1]?.trim() ?? null,
    company: title?.[1]?.trim() ?? "",
    role: title?.[2]?.trim() ?? "",
  };
}

async function readReport(userId: string, reportName: string): Promise<ReportPayload> {
  const number = /^\d+/.exec(reportName)?.[0] ?? "";
  let name = reportName;
  let markdown = await downloadReport(userId, name);
  if (!markdown && number) {
    // Until 2026-12-31 a run that went past midnight (UTC) put one day in the file's name and the
    // day before in the row's. The number is the same.
    const other = await newestReportNumbered(userId, number);
    if (other && other !== name) {
      name = other;
      markdown = await downloadReport(userId, name);
    }
  }
  if (!markdown) throw new UnreadableReportError();
  const path = reportObjectKey(userId, name);
  return {
    number,
    path,
    absolutePath: `MinIO/${path}`,
    markdown,
    ...parseReportSummary(markdown),
  };
}

/**
 * The report of one of the user's jobs, or how far it is; null when they have no such job. Nothing
 * is stored for this: a report that is being written has a `report` job, the newest one tells.
 */
export async function readReportView(userId: string, id: string): Promise<ReportView | null> {
  const app = await db.application.findFirst({
    where: { id, userId },
    select: { reportName: true, scoredText: true, jdText: true, url: true },
  });
  if (!app) return null;
  if (app.reportName) return { state: "ready", report: await readReport(userId, app.reportName) };

  const job = await latestJobForTarget(userId, id, ["report"]);
  if (job?.status === "Queued" || job?.status === "Running") return { state: "writing" };
  if ((await reportText(app)) === null) return { state: "no_text" };
  return { state: job?.status === "Failed" || job?.status === "Canceled" ? "failed" : "none" };
}
