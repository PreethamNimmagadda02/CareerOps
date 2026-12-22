/**
 * Server-only. The eligibility lines the dashboard shows with each job: stored
 * facts judged against the candidate's profile as it is now, plus their company's
 * USCIS history. This pulls in the profile store and the database, so a client
 * component must never import it.
 */

import {
  eligibilityContext,
  judgeEligibility,
  readEligibilityFacts,
  type EligibilityContext,
} from "../../src/lib/eligibility";
import { getProfile, type Profile } from "../../src/lib/profile-store";
import { sponsorHistoryLine, type SponsorHistory } from "../../src/lib/sponsorship";
import type { EligibilityView } from "./types";

/**
 * What to show for one job. The stored facts are judged against `ctx` on every
 * read, so a changed visa status or country shows without re-scoring. The USCIS
 * line is added only for a candidate who needs sponsorship. Null when there are
 * no valid facts and no line to show.
 */
export function toEligibilityView(
  stored: unknown,
  ctx: EligibilityContext,
  sponsor: SponsorHistory | null,
): EligibilityView | null {
  const sponsorHistory = sponsor && ctx.need === "needs" ? sponsorHistoryLine(sponsor) : null;
  const facts = readEligibilityFacts(stored);
  if (!facts) {
    return sponsorHistory === null ? null : { status: null, reasons: [], sponsorHistory };
  }
  const { status, reasons } = judgeEligibility(facts, ctx);
  return {
    status,
    reasons: reasons.map(({ level, text, quote }) => ({ level, text, quote })),
    sponsorHistory,
  };
}

/**
 * The candidate's sponsorship need and country, read from their profile. When the
 * profile can't be read the job list still loads, judged as an unknown need with
 * no USCIS line; the failure is logged.
 */
export async function loadEligibilityContext(
  userId: string,
  read: (userId: string) => Promise<Profile | null> = getProfile,
): Promise<EligibilityContext> {
  try {
    return eligibilityContext(await read(userId));
  } catch (err) {
    console.error(
      `[eligibility] could not read the profile for user ${userId}:`,
      err instanceof Error ? err.message : "unknown error",
    );
    return { need: "unknown", country: "" };
  }
}
