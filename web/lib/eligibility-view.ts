/**
 * Server-only. The eligibility lines the dashboard shows with each job: stored
 * facts judged against the candidate's profile as it is now, plus their company's
 * USCIS history. This pulls in the profile store and the database, so a client
 * component must never import it.
 */

import {
  eligibilityContext,
  jobNeed,
  judgeEligibility,
  needsCvLanguages,
  readEligibilityFacts,
  unknownEligibilityContext,
  type CvLanguages,
  type EligibilityContext,
} from "../../src/lib/eligibility";
import { getCV } from "../../src/lib/cv-store";
import { getProfile, type Profile } from "../../src/lib/profile-store";
import { sponsorHistoryLine, type SponsorHistory } from "../../src/lib/sponsorship";
import type { EligibilityView } from "./types";

/**
 * What to show for one job. The stored facts are judged against `ctx` where the
 * job is (`jobLocation`) on every read, so a changed profile shows without
 * re-scoring. The sponsor line is added only when the candidate needs a sponsor
 * for this job. Null when there are no valid facts and no line to show.
 */
export function toEligibilityView(
  stored: unknown,
  ctx: EligibilityContext,
  jobLocation: string | null,
  sponsor: SponsorHistory | null,
): EligibilityView | null {
  const facts = readEligibilityFacts(stored);
  const needsSponsor = jobNeed(facts, ctx, jobLocation).need === "needs";
  const sponsorHistory = sponsor && needsSponsor ? sponsorHistoryLine(sponsor) : null;
  if (!facts) {
    return sponsorHistory === null ? null : { status: null, reasons: [], sponsorHistory };
  }
  const { status, reasons } = judgeEligibility(facts, ctx, jobLocation);
  return {
    status,
    reasons: reasons.map(({ level, text, quote }) => ({ level, text, quote })),
    sponsorHistory,
  };
}

/** The CV, for the languages in it; null when it can't be read, which is logged. */
async function readCvLanguages(userId: string): Promise<CvLanguages | null> {
  try {
    return await getCV(userId);
  } catch (err) {
    console.error(
      `[eligibility] could not read the CV for user ${userId}:`,
      err instanceof Error ? err.message : "unknown error",
    );
    return null;
  }
}

/**
 * Where the candidate can work, where they live and what they speak, read from their
 * profile, and from their CV only when the profile lists no languages. When the
 * profile can't be read the job list still loads, judged with a context that
 * knows nothing, so nothing blocks and no sponsor line shows; the failure is logged.
 */
export async function loadEligibilityContext(
  userId: string,
  read: (userId: string) => Promise<Profile | null> = getProfile,
): Promise<EligibilityContext> {
  try {
    const profile = await read(userId);
    const cv = profile && needsCvLanguages(profile) ? await readCvLanguages(userId) : null;
    return eligibilityContext(profile, cv);
  } catch (err) {
    console.error(
      `[eligibility] could not read the profile for user ${userId}:`,
      err instanceof Error ? err.message : "unknown error",
    );
    return unknownEligibilityContext();
  }
}
