import { describe, expect, it } from "vitest";

import { normalizeExtraction } from "../web/lib/resume-extract.ts";
import { hasDetails, mergeResume, readResumeMode } from "../web/lib/resume-merge.ts";

/** What is saved: someone's profile and CV, with preferences they set and two empty sections. */
const SAVED = {
  profile: {
    candidate: {
      full_name: "Asha Rao",
      email: "asha@example.com",
      phone: "+91 90000 00000",
      location: "Pune, India",
      linkedin: "https://linkedin.com/in/asha",
      portfolio_url: "",
      languages: [{ name: "English" }, { name: "Marathi" }],
    },
    narrative: { headline: "Data Analyst", exit_story: "Eight years in reporting." },
    target_roles: { primary: ["Data Analyst"], avoid: ["intern"] },
    matching: { include_titles: ["Data Analyst"], preferred_locations: ["Pune"], remote_ok: false },
    compensation: { target_range: "", min_amount: 3000000, currency: "INR", period: "year" },
    location: {
      country: "India",
      city: "Pune",
      timezone: "Asia/Kolkata",
      visa_status: "Indian citizen",
      work_countries: ["IN"],
    },
  },
  cv: {
    summary: "Eight years in reporting.",
    skills: [{ category: "BI", items: ["Tableau"] }],
    experience: [{ company: "Old Co", role: "Analyst", location: "", period: "", highlights: [] }],
    education: [],
    projects: [{ name: "Old project", description: "", url: "", highlights: [] }],
    certifications: [],
    languages: [],
  },
};

/** What a new résumé says: another name, job and place, a certificate, and no projects or summary. */
const NEW = normalizeExtraction({
  resume_language: "English",
  profile: {
    candidate: {
      full_name: "Asha Rao-Iyer",
      email: "asha.new@example.com",
      phone: "+49 30 0000",
      location: "Berlin, Germany",
      portfolio_url: "https://asha.dev",
    },
    narrative: { headline: "Backend Engineer", exit_story: "" },
    target_roles: { primary: ["Backend Engineer"], avoid: ["junior"] },
    location: { country: "Germany", city: "Berlin", citizenship: ["Indian"] },
  },
  cv: {
    summary: "",
    skills: [{ category: "Languages", items: ["Go"] }],
    experience: [{ company: "New Co", role: "Engineer", highlights: ["Built it"] }],
    education: [{ institution: "IIT", degree: "BTech" }],
    certifications: [{ name: "CKA" }],
    projects: [],
  },
});

describe("mergeResume, only filling what is empty", () => {
  const { profile, cv } = mergeResume(SAVED, NEW, "fill");

  it("keeps every detail that is there and adds the ones that aren't", () => {
    expect(profile.candidate).toMatchObject({
      full_name: "Asha Rao",
      email: "asha@example.com",
      portfolio_url: "https://asha.dev",
    });
    expect(cv.experience).toEqual(SAVED.cv.experience);
    expect(cv.projects).toEqual(SAVED.cv.projects);
    expect(cv.certifications).toEqual(NEW.cv.certifications);
  });
});

describe("mergeResume, replacing", () => {
  const { profile, cv } = mergeResume(SAVED, NEW, "replace");

  it("makes every CV section the new résumé's, and empties one it doesn't have", () => {
    for (const section of ["skills", "experience", "education", "certifications"] as const) {
      expect(cv[section], section).toEqual(NEW.cv[section]);
    }
    // Left over from the résumé before it, these would mix two CVs.
    expect(cv.projects).toEqual([]);
    expect(cv.languages).toEqual([]);
  });

  it("takes the name, contact details and headline the résumé gives, and keeps the others", () => {
    expect(profile.candidate).toMatchObject({
      full_name: "Asha Rao-Iyer",
      email: "asha.new@example.com",
      phone: "+49 30 0000",
      location: "Berlin, Germany",
      portfolio_url: "https://asha.dev",
      linkedin: "https://linkedin.com/in/asha",
    });
    expect(profile.narrative).toMatchObject({ headline: "Backend Engineer" });
  });

  it("keeps the written summary when the résumé has none, and saves one it has in both places", () => {
    expect(profile.narrative).toMatchObject({ exit_story: SAVED.cv.summary });
    expect(cv.summary).toBe(SAVED.cv.summary);

    const told = structuredClone(NEW);
    told.profile.narrative.exit_story = "Builds payment systems.";
    const merged = mergeResume(SAVED, told, "replace");
    expect(merged.profile.narrative).toMatchObject({ exit_story: "Builds payment systems." });
    expect(merged.cv.summary).toBe("Builds payment systems.");
  });

  it("leaves the job preferences as they were set", () => {
    for (const part of ["target_roles", "compensation"] as const) {
      expect(profile[part], part).toMatchObject(SAVED.profile[part]);
    }
    expect(profile.matching).toMatchObject(SAVED.profile.matching);
    expect(profile.location).toMatchObject(SAVED.profile.location);
    expect(profile.candidate).toMatchObject({ languages: SAVED.profile.candidate.languages });
  });

  it("changes nothing it was given", () => {
    const before = structuredClone(SAVED);
    mergeResume(SAVED, NEW, "replace");
    mergeResume(SAVED, NEW, "restart");
    expect(SAVED).toEqual(before);
  });
});

describe("mergeResume, choosing another file during setup", () => {
  const { profile, cv } = mergeResume(SAVED, NEW, "restart");

  it("also takes the job titles and home from the new résumé", () => {
    expect(cv.experience).toEqual(NEW.cv.experience);
    expect(profile.target_roles).toEqual(NEW.profile.target_roles);
    expect(profile.matching).toEqual(NEW.profile.matching);
    expect(profile.location).toMatchObject({ country: "Germany", city: "Berlin" });
  });

  it("keeps the answers the résumé can't give: pay, languages and where they can work", () => {
    expect(profile.compensation).toMatchObject({ min_amount: 3000000, currency: "INR" });
    expect(profile.candidate).toMatchObject({ languages: SAVED.profile.candidate.languages });
    expect(profile.location).toMatchObject({
      visa_status: "Indian citizen",
      work_countries: ["IN"],
    });
  });

  it("keeps the titles when the résumé shows none", () => {
    const none = structuredClone(NEW);
    none.profile.target_roles = { primary: [], avoid: [] };
    const merged = mergeResume(SAVED, none, "restart");
    expect(merged.profile.target_roles).toMatchObject(SAVED.profile.target_roles);
    expect(merged.profile.matching).toMatchObject(SAVED.profile.matching);
  });

  it("is a plain fill for someone with nothing saved", () => {
    const first = mergeResume({ profile: null, cv: null }, NEW, "restart");
    const filled = mergeResume({ profile: null, cv: null }, NEW, "fill");
    expect(first.cv).toEqual(filled.cv);
    expect(first.profile).toEqual(filled.profile);
  });
});

describe("hasDetails", () => {
  it("is true once there is a name or anything on the CV", () => {
    expect(hasDetails(SAVED.profile, SAVED.cv)).toBe(true);
    expect(hasDetails({ candidate: { full_name: "Asha" } }, null)).toBe(true);
    expect(hasDetails(null, { projects: [{ name: "One" }] })).toBe(true);
    expect(hasDetails(null, null)).toBe(false);
    expect(hasDetails({ candidate: { full_name: " " } }, { summary: "", skills: [] })).toBe(false);
    // Choices made before any résumé are not details a résumé would replace.
    expect(hasDetails({ location: { country: "India" } }, {})).toBe(false);
  });
});

describe("readResumeMode", () => {
  it("only fills empty boxes unless asked for more, and refuses what it doesn't know", () => {
    expect(readResumeMode(null)).toBe("fill");
    expect(readResumeMode({})).toBe("fill");
    for (const mode of ["fill", "replace", "restart"]) expect(readResumeMode({ mode })).toBe(mode);
    for (const mode of ["", "REPLACE", 1, null, ["replace"]]) {
      expect(readResumeMode({ mode }), String(mode)).toBeNull();
    }
  });
});

describe("the work setup, which is stored as two answers", () => {
  const read = normalizeExtraction({
    profile: {
      target_roles: { primary: ["Data Analyst"] },
      compensation: { location_flexibility: "Remote only" },
    },
  });
  const merged = (matching: object) =>
    mergeResume({ profile: { matching }, cv: {} }, read, "fill").profile.matching;

  it("comes whole from the résumé when none is saved", () => {
    expect(merged({})).toMatchObject({ remote_ok: true, remote_only: true });
  });

  it("stays whole as it was saved", () => {
    expect(merged({ remote_ok: true })).not.toHaveProperty("remote_only");
    expect(merged({ remote_ok: false })).toMatchObject({ remote_ok: false });
    expect(merged({ remote_ok: false })).not.toHaveProperty("remote_only");
    expect(merged({ remote_ok: true, remote_only: true })).toMatchObject({ remote_only: true });
  });
});
