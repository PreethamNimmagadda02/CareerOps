import type { BoardType, Company, ScanResult } from "../../types.js";
import { ashby } from "./ashby.js";
import { fetchGreenhouseJobs, greenhouse } from "./greenhouse.js";
import { HttpError } from "./http.js";
import { lever } from "./lever.js";
import { personio } from "./personio.js";
import { recruitee } from "./recruitee.js";
import { smartrecruiters } from "./smartrecruiters.js";
import type { BoardJobs, JobSource } from "./types.js";
import { workable } from "./workable.js";
import { workday } from "./workday.js";

export type { BoardJobs, JobSource } from "./types.js";

/** Order is discovery order: ashby, lever, greenhouse, smartrecruiters, workable, recruitee, personio, workday, then the boards later tasks add. */
export const SOURCES: readonly JobSource[] = [
  ashby,
  lever,
  greenhouse,
  smartrecruiters,
  workable,
  recruitee,
  personio,
  workday,
];

/** The board a careers or job URL belongs to, and its key; null when it isn't a known board. */
export function boardFor(url: string | undefined): { source: JobSource; slug: string } | null {
  for (const source of SOURCES) {
    const slug = source.slugFrom(url);
    if (slug !== null) return { source, slug };
  }
  return null;
}

/** Run one read and turn its outcome into a ScanResult. Never throws; the error is never empty. */
async function settle(
  company: Company,
  method: BoardType,
  read: () => Promise<BoardJobs>,
): Promise<ScanResult> {
  try {
    const { jobs, complete } = await read();
    // Absent means read in full; only a partial read says so.
    return complete
      ? { company, method, jobs, error: "" }
      : { company, method, jobs, error: "", complete: false };
  } catch (err) {
    // An error is never empty: an empty one would read as a full read of no jobs, and put the
    // company on the retire list.
    const message = err instanceof Error ? err.message : String(err);
    return {
      company,
      method,
      jobs: [],
      error: message || "board read failed",
      ...(err instanceof HttpError && { status: err.status }),
    };
  }
}

/**
 * Read a board through its adapter. Never throws: an adapter error becomes
 * { method: source.id, jobs: [], error: message }. Sets complete: false only for a partial read.
 */
export function readBoard(company: Company, source: JobSource, slug: string): Promise<ScanResult> {
  return settle(company, source.id, () => source.fetchJobs(slug, company));
}

/** Read a company's explicit API URL (Greenhouse-style). It wins over the careers URL. */
export function readGreenhouseApi(company: Company, apiUrl: string): Promise<ScanResult> {
  return settle(company, "greenhouse", () => fetchGreenhouseJobs(apiUrl, company));
}
