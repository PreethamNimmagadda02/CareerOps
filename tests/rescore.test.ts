import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import { db } from "../src/lib/db.js";
import type { EligibilityFacts } from "../src/lib/eligibility.js";
import type { Profile } from "../src/lib/profile-store.js";
import {
  personFrom,
  rescoreJobs,
  standingOn,
  storedInputs,
  type Person,
} from "../src/lib/rescore.js";
import type { ScoreInputs } from "../src/lib/scoring.js";

vi.mock("../src/lib/db.js", () => ({
  db: { application: { findMany: vi.fn(), updateMany: vi.fn() } },
}));

const NOW = new Date("2026-12-28");
const PROFILE = {
  location: { country: "India", visa_status: "Indian citizen, needs sponsorship elsewhere" },
  matching: {
    include_titles: ["backend engineer"],
    preferred_locations: ["bengaluru", "berlin"],
    work_setups: ["remote", "hybrid", "on_site"],
  },
  compensation: { min_amount: 3_000_000, currency_code: "INR", period: "year" },
} as unknown as Profile;
const cvWith = (period: string) =>
  ({ experience: [{ company: "A", role: "Engineer", period, highlights: [] }] }) as unknown as CV;

const NO_SPONSOR: EligibilityFacts = {
  sponsorship: { value: "no", quote: "We do not sponsor visas" },
  workAuthorization: { value: [], quote: null },
  minYears: { value: 8, quote: "8+ years" },
  clearance: { value: false, quote: null },
  remoteScope: { value: "not_remote", quote: null },
  languages: { value: [], quote: null },
};

describe("personFrom", () => {
  it("counts the years from the CV and reads the pay, the country and the places", () => {
    const person = personFrom(PROFILE, cvWith("Jan 2020 - Dec 2025"), NOW);
    expect(person.years).toBeCloseTo(6, 0);
    expect(person.pay).toEqual({ low: 3_000_000, high: 3_000_000, currency: "INR" });
    expect(person.country).toBe("IN");
    expect(person.prefs.preferred_locations).toEqual(["bengaluru", "berlin"]);
  });

  it("knows nothing about someone who said nothing", () => {
    expect(personFrom(null, null, NOW)).toMatchObject({ years: null, pay: null, country: null });
  });
});

describe("standingOn", () => {
  const person = personFrom(PROFILE, cvWith("2015 - 2020"), NOW);

  it("knows a listed place, also among the other places a job is open in", () => {
    const at = (location: string | null, otherPlaces?: unknown) =>
      standingOn({ location, otherPlaces, facts: null }, person).inListedPlace;
    expect(at("Bengaluru, India")).toBe(true);
    expect(at("Tokyo")).toBe(false);
    expect(at("Tokyo", [{ place: "Berlin", url: "https://jobs.test/1" }])).toBe(true);
    expect(at(null)).toBe(false);
  });

  it("says why the user can't be hired, and nothing where they need no visa", () => {
    const because = (location: string) =>
      standingOn({ location, facts: NO_SPONSOR }, person).blockedBecause;
    expect(because("Berlin, Germany")).toMatch(/sponsor/i);
    expect(because("Bengaluru, India")).toBeNull();
  });
});

const INPUTS: ScoreInputs = {
  skills: { score: 5, reason: "You know Go." },
  level: { score: 4 },
  role: { score: 4 },
  location: { score: 5 },
  yearsAsked: 8,
  pay: null,
  why: "Go for it.",
};

describe("storedInputs", () => {
  it("gives back what a score was worked out from", () => {
    expect(storedInputs({ dimensions: [], inputs: INPUTS }, null)).toEqual(INPUTS);
  });

  it("reads an older job's from its ratings, and the years from its facts", () => {
    const old = {
      dimensions: [
        { key: "technical", label: "Technical Fit", weight: 0.35, score: 4, reason: "solid" },
        { key: "level", label: "Level Match", weight: 0.3, score: 3 },
        { key: "growth", label: "Growth Potential", weight: 0.1, score: 5 },
        { key: "domain", label: "Domain Fit", weight: 0.1, score: 2 },
      ],
      recommendationNote: "Worth a look.",
    };
    expect(storedInputs(old, NO_SPONSOR)).toEqual({
      skills: { score: 4, reason: "solid" },
      level: { score: 3 },
      role: { score: 2 },
      location: null,
      yearsAsked: 8,
      pay: null,
      why: "Worth a look.",
    });
  });

  it("finds none where none are stored", () => {
    for (const nothing of [null, "text", {}, { gaps: [] }]) {
      expect(storedInputs(nothing, null)).toBeNull();
    }
  });
});

describe("rescoreJobs", () => {
  const evaluatedAt = new Date("2026-12-20");
  const row = (id: string, extra: object = {}) => ({
    id,
    score: "4.9/5",
    recommendation: "APPLY_NOW",
    location: "Bengaluru, India",
    otherPlaces: null,
    eligibility: null,
    insights: { dimensions: [], gaps: ["Kafka"], inputs: INPUTS },
    evaluatedAt,
    ...extra,
  });
  const updates = () =>
    vi.mocked(db.application.updateMany).mock.calls.map(([call]) => call as any);
  const senior: Person = personFrom(PROFILE, cvWith("2010 - 2025"), NOW);
  const junior: Person = personFrom(PROFILE, cvWith("Jan 2024 - Dec 2025"), NOW);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.application.updateMany).mockResolvedValue({ count: 1 } as any);
  });

  it("looks only at the user's scored jobs they haven't applied to", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([]);
    await rescoreJobs("user-1", senior);
    expect(vi.mocked(db.application.findMany).mock.calls[0]![0]).toMatchObject({
      where: { userId: "user-1", status: "Evaluated", scoreNumeric: { not: null } },
    });
  });

  it("stores the new score with the rest of what was read, and only then", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([row("a")] as any);
    expect(await rescoreJobs("user-1", junior)).toBe(1);
    const [{ where, data }] = updates();
    // A job scored anew meanwhile has another date, and keeps its new score.
    expect(where).toEqual({ id: "a", userId: "user-1", evaluatedAt });
    expect(data.score).toBe(`${data.scoreNumeric.toFixed(1)}/5`);
    expect(data.insights).toMatchObject({
      gaps: ["Kafka"],
      inputs: INPUTS,
      limit: "Asks for 8+ years; you have about 2.",
    });
    const level = data.insights.dimensions.find((d: { key: string }) => d.key === "level");
    expect(level).toMatchObject({ score: 2.5 });
    expect(level.reason).toContain("Asks for 8+ years; you have about 2.");

    // The same person again: nothing left to change.
    vi.clearAllMocks();
    vi.mocked(db.application.findMany).mockResolvedValue([{ ...row("a"), ...data }] as any);
    expect(await rescoreJobs("user-1", junior)).toBe(0);
    expect(updates()).toEqual([]);
  });

  it("brings a job that won't take the user down, and says why", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([
      row("a", { location: "Berlin, Germany", eligibility: NO_SPONSOR }),
    ] as any);
    await rescoreJobs("user-1", senior);
    expect(updates()[0].data).toMatchObject({ score: "2.0/5", recommendation: "SKIP" });
    expect(updates()[0].data.insights.limit).toMatch(/sponsor/i);
  });

  it("leaves a job alone whose ratings weren't stored", async () => {
    vi.mocked(db.application.findMany).mockResolvedValue([
      row("a", { insights: null }),
      row("b", { insights: { dimensions: [], gaps: [] } }),
    ] as any);
    expect(await rescoreJobs("user-1", senior)).toBe(0);
    expect(updates()).toEqual([]);
  });
});
