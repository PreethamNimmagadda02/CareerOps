import { beforeEach, describe, expect, it, vi } from "vitest";

// Keeping a user's list to the scanned jobs that fit their job preferences. The matchers are the
// real ones, so a card is judged exactly as a scan judges a posting. Nothing here reaches Postgres.

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  postingFindMany: vi.fn(),
  postingUpdateMany: vi.fn(),
  getProfile: vi.fn(),
}));

vi.mock("../src/lib/db.js", () => ({
  db: {
    application: { findMany: m.findMany, deleteMany: m.deleteMany },
    posting: { findMany: m.postingFindMany, updateMany: m.postingUpdateMany },
  },
}));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: m.getProfile }));

import { normalizeMatchingPrefs } from "../src/lib/matching.js";
import {
  fitsPreferences,
  matchingPrefsFor,
  removeMisfits,
  ruledOutByDescription,
  ruledOutUrls,
  termsOf,
} from "../src/lib/preference-fit.js";
import { pruneableApplicationsWhere } from "../src/lib/prune.js";
import type { Profile } from "../src/lib/profile-store.js";

const MATCHING = {
  include_titles: ["backend engineer"],
  exclude_titles: ["senior"],
  seniority_exclusions: ["senior"],
  preferred_locations: ["bengaluru"],
  work_setups: ["remote", "hybrid", "on_site"],
};

/** Lives in India and can work there only. */
function profile(matching: object = MATCHING): Profile {
  return {
    location: { country: "India", city: "Bengaluru", timezone: "", visa_status: "" },
    matching,
  } as unknown as Profile;
}

const PREFS = matchingPrefsFor(profile());

/** The same person, having said they are a citizen: where they can work is now known. */
const CITIZEN = {
  location: { country: "India", city: "Bengaluru", timezone: "", visa_status: "Indian citizen" },
  matching: MATCHING,
} as unknown as Profile;
const CITIZEN_PREFS = matchingPrefsFor(CITIZEN);
const CITIZEN_TERMS = termsOf(CITIZEN);

/** What a description says, as scoring stores it: nothing, unless given. */
function facts(extra: object = {}) {
  return {
    sponsorship: { value: "unknown", quote: null },
    workAuthorization: { value: [], quote: null },
    minYears: { value: null, quote: null },
    clearance: { value: false, quote: null },
    remoteScope: { value: "anywhere", quote: null },
    languages: { value: [], quote: null },
    ...extra,
  };
}

/** "Remote" on the board; the description says from the United States only. */
const US_ONLY = facts({
  remoteScope: { value: ["United States"], quote: "Remote within the United States" },
});

function card(id: string, role: string, location: string, extra: object = {}) {
  return { id, role, location, otherPlaces: null, ...extra };
}

/** The ids the delete was asked for; [] when there was no delete. */
function deleted(): string[] {
  const call = m.deleteMany.mock.calls[0];
  return call ? [...call[0].where.id.in].sort() : [];
}

beforeEach(() => {
  vi.resetAllMocks();
  m.getProfile.mockResolvedValue(profile());
  m.findMany.mockResolvedValue([]);
  m.deleteMany.mockImplementation(async ({ where }) => ({ count: where.id.in.length }));
  m.postingFindMany.mockResolvedValue([]);
  m.postingUpdateMany.mockResolvedValue({ count: 1 });
});

describe("fitsPreferences", () => {
  it("takes a wanted title in a listed place", () => {
    expect(fitsPreferences({ role: "Backend Engineer", location: "Bengaluru, India" }, PREFS)).toBe(
      true,
    );
  });

  it("leaves out a title the user avoids", () => {
    expect(fitsPreferences({ role: "Senior Backend Engineer", location: "Bengaluru" }, PREFS)).toBe(
      false,
    );
  });

  it("leaves out a title the user didn't ask for", () => {
    expect(fitsPreferences({ role: "Account Executive", location: "Bengaluru" }, PREFS)).toBe(
      false,
    );
  });

  it("leaves out a remote job limited to a country the user can't work in", () => {
    expect(fitsPreferences({ role: "Backend Engineer", location: "Remote - US" }, PREFS)).toBe(
      false,
    );
  });

  it("takes a remote job limited to the country the profile says they can work in", () => {
    expect(fitsPreferences({ role: "Backend Engineer", location: "Remote - India" }, PREFS)).toBe(
      true,
    );
  });

  it("takes a job when one of its other places fits", () => {
    const otherPlaces = [{ url: "https://jobs.test/2", place: "Bengaluru, India" }];
    expect(
      fitsPreferences({ role: "Backend Engineer", location: "Remote - US", otherPlaces }, PREFS),
    ).toBe(true);
  });

  it("reads a card with no place as it reads a posting with none", () => {
    expect(fitsPreferences({ role: "Backend Engineer", location: null }, PREFS)).toBe(false);
  });
});

describe("matchingPrefsFor", () => {
  it("adds nothing when the profile says nowhere the user can work", () => {
    expect(matchingPrefsFor({ matching: MATCHING } as unknown as Profile)).toEqual(
      normalizeMatchingPrefs(MATCHING),
    );
  });
});

describe("removeMisfits", () => {
  it("deletes the scanned jobs that no longer fit and keeps the ones that do", async () => {
    m.findMany.mockResolvedValue([
      card("fits", "Backend Engineer", "Bengaluru"),
      card("us-only", "Backend Engineer", "Remote - US"),
      card("avoided", "Senior Backend Engineer", "Bengaluru"),
    ]);

    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 2, ruledOut: 0 });
    expect(deleted()).toEqual(["avoided", "us-only"]);
  });

  it("looks only at jobs the user hasn't touched", async () => {
    // One they added, applied to, wrote a note on or tailored a résumé for is never read here.
    await removeMisfits("u1");
    expect(m.findMany).toHaveBeenCalledTimes(1);
    expect(m.findMany.mock.calls[0][0].where).toEqual(pruneableApplicationsWhere("u1"));
  });

  it("checks again that the job is untouched as it deletes it", async () => {
    // The user may write a note between the read and the delete.
    m.findMany.mockResolvedValue([card("us-only", "Backend Engineer", "Remote - US")]);
    await removeMisfits("u1");
    expect(m.deleteMany.mock.calls[0][0].where).toMatchObject(pruneableApplicationsWhere("u1"));
  });

  it("reports how many were really deleted", async () => {
    m.findMany.mockResolvedValue([
      card("a", "Backend Engineer", "Remote - US"),
      card("b", "Backend Engineer", "Remote - US"),
    ]);
    m.deleteMany.mockResolvedValue({ count: 1 }); // the user touched one in between
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 1, ruledOut: 0 });
  });

  it("keeps a job open in several places when one of them fits", async () => {
    m.findMany.mockResolvedValue([
      card("two-places", "Backend Engineer", "Remote - US", {
        otherPlaces: [{ url: "https://jobs.test/2", place: "Bengaluru, India" }],
      }),
    ]);
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 0, ruledOut: 0 });
    expect(m.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes nothing when every job fits", async () => {
    m.findMany.mockResolvedValue([card("fits", "Backend Engineer", "Bengaluru")]);
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 0, ruledOut: 0 });
    expect(m.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes nothing while the preferences name no role", async () => {
    // A scan is blocked then too. Judged with no titles, no job fits.
    m.getProfile.mockResolvedValue(profile({ ...MATCHING, include_titles: [] }));
    m.findMany.mockResolvedValue([card("any", "Backend Engineer", "Bengaluru")]);
    expect(await removeMisfits("u1")).toEqual({ status: "not_ready" });
    expect(m.findMany).not.toHaveBeenCalled();
    expect(m.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes nothing for a user with no profile", async () => {
    m.getProfile.mockResolvedValue(null);
    expect(await removeMisfits("u1")).toEqual({ status: "not_ready" });
    expect(m.deleteMany).not.toHaveBeenCalled();
  });

  it("uses the profile it is given instead of reading it again", async () => {
    await removeMisfits("u1", profile());
    expect(m.getProfile).not.toHaveBeenCalled();
  });

  it("judges with the profile it is given", async () => {
    // Can work in the US, so the remote job limited to it stays.
    m.findMany.mockResolvedValue([card("us-only", "Backend Engineer", "Remote - US")]);
    const inTheUs = {
      location: { country: "United States", city: "", timezone: "", visa_status: "US citizen" },
      matching: MATCHING,
    } as unknown as Profile;
    expect(await removeMisfits("u1", inTheUs)).toEqual({
      status: "ok",
      removed: 0,
      ruledOut: 0,
    });
  });

  it("reads and deletes only the given user's jobs", async () => {
    m.findMany.mockResolvedValue([card("us-only", "Backend Engineer", "Remote - US")]);
    await removeMisfits("someone-else");
    expect(m.findMany.mock.calls[0][0].where.userId).toBe("someone-else");
    expect(m.deleteMany.mock.calls[0][0].where.userId).toBe("someone-else");
  });
});

// A board's label says a title and a place. The description may say that the job isn't for this
// user all the same.
describe("ruledOutByDescription", () => {
  const ruledOut = (location: string, eligibility: unknown, extra: object = {}) =>
    ruledOutByDescription({ location, eligibility, ...extra }, CITIZEN_PREFS, CITIZEN_TERMS);

  it("rules out a remote job its description limits to a country the user can't work in", () => {
    expect(ruledOut("Remote", US_ONLY)).toBe(true);
  });

  it("rules out a remote job that asks for a right to work the user doesn't have", () => {
    const needsUsRight = facts({
      workAuthorization: {
        value: ["United States"],
        quote: "must be authorized to work in the United States",
      },
    });
    expect(ruledOut("Remote", needsUsRight)).toBe(true);
  });

  it("keeps a remote job its description opens to the user's country too", () => {
    const usOrIndia = facts({
      remoteScope: { value: ["United States", "India"], quote: "Remote in the US or India" },
    });
    expect(ruledOut("Remote", usOrIndia)).toBe(false);
  });

  it("keeps a remote job whose description sets no limit", () => {
    expect(ruledOut("Remote", facts())).toBe(false);
  });

  it("keeps a job that was never scored, or whose stored facts can't be read", () => {
    expect(ruledOut("Remote", null)).toBe(false);
    expect(ruledOut("Remote", { remoteScope: "United States" })).toBe(false);
  });

  it("keeps a job when the limit's quote wasn't found in the posting", () => {
    // The model may have made it up: that is a "check", never a reason to delete.
    const unquoted = facts({ remoteScope: { value: ["United States"], quote: null } });
    expect(ruledOut("Remote", unquoted)).toBe(false);
  });

  it("keeps a job in a place the user listed, whatever it says about remote work", () => {
    // "Our Bengaluru office, or remote in the US" is still a Bengaluru job.
    expect(ruledOut("Bengaluru, India", US_ONLY)).toBe(false);
  });

  it("keeps a job when one of its other places is a place the user listed", () => {
    const otherPlaces = [{ url: "https://jobs.test/2", place: "Bengaluru, India" }];
    expect(ruledOut("Remote", US_ONLY, { otherPlaces })).toBe(false);
  });

  it("keeps every job of a user who hasn't said where they can work", () => {
    const unsaid = profile();
    expect(
      ruledOutByDescription(
        { location: "Remote", eligibility: US_ONLY },
        matchingPrefsFor(unsaid),
        termsOf(unsaid),
      ),
    ).toBe(false);
  });
});

// Lives in India, listed Austin too, and would need a sponsor there.
const ABROAD = {
  location: { country: "India", city: "Bengaluru", timezone: "", visa_status: "Indian citizen" },
  matching: { ...MATCHING, preferred_locations: ["bengaluru", "austin"] },
  compensation: { target_range: "", min_amount: 120_000, currency_code: "USD" },
} as unknown as Profile;

describe("ruledOutByDescription, from the description's own words", () => {
  const ruledOut = (location: string, jd: string, user = ABROAD, extra: object = {}) =>
    ruledOutByDescription({ location, jd, ...extra }, matchingPrefsFor(user), termsOf(user));
  const NO_VISA = "We are unable to sponsor visas for this role.";

  it("rules out a job that sponsors no visa, though its city is listed", () => {
    expect(ruledOut("Austin, TX", NO_VISA)).toBe(true);
  });

  it("rules out a title that asks for a clearance, where the user would need a sponsor", () => {
    const title = "Backend Engineer (Active Clearance)";
    expect(ruledOut("Austin, TX", "", ABROAD, { title })).toBe(true);
    expect(ruledOut("Bengaluru, India", "", ABROAD, { title })).toBe(false);
  });

  it("rules out a remote job for US citizens that names no country itself", () => {
    const citizens = "You must be a U.S. citizen to apply.";
    expect(ruledOut("Remote", citizens)).toBe(true);
    expect(ruledOut("Remote", "", ABROAD, { title: "AI Engineer (TS/SCI)" })).toBe(false);
    expect(ruledOut("Bengaluru, India", citizens)).toBe(false);
  });

  it("keeps the same job where the user needs no sponsor", () => {
    expect(ruledOut("Bengaluru, India", NO_VISA)).toBe(false);
  });

  it("keeps a job open in several places when one of them needs no sponsor", () => {
    const otherPlaces = [{ url: "https://jobs.test/2", place: "Bengaluru, India" }];
    expect(ruledOut("Austin, TX", NO_VISA, ABROAD, { otherPlaces })).toBe(false);
  });

  it("keeps it for a user who hasn't said where they can work", () => {
    const unsaid = { ...ABROAD, location: { country: "India", visa_status: "" } };
    expect(ruledOut("Austin, TX", NO_VISA, unsaid as unknown as Profile)).toBe(false);
  });

  it("rules out a job that pays less than the user wants, wherever it is", () => {
    expect(ruledOut("Austin, TX", "Salary range: $80,000 - $95,000 a year.")).toBe(true);
    expect(ruledOut("Bengaluru, India", "Salary range: $80,000 - $95,000 a year.")).toBe(true);
  });

  it("keeps a job whose range reaches what the user wants, or that states no pay", () => {
    expect(ruledOut("Austin, TX", "Salary range: $100,000 - $140,000 a year.")).toBe(false);
    expect(ruledOut("Austin, TX", "Competitive pay and good people.")).toBe(false);
  });

  it("keeps a low-paid job for a user who named no pay", () => {
    expect(ruledOut("Bengaluru", "Salary range: $80,000 - $95,000 a year.", CITIZEN)).toBe(false);
  });
});

describe("removeMisfits, for a job its own description rules the user out of", () => {
  const JOB_URL = "https://jobs.test/remote";
  const OTHER_URL = "https://jobs.test/remote-global";

  beforeEach(() => {
    m.getProfile.mockResolvedValue(CITIZEN);
  });

  it("deletes it, though its place fits", async () => {
    m.findMany.mockResolvedValue([
      card("us-only", "Backend Engineer", "Remote", { url: JOB_URL, eligibility: US_ONLY }),
      card("anywhere", "Backend Engineer", "Remote", { url: OTHER_URL, eligibility: facts() }),
      card("unscored", "Backend Engineer", "Remote", { url: null, eligibility: null }),
    ]);
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 1, ruledOut: 1 });
    expect(deleted()).toEqual(["us-only"]);
  });

  it("keeps the facts on every posting of the job before the card goes", async () => {
    m.findMany.mockResolvedValue([
      card("us-only", "Backend Engineer", "Remote", {
        url: JOB_URL,
        eligibility: US_ONLY,
        otherPlaces: [{ url: OTHER_URL, place: "Remote, Global" }],
      }),
    ]);
    await removeMisfits("u1");

    expect(m.postingUpdateMany).toHaveBeenCalledTimes(1);
    expect(m.postingUpdateMany).toHaveBeenCalledWith({
      where: { url: { in: [JOB_URL, OTHER_URL] } },
      data: { eligibility: US_ONLY },
    });
    expect(m.postingUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
      m.deleteMany.mock.invocationCallOrder[0] as number,
    );
  });

  it("checks again that the job is untouched as it deletes it", async () => {
    m.findMany.mockResolvedValue([
      card("us-only", "Backend Engineer", "Remote", { url: JOB_URL, eligibility: US_ONLY }),
    ]);
    await removeMisfits("u1");
    expect(m.deleteMany.mock.calls[0][0].where).toMatchObject(pruneableApplicationsWhere("u1"));
  });

  it("counts it apart from the jobs whose place or title no longer fits", async () => {
    m.findMany.mockResolvedValue([
      card("us-label", "Backend Engineer", "Remote - US", { url: OTHER_URL, eligibility: null }),
      card("us-only", "Backend Engineer", "Remote", { url: JOB_URL, eligibility: US_ONLY }),
    ]);
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 2, ruledOut: 1 });
    expect(m.deleteMany.mock.calls.map((call) => call[0].where.id.in)).toEqual([
      ["us-label"],
      ["us-only"],
    ]);
    // Only the job the description ruled out leaves facts behind.
    expect(m.postingUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("deletes a job not scored yet whose posting kept facts that rule the user out", async () => {
    // Someone else's scoring read the description, or an older scan added the job back.
    m.findMany.mockResolvedValue([
      card("unscored", "Backend Engineer", "Remote", { url: JOB_URL, eligibility: null }),
      card("other", "Backend Engineer", "Remote", { url: OTHER_URL, eligibility: null }),
    ]);
    m.postingFindMany.mockResolvedValue([
      { url: JOB_URL, eligibility: US_ONLY },
      { url: OTHER_URL, eligibility: null },
    ]);
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 1, ruledOut: 1 });
    expect(deleted()).toEqual(["unscored"]);
    // The posting has the facts already, and the card has none to write over them.
    expect(m.postingUpdateMany).not.toHaveBeenCalled();
  });

  it("reads the descriptions only of the jobs whose title and place fit", async () => {
    m.findMany.mockResolvedValue([
      card("fits", "Backend Engineer", "Remote", { url: JOB_URL, eligibility: null }),
      card("avoided", "Senior Backend Engineer", "Remote", { url: OTHER_URL, eligibility: null }),
    ]);
    await removeMisfits("u1");
    expect(m.postingFindMany).toHaveBeenCalledTimes(1);
    expect(m.postingFindMany.mock.calls[0][0].where).toEqual({ url: { in: [JOB_URL] } });
  });

  it("deletes a job whose stored description pays less than the user wants", async () => {
    m.getProfile.mockResolvedValue(ABROAD);
    m.findMany.mockResolvedValue([
      card("low", "Backend Engineer", "Bengaluru", { url: JOB_URL, eligibility: null }),
      card("scored-low", "Backend Engineer", "Bengaluru", { url: OTHER_URL, eligibility: facts() }),
      card("no-description", "Backend Engineer", "Bengaluru", { url: null, eligibility: null }),
    ]);
    const jd = "Salary range: $80,000 - $95,000 a year.";
    m.postingFindMany.mockResolvedValue([
      { url: JOB_URL, jd, eligibility: null },
      { url: OTHER_URL, jd, eligibility: null },
    ]);
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 2, ruledOut: 2 });
    expect(deleted()).toEqual(["low", "scored-low"]);
  });

  it("reads a long list's descriptions in lots", async () => {
    m.findMany.mockResolvedValue(
      Array.from({ length: 501 }, (_, n) =>
        card(`c${n}`, "Backend Engineer", "Bengaluru", { url: `https://jobs.test/${n}` }),
      ),
    );
    await removeMisfits("u1");
    expect(m.postingFindMany.mock.calls.map(([query]) => query.where.url.in.length)).toEqual([
      500, 1,
    ]);
  });

  it("keeps an unscored job with another place the user listed, whatever its posting kept", async () => {
    m.findMany.mockResolvedValue([
      card("two-places", "Backend Engineer", "Remote", {
        url: JOB_URL,
        eligibility: null,
        otherPlaces: [{ url: OTHER_URL, place: "Bengaluru, India" }],
      }),
    ]);
    m.postingFindMany.mockResolvedValue([{ url: JOB_URL, eligibility: US_ONLY }]);
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 0, ruledOut: 0 });
  });

  it("writes no facts when nothing is ruled out", async () => {
    m.findMany.mockResolvedValue([
      card("anywhere", "Backend Engineer", "Remote", { url: JOB_URL, eligibility: facts() }),
    ]);
    expect(await removeMisfits("u1")).toEqual({ status: "ok", removed: 0, ruledOut: 0 });
    expect(m.postingUpdateMany).not.toHaveBeenCalled();
  });
});

describe("ruledOutUrls", () => {
  const REMOTE = { url: "https://jobs.test/remote", location: "Remote" };
  const REMOTE_OPEN = { url: "https://jobs.test/open", location: "Remote" };
  const OFFICE = { url: "https://jobs.test/office", location: "Bengaluru, India" };

  it("names the postings whose kept facts rule the user out", async () => {
    m.postingFindMany.mockResolvedValue([
      { url: REMOTE.url, eligibility: US_ONLY },
      { url: REMOTE_OPEN.url, eligibility: null },
    ]);
    const urls = await ruledOutUrls([REMOTE, REMOTE_OPEN, OFFICE], CITIZEN_PREFS, CITIZEN);
    expect([...urls]).toEqual([REMOTE.url]);
  });

  it("names a posting in a listed place too, when it pays less than the user wants", async () => {
    const jd = "Salary range: $80,000 - $95,000 a year.";
    m.postingFindMany.mockResolvedValue([{ url: OFFICE.url, jd, eligibility: null }]);
    const urls = await ruledOutUrls([REMOTE, OFFICE], matchingPrefsFor(ABROAD), ABROAD);
    expect([...urls]).toEqual([OFFICE.url]);
  });

  it("reads nothing without postings", async () => {
    expect((await ruledOutUrls([], CITIZEN_PREFS, CITIZEN)).size).toBe(0);
    expect(m.postingFindMany).not.toHaveBeenCalled();
  });

  it("names none for a user who hasn't said where they can work", async () => {
    m.postingFindMany.mockResolvedValue([{ url: REMOTE.url, eligibility: US_ONLY }]);
    const unsaid = profile();
    expect((await ruledOutUrls([REMOTE], matchingPrefsFor(unsaid), unsaid)).size).toBe(0);
  });
});
