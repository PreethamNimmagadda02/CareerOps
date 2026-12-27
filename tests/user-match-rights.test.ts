import { beforeEach, describe, expect, it, vi } from "vitest";

// Which jobs a user's right to work lets in, with the real matchers. Nothing here reaches
// Postgres, a browser or the network.

const m = vi.hoisted(() => ({
  createMany: vi.fn(),
  getProfile: vi.fn(),
  getActivePostings: vi.fn(),
}));

vi.mock("../src/lib/db.js", () => ({
  db: {
    application: {
      createMany: m.createMany,
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
    posting: { findMany: async () => [] },
  },
}));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: m.getProfile }));
vi.mock("../src/lib/profile-validation.js", () => ({
  validateMatchingReadiness: () => ({ ok: true, missing: [] }),
}));
vi.mock("../src/lib/postings.js", () => ({
  getActivePostings: m.getActivePostings,
  postingCorpusStatus: async () => ({ active: 1, lastSeenAt: new Date() }),
}));
vi.mock("../src/lib/url-validator.js", () => ({ validateJobUrls: async () => [] }));

import { matchNewPostingsForUser } from "../src/lib/user-match.js";

/** The locations, of those given, that end up in the user's shortlist. */
async function matched(profile: object, locations: string[]): Promise<string[]> {
  m.getProfile.mockResolvedValue(profile);
  m.getActivePostings.mockResolvedValue(
    locations.map((location, at) => ({
      company: "Acme",
      title: "Backend Engineer",
      url: `https://jobs.test/${at}`,
      location,
      source: "greenhouse",
    })),
  );
  const result = await matchNewPostingsForUser("u1");
  if (result.status !== "ok") throw new Error("not ready");
  return result.shortlist.map((job) => job.location ?? "");
}

const matching = (preferred: string[], eligible: string[] = []) => ({
  include_titles: ["engineer"],
  preferred_locations: preferred,
  eligible_locations: eligible,
  remote_ok: true,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  m.createMany.mockResolvedValue({ count: 0 });
});

describe("remote roles limited to a country the user can work in", () => {
  it("match when the profile says so, though no such place is listed", async () => {
    const profile = {
      matching: matching(["Bengaluru"]),
      location: { country: "India", work_countries: ["IN", "DE"] },
    };
    expect(await matched(profile, ["Remote - Germany", "Remote - France", "Bengaluru"])).toEqual([
      "Remote - Germany",
      "Bengaluru",
    ]);
  });

  it("read the right to work from the visa status", async () => {
    const profile = {
      matching: matching(["London"]),
      location: { country: "United Kingdom", visa_status: "US citizen" },
    };
    expect(await matched(profile, ["Remote - US", "Remote (Canada)"])).toEqual(["Remote - US"]);
  });

  it("don't bring on-site jobs in those countries", async () => {
    const profile = {
      matching: matching(["Bengaluru"]),
      location: { country: "India", work_countries: ["IN", "DE", "US"] },
    };
    const onSite = ["Berlin", "Munich, Germany", "New York, NY", "Pune, India", "Germany"];
    expect(await matched(profile, onSite)).toEqual([]);
  });

  // The box that filled that list is gone, so a country in it can't be taken out by hand.
  it("ignore a list saved before, once the profile says where the user can work", async () => {
    const profile = {
      matching: matching(["Bengaluru"], ["India", "United States"]),
      location: { country: "India", visa_status: "No sponsorship needed" },
    };
    const limited = ["Remote - US", "Remote (Americas)", "Remote - India", "Remote"];
    expect(await matched(profile, limited)).toEqual(["Remote - India", "Remote"]);
  });

  it("keep the list saved before when the profile doesn't say where the user can work", async () => {
    const profile = {
      matching: matching(["Bengaluru"], ["Singapore"]),
      location: { country: "India" },
    };
    expect(await matched(profile, ["Remote - Singapore", "Remote - US"])).toEqual([
      "Remote - Singapore",
    ]);
  });

  it("keep the list saved before when the visa named reaches no country by itself", async () => {
    const profile = {
      matching: matching(["Bengaluru"], ["United States"]),
      location: { country: "United States", visa_status: "H-1B" },
    };
    expect(await matched(profile, ["Remote - US", "Remote - Germany"])).toEqual(["Remote - US"]);
  });

  it("add nothing when the profile doesn't say where the user can work", async () => {
    const profile = { matching: matching(["Bengaluru"]), location: { country: "Germany" } };
    expect(await matched(profile, ["Remote - Germany"])).toEqual([]);
  });

  it("don't change the saved profile", async () => {
    const profile = {
      matching: matching(["Bengaluru"], ["Singapore"]),
      location: { country: "India", work_countries: ["DE"] },
    };
    await matched(profile, ["Remote - Germany"]);
    expect(profile.matching.eligible_locations).toEqual(["Singapore"]);
  });
});
