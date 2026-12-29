/**
 * Text for a referral request the user copies and sends themselves. Pure, so
 * the template and the copy rules are testable apart from the dashboard.
 */
import type { ScoreDimensionView } from "./types";

/** Left in the draft for the user to replace with their own reason to fit. */
export const REFERRAL_FIT_PLACEHOLDER = "[One line on why you're a fit, in your own words]";

/** Every placeholder that must be replaced before the draft can be copied. */
export const REFERRAL_PLACEHOLDERS = ["[Name]", REFERRAL_FIT_PLACEHOLDER, "[Your name]"] as const;

/** Stand-in sign-off used when the sender's name is unknown. */
const UNKNOWN_SENDER = "[Your name]";

/** Dimensions must score at least this to be suggested as a reason. */
const HINT_MIN_SCORE = 4;
/** How many reasons to suggest. */
const HINT_LIMIT = 2;

/**
 * Builds the referral request text for a company and role. The sender's name
 * is trimmed; a blank or missing name leaves `[Your name]` for the user to fill.
 */
export function buildReferralDraft(o: {
  company: string;
  role: string;
  senderName: string | null;
}): string {
  const sender = o.senderName?.trim() || UNKNOWN_SENDER;
  return [
    "Hi [Name],",
    "",
    `I'm applying for the ${o.role} role at ${o.company} and wanted to ask whether you'd be open to referring me, or pointing me to the right person on the team.`,
    "",
    REFERRAL_FIT_PLACEHOLDER,
    "",
    "Happy to send my résumé or answer any questions. Thanks for considering it!",
    "",
    sender,
  ].join("\n");
}

/**
 * True when the text has something to copy and no placeholder is left in it.
 */
export function canCopyReferral(text: string): boolean {
  if (text.trim() === "") return false;
  return !REFERRAL_PLACEHOLDERS.some((placeholder) => text.includes(placeholder));
}

/**
 * Up to two trimmed report reasons for dimensions scoring at least 4, strongest
 * first. Ties keep the report's order. Dimensions without a reason are skipped, and
 * so is the pay: it says what the user wants to earn, which is no reason to refer them.
 */
export function referralHints(dimensions: ScoreDimensionView[] | undefined): string[] {
  if (!dimensions) return [];
  return dimensions
    .filter((d) => d.key !== "pay")
    .map((d) => ({ score: d.score, reason: (d.reason ?? "").trim() }))
    .filter((d) => d.score >= HINT_MIN_SCORE && d.reason !== "")
    .sort((a, b) => b.score - a.score)
    .slice(0, HINT_LIMIT)
    .map((d) => d.reason);
}
