/**
 * Shared fixtures for the tailored-résumé tests (plan 05, Tasks 3–10).
 *
 * Neither "Led", "Built" nor "API" appears in CV_FIXTURE: the truth-rule tests depend on that.
 */
import type { CV } from "../../src/lib/cv-store.js";
import type { Profile } from "../../src/lib/profile-store.js";
import type { Line, TailoredCv } from "../../src/lib/tailor.js";

export const APP_ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";
export const USER_ID = "user-1";

export function line(text: string, source: string, flags: string[] = []): Line {
  return { text, source, flags };
}

export const CV_FIXTURE: CV = {
  summary: "Backend engineer with 6 years building payment systems in Python and PostgreSQL.",
  skills: [
    { category: "Languages", items: ["Python", "TypeScript", "SQL"] },
    { category: "Infrastructure", items: ["PostgreSQL", "Docker", "AWS"] },
  ],
  experience: [
    {
      company: "Initech",
      role: "Senior Software Engineer",
      location: "Austin, TX",
      period: "2021 – Present",
      highlights: [
        "Ran a team of 4 engineers rebuilding the billing service in Python",
        "Cut payment failures by 30% by adding retries and idempotency keys",
        "Made internal dashboards for the finance team",
      ],
    },
    {
      company: "Globex",
      role: "Software Engineer",
      location: "Remote",
      period: "2018 – 2021",
      highlights: [
        "Migrated 12 services from a monolith to Docker containers on AWS",
        "Wrote PostgreSQL queries that cut report time from 9 minutes to 40 seconds",
      ],
    },
  ],
  updatedAt: "2026-12-01T00:00:00.000Z",
};

export const PROFILE_FIXTURE: Profile = {
  candidate: {
    full_name: "Jane Doe",
    email: "jane@example.com",
    phone: "",
    location: "Austin, TX",
    linkedin: "https://www.linkedin.com/in/janedoe/",
    portfolio_url: "",
    github: "",
  },
  target_roles: { primary: [], archetypes: [] },
  narrative: { headline: "", exit_story: "", superpowers: [], proof_points: [] },
  compensation: { target_range: "", currency: "", minimum: "", location_flexibility: "" },
  location: { country: "United States", city: "", timezone: "", visa_status: "" },
};

/** A draft that already passes verification against CV_FIXTURE: "a saved draft" in later tasks. */
export const VERIFIED: TailoredCv = {
  summary: line("Backend engineer with 6 years building payment systems in Python.", "summary", [
    "rewritten",
  ]),
  experience: [
    {
      source: 0,
      highlights: [
        line(CV_FIXTURE.experience[0].highlights[1], "experience[0].highlights[1]"),
        line(CV_FIXTURE.experience[0].highlights[0], "experience[0].highlights[0]"),
      ],
    },
    {
      source: 1,
      highlights: [line(CV_FIXTURE.experience[1].highlights[0], "experience[1].highlights[0]")],
    },
  ],
  skills: ["Python", "PostgreSQL", "AWS"],
};
