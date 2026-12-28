import { describe, expect, it } from "vitest";

import { refusalFacts, statedRefusal } from "../src/lib/stated-refusal.js";

describe("statedRefusal", () => {
  it.each([
    "We are unable to sponsor visas for this role.",
    "This position does not offer visa sponsorship.",
    "No visa sponsorship.",
    "Sponsorship is not available for this position.",
    "Applicants must be authorized to work in the US without the need for sponsorship.",
    "U.S. citizenship is required.",
    "You must be a U.S. citizen to apply.",
    "Must be able to obtain a US security clearance.",
    "We won’t be able to sponsor work permits.",
  ])("reads: %s", (sentence) => {
    expect(statedRefusal(`About the job.\n${sentence}\nWe build tools.`)).toBe(sentence);
  });

  it.each([
    // Asked, not said.
    "Will you now or in the future require sponsorship?",
    "Do you need visa sponsorship to work here?",
    // Some jobs, some people, some day.
    "We may not be able to sponsor every candidate.",
    "Sponsorship is not available for certain roles.",
    // Another kind of sponsor.
    "You will not be the project sponsor.",
    // Wished for, or about equal treatment.
    "An active US security clearance is a plus.",
    "We hire regardless of citizenship status.",
    // Leaves a way in.
    "Must be a U.S. person or otherwise eligible for an export license.",
    "You must be a U.S. citizen or otherwise authorized to work in the country.",
    "We build tools for engineers.",
    "",
  ])("leaves the job in for: %s", (sentence) => {
    expect(statedRefusal(sentence)).toBeNull();
  });

  it("leaves one that also sponsors to scoring", () => {
    expect(
      statedRefusal("We do sponsor visas!\nWe are unable to sponsor visas for contractors."),
    ).toBeNull();
  });
});

describe("refusalFacts", () => {
  it("says no sponsorship, with the words that say so, and nothing else", () => {
    expect(refusalFacts("No visa sponsorship.")).toMatchObject({
      sponsorship: { value: "no", quote: "No visa sponsorship." },
      workAuthorization: { value: [] },
      minYears: { value: null },
      languages: { value: [] },
    });
    expect(refusalFacts("We build tools.")).toBeNull();
  });

  it.each([
    "Software Engineer, Data - Top Secret Clearance (Starlink)",
    "Forward Deployed Software Engineer (Active Clearance)",
    "Mission Systems Software Engineer, Clearance Eligible",
    "Staff Software Engineer (TS/SCI)",
  ])("reads a clearance in the title: %s", (title) => {
    expect(refusalFacts("", title)?.sponsorship).toEqual({ value: "no", quote: title });
  });

  it.each(["Customs Clearance Agent", "Clearance Buyer", "Secretary", "Security Engineer"])(
    "%s asks for none",
    (title) => {
      expect(refusalFacts("", title)).toBeNull();
    },
  );
});
