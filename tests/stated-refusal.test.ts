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
    "Must be eligible to obtain and maintain an active U.S. Secret security clearance.",
    "Must be able to obtain and hold a U.S. Top Secret security clearance.",
    "Eligible to obtain and maintain an active U.S.Top Secret security clearance",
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
    // For the employer's government work only.
    "For USG: An active U.S. security clearance is required",
    "We hire regardless of citizenship status.",
    // Leaves a way in.
    "Must be a U.S. person or otherwise eligible for an export license.",
    "You must be a U.S. citizen or otherwise authorized to work in the country.",
    "We build tools for engineers.",
    "",
  ])("leaves the job in for: %s", (sentence) => {
    expect(statedRefusal(sentence)).toBeNull();
  });

  it.each([
    "Preferred Qualifications",
    "Nice to have:",
    "What We Value",
    "**What sets you apart**",
  ])("leaves the job in for a clearance only wished for, under the heading %s", (heading) => {
    const wished = `Requirements\n- Python\n${heading}\n- Go\n- Active U.S. Secret clearance`;
    expect(statedRefusal(wished)).toBeNull();
  });

  it("still reads what a sentence under such a heading requires", () => {
    for (const required of [
      "Must hold an active U.S. Secret clearance.",
      "Acme cannot provide sponsorship for this role.",
    ]) {
      expect(statedRefusal(`Preferred Qualifications\n- Go\n${required}`)).toBe(required);
    }
  });

  it("reads a clearance under a heading of requirements that follows the wishes", () => {
    const text = "Nice to have\n- Go\nRequirements\n- Active U.S. Secret clearance";
    expect(statedRefusal(text)).toBe("- Active U.S. Secret clearance");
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
    ["You must be a U.S. citizen to apply.", "", "Remote"],
    ["Must be able to obtain a US security clearance.", "", ""],
  ])(
    "a job that names no country and says %j needs the right to work in the US",
    (text, title, location) => {
      expect(refusalFacts(text, title, location)?.workAuthorization).toEqual({
        value: ["United States"],
        quote: text,
      });
    },
  );

  it("keeps US wording out of it when the job is in a named country", () => {
    const text = "You must be a U.S. citizen to apply.";
    expect(refusalFacts(text, "", "Bengaluru, India")?.workAuthorization.value).toEqual([]);
    expect(refusalFacts("No visa sponsorship.", "", "Remote")?.workAuthorization.value).toEqual([]);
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
