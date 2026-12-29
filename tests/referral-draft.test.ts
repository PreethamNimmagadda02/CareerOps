import { describe, expect, it } from "vitest";

import {
  buildReferralDraft,
  canCopyReferral,
  REFERRAL_FIT_PLACEHOLDER,
  referralHints,
} from "../web/lib/referral-draft.ts";
import type { ScoreDimensionView } from "../web/lib/types.ts";

const dim = (key: string, score: number, reason?: string): ScoreDimensionView => ({
  key,
  label: key,
  weight: 0.25,
  score,
  reason,
});

describe("buildReferralDraft", () => {
  it("fills in the company, role and the sender's name", () => {
    const draft = buildReferralDraft({
      company: "Acme",
      role: "Data Engineer",
      senderName: "  Priya  ",
    });
    expect(draft).toBe(
      [
        "Hi [Name],",
        "",
        "I'm applying for the Data Engineer role at Acme and wanted to ask whether you'd be open to referring me, or pointing me to the right person on the team.",
        "",
        "[One line on why you're a fit, in your own words]",
        "",
        "Happy to send my résumé or answer any questions. Thanks for considering it!",
        "",
        "Priya",
      ].join("\n"),
    );
  });

  it("keeps a name placeholder when the sender's name is unknown", () => {
    const draft = buildReferralDraft({ company: "Acme", role: "Analyst", senderName: "   " });
    expect(draft.endsWith("\n\n[Your name]")).toBe(true);
    const missing = buildReferralDraft({ company: "Acme", role: "Analyst", senderName: null });
    expect(missing.endsWith("\n\n[Your name]")).toBe(true);
  });
});

describe("canCopyReferral", () => {
  it("can't be copied until every placeholder is replaced", () => {
    // senderName null, so all three placeholders are present in the raw draft.
    const raw = buildReferralDraft({ company: "Acme", role: "Analyst", senderName: null });
    expect(canCopyReferral(raw)).toBe(false);

    // Only [Name] replaced: the fit placeholder and [Your name] still block copying.
    expect(canCopyReferral(raw.replace("[Name]", "Sam"))).toBe(false);

    // Each placeholder left on its own must block copying.
    const onlyNameLeft = raw
      .replace(REFERRAL_FIT_PLACEHOLDER, "I ship dashboards.")
      .replace("[Your name]", "Priya");
    expect(canCopyReferral(onlyNameLeft)).toBe(false);

    const onlyFitLeft = raw.replace("[Name]", "Sam").replace("[Your name]", "Priya");
    expect(canCopyReferral(onlyFitLeft)).toBe(false);

    const onlySenderLeft = raw
      .replace("[Name]", "Sam")
      .replace(REFERRAL_FIT_PLACEHOLDER, "I ship dashboards.");
    expect(canCopyReferral(onlySenderLeft)).toBe(false);

    const allReplaced = raw
      .replace("[Name]", "Sam")
      .replace(REFERRAL_FIT_PLACEHOLDER, "I ship dashboards.")
      .replace("[Your name]", "Priya");
    expect(canCopyReferral(allReplaced)).toBe(true);

    expect(canCopyReferral("   ")).toBe(false);
  });
});

describe("referralHints", () => {
  it("suggests the two strongest report reasons, strongest first", () => {
    const hints = referralHints([
      dim("a", 5, "Strong SQL"),
      dim("b", 3, "Some Python"),
      dim("c", 4, "  Good stakeholder work  "),
      dim("d", 4.5, "Leads small teams"),
    ]);
    expect(hints).toEqual(["Strong SQL", "Leads small teams"]);
  });

  it("never suggests telling a colleague about the pay", () => {
    const rated = [dim("pay", 5, "Posted at $150,000"), dim("a", 4, "Strong SQL")];
    expect(referralHints(rated)).toEqual(["Strong SQL"]);
  });

  it("returns nothing when there are no dimensions", () => {
    expect(referralHints(undefined)).toEqual([]);
    expect(referralHints([])).toEqual([]);
  });
});
