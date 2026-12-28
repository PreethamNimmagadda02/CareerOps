import { AppStatus } from "@prisma/client";

/** Shared domain types for the CareerOps pipeline. */

/** A scan target stored in the Postgres `Portal` table. */
export interface Company {
  name: string;
  careers_url?: string;
  /** Explicit API endpoint (Greenhouse-style) when auto-detection is not possible. */
  api?: string;
  /** When the string "false", the company is skipped. */
  enabled?: string;
  [key: string]: string | undefined;
}

/** A single job posting discovered during a scan. */
export interface Job {
  company: string;
  title: string;
  url: string;
  location: string;
  source: string;
  /** The employer's own publish date from the job-board API, when it has one. */
  postedAt?: Date | null;
  /** The job's description, from a board whose job list has it. */
  description?: string;
}

/** A job-board type read through its public job API. */
export type BoardType =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "smartrecruiters"
  | "workable"
  | "recruitee"
  | "personio"
  | "workday";

/** Result of scanning a single company. */
export interface ScanResult {
  company: Company;
  method: BoardType | "browser" | "unsupported";
  jobs: Job[];
  error: string;
  /** false when the board had more jobs than one scan reads; such a read never proves a posting is gone. Absent = read in full. */
  complete?: boolean;
}

export interface EngineeringMatch {
  engineering: boolean;
  excluded: boolean;
}

export interface LocationMatch {
  eligible: boolean;
  /** Matched one of the user's preferred locations. */
  preferred: boolean;
  remote: boolean;
}

/** An evaluated/relevant job carrying its match metadata. */
export interface RelevantJob extends Job {
  engineeringMatch?: EngineeringMatch;
  locationMatch?: LocationMatch;
}

/** The JSON summary written to the scan-results temp file. */
export interface ScanSummary {
  scannedAt: string;
  enabledCompanies: number;
  structuredCompanies: number;
  unsupportedCompanies: string[];
  browserFallbackCompanies: number;
  successfulCompanies: number;
  structuredFailures: FailureInfo[];
  browserFailures: FailureInfo[];
  failedCompanies: FailureInfo[];
  totalJobs: number;
  engineeringRelevant: number;
  relevantNew: number;
  relevantDuplicates: number;
  skippedTitle: number;
  skippedNonEngineering: number;
  skippedLocation: number;
  relevant: RelevantJob[];
  shortlist: RelevantJob[];
}

export interface FailureInfo {
  company: string;
  method: string;
  error: string;
}

/** An application row from the Postgres `Application` table. */
export interface ApplicationRow {
  /** UUID primary key (`Application.id`). */
  num: string;
  date: string;
  company: string;
  role: string;
  score: string;
  status: AppStatus;
  pdf: string;
  reportName: string;
  reportUrl: string | null;
  url: string | null;
  /** Job description the candidate pasted; scoring uses it instead of the link. */
  jdText?: string | null;
  /** Why the page couldn't be read when it was last scored; cleared once scored or pasted. */
  jdError?: string | null;
  /** Where the job is, as the posting or the user wrote it; eligibility is judged there. */
  location?: string | null;
  /** The stored `otherPlaces` column, as it is: the other places the job is open in. */
  otherPlaces?: unknown;
}

/** A resolved LLM provider configuration. */
export interface ProviderConfig {
  baseURL: string;
  defaultModel: string;
  authEnvVar: string;
}
