import { AppStatus } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

// One card per job, however many cities it is posted in, with the real matchers and planner over
// a small in-memory database. Nothing here reaches Postgres, a browser or the network.

interface Row {
  id: string;
  url: string | null;
  company: string;
  role: string;
  location: string | null;
  status: AppStatus;
  manual: boolean;
  notes: string | null;
  scoreNumeric: number | null;
  otherPlaces: unknown;
}
interface Posting {
  company: string;
  title: string;
  url: string;
  location: string;
  active: boolean;
  jd: string | null;
}

const m = vi.hoisted(() => ({
  rows: [] as unknown[],
  postings: [] as unknown[],
  checked: [] as string[][],
}));
const rows = () => m.rows as Row[];
const postings = () => m.postings as Posting[];

/** The part of the prune's rule these rows can break: applied to, noted or added by hand. */
const untouched = (row: Row): boolean =>
  !["Applied", "Rejected"].includes(row.status) && row.notes === null && !row.manual;

vi.mock("../src/lib/db.js", () => ({
  db: {
    application: {
      findMany: async ({ where }: { where: { manual?: boolean } }) =>
        rows()
          .filter((row) => where.manual === undefined || untouched(row))
          .map((row) => ({ ...row })),
      createMany: async ({ data }: { data: Partial<Row>[] }) => {
        for (const row of data) {
          m.rows.push({
            id: `new-${m.rows.length}`,
            manual: false,
            notes: null,
            scoreNumeric: null,
            otherPlaces: null,
            ...row,
          });
        }
        return { count: data.length };
      },
      updateMany: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = rows().find((each) => each.id === where.id);
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      },
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        const before = m.rows.length;
        m.rows = rows().filter((row) => !(where.id.in.includes(row.id) && untouched(row)));
        return { count: before - m.rows.length };
      },
    },
    posting: {
      findMany: async ({ where }: { where: { url: { in: string[] }; active?: boolean } }) =>
        postings().filter(
          (each) => where.url.in.includes(each.url) && (!where.active || each.active),
        ),
    },
  },
}));
vi.mock("../src/lib/profile-store.js", () => ({
  getProfile: async () => ({
    matching: {
      include_titles: ["engineer"],
      preferred_locations: ["Bengaluru"],
      work_setups: ["remote", "hybrid", "on_site"],
    },
    location: { country: "India", visa_status: "Indian citizen" },
  }),
}));
vi.mock("../src/lib/profile-validation.js", () => ({
  validateMatchingReadiness: () => ({ ok: true, missing: [] }),
}));
vi.mock("../src/lib/postings.js", () => ({
  getActivePostings: async () => postings().filter((each) => each.active),
  postingCorpusStatus: async () => ({ active: 1, lastSeenAt: new Date() }),
}));
// Working out each job's fit has its own tests (fit-store.test.ts).
vi.mock("../src/lib/fit-store.js", () => ({ refitJobs: async () => 0 }));
vi.mock("../src/lib/url-validator.js", () => ({
  validateJobUrls: async (jobs: { url: string }[]) => {
    m.checked.push(jobs.map((job) => job.url));
    return jobs;
  },
}));

import { matchNewPostingsForUser } from "../src/lib/user-match.js";

const TITLE = "Software Engineer, AI Data";
const post = (city: string, over: Partial<Posting> = {}): Posting => ({
  company: "Acme",
  title: `${TITLE} - ${city}`,
  url: `https://jobs.test/${city.toLowerCase().replace(/\W+/g, "-")}`,
  location: "Remote",
  active: true,
  jd: null,
  ...over,
});
const card = (city: string, over: Partial<Row> = {}): Row => ({
  id: city,
  url: post(city).url,
  company: "Acme",
  role: `${TITLE} - ${city}`,
  location: "Remote",
  status: AppStatus.Evaluated,
  manual: false,
  notes: null,
  scoreNumeric: null,
  otherPlaces: null,
  ...over,
});
const places = (row: Row | undefined) =>
  ((row?.otherPlaces ?? []) as { place: string }[]).map((other) => other.place);

const CITIES = ["Pune, India", "Bengaluru, India", "Chennai, India", "Delhi, India"];

beforeEach(() => {
  m.rows = [];
  m.postings = [];
  m.checked = [];
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});

describe("a job posted once per city", () => {
  it("is added as one card, in the user's city, listing the others", async () => {
    m.postings = CITIES.map((city) => post(city));
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ added: 1, pruned: 0 });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ role: `${TITLE} - Bengaluru, India`, score: "N/A" });
    expect(places(rows()[0])).toEqual(["Chennai, India", "Delhi, India", "Pune, India"]);
  });

  it("stays one card on the next scan, and its listed pages aren't checked again", async () => {
    m.postings = CITIES.map((city) => post(city));
    await matchNewPostingsForUser("u1", { browserValidate: true });
    const before = structuredClone(m.rows);
    expect(await matchNewPostingsForUser("u1", { browserValidate: true })).toMatchObject({
      added: 0,
      pruned: 0,
    });
    expect(m.rows).toEqual(before);
    expect(m.checked.map((urls) => urls.length)).toEqual([4, 0]);
  });

  it("folds the cards an earlier scan made, but not one the user applied to or wrote on", async () => {
    m.postings = CITIES.map((city) => post(city));
    m.rows = [
      card("Pune, India", { status: AppStatus.Applied }),
      card("Chennai, India", { notes: "Ask Sam" }),
      card("Delhi, India", { scoreNumeric: 3.1 }),
      card("Bengaluru, India"),
    ];
    await matchNewPostingsForUser("u1");
    expect(rows().map((row) => row.id)).toEqual(["Pune, India", "Chennai, India"]);
    expect(places(rows()[0])).toEqual([]);
    expect(places(rows()[1])).toEqual(["Bengaluru, India", "Delhi, India"]);
  });

  it("keeps its card and score when that city closes, and goes when the last one does", async () => {
    m.postings = [post("Delhi, India")];
    m.rows = [
      card("Bengaluru, India", {
        scoreNumeric: 4.4,
        otherPlaces: [{ url: post("Delhi, India").url, place: "Delhi, India" }],
      }),
    ];
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ added: 0, pruned: 0 });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      id: "Bengaluru, India",
      url: post("Delhi, India").url,
      role: `${TITLE} - Delhi, India`,
      scoreNumeric: 4.4,
    });

    m.postings = [post("Delhi, India", { active: false })];
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ pruned: 1 });
    expect(rows()).toEqual([]);
  });

  it("is two cards when the stored descriptions are two different jobs", async () => {
    m.postings = [
      post("Pune, India", { jd: "payments ledger reconciliation settlement banking controls" }),
      post("Delhi, India", { jd: "video codecs streaming playback latency players" }),
    ];
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ added: 2 });
  });
});

describe("a card that no longer fits the preferences", () => {
  // The user lives in India and can work there; a remote job limited to the US is out of reach.
  const US_ONLY = { location: "Remote - US" };

  it("is deleted by the scan, score and all, though its posting is still open", async () => {
    m.postings = [post("Delhi, India", US_ONLY)];
    m.rows = [card("Delhi, India", { ...US_ONLY, scoreNumeric: 4.1 })];
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ added: 0, pruned: 0, misfits: 1 });
    expect(rows()).toEqual([]);
  });

  it("stays when the user applied to it, wrote on it or added it by hand", async () => {
    m.postings = ["Pune, India", "Delhi, India", "Chennai, India"].map((city) =>
      post(city, { ...US_ONLY, title: `Engineer ${city}` }),
    );
    m.rows = [
      card("Pune, India", {
        ...US_ONLY,
        role: "Engineer Pune, India",
        status: AppStatus.Applied,
      }),
      card("Delhi, India", { ...US_ONLY, role: "Engineer Delhi, India", notes: "Ask Sam" }),
      card("Chennai, India", { ...US_ONLY, role: "Engineer Chennai, India", manual: true }),
    ];
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ misfits: 0 });
    expect(rows()).toHaveLength(3);
  });

  it("stays when the same job is open in a place that fits", async () => {
    // Judged after the scan has listed the job's other places on the card.
    m.postings = [
      post("Chennai, India", { location: "Chennai, India" }),
      post("Bengaluru, India", { location: "Bengaluru, India" }),
    ];
    m.rows = [card("Chennai, India", { location: "Chennai, India", scoreNumeric: 4.2 })];
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ misfits: 0 });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.scoreNumeric).toBe(4.2);
  });

  it("goes while the ones that fit stay, and a new match is still added", async () => {
    m.postings = [
      post("Delhi, India", { ...US_ONLY, title: "Platform Engineer" }),
      post("Bengaluru, India", { title: "Data Engineer", location: "Bengaluru, India" }),
      post("Pune, India", { title: "Search Engineer", location: "Remote" }),
    ];
    m.rows = [
      card("Delhi, India", { ...US_ONLY, role: "Platform Engineer" }),
      card("Bengaluru, India", { role: "Data Engineer", location: "Bengaluru, India" }),
    ];
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ added: 1, misfits: 1 });
    expect(
      rows()
        .map((row) => row.role)
        .sort(),
    ).toEqual(["Data Engineer", "Search Engineer"]);
  });
});

describe("a posting whose title or place was corrected", () => {
  const wrong = { role: "Software Engineering", location: "Platform Engineer, Bengaluru, India" };
  const right = { title: "Platform Engineer", location: "Bengaluru, India" };

  it("corrects the card the user already has", async () => {
    m.postings = [post("Bengaluru, India", right)];
    m.rows = [card("Bengaluru, India", wrong)];
    expect(await matchNewPostingsForUser("u1")).toMatchObject({ added: 0 });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ role: "Platform Engineer", location: "Bengaluru, India" });
  });

  it("corrects a scored card too, and keeps its score", async () => {
    m.postings = [post("Bengaluru, India", right)];
    m.rows = [card("Bengaluru, India", { ...wrong, scoreNumeric: 4.2 })];
    await matchNewPostingsForUser("u1");
    expect(rows()[0]).toMatchObject({ role: "Platform Engineer", scoreNumeric: 4.2 });
  });

  it.each([
    ["added by hand", { manual: true }],
    ["applied to", { status: AppStatus.Applied }],
  ])("leaves a card that was %s as it is", async (_what, over) => {
    m.postings = [post("Bengaluru, India", right)];
    m.rows = [card("Bengaluru, India", { ...wrong, ...over })];
    await matchNewPostingsForUser("u1");
    expect(rows()[0]).toMatchObject(wrong);
  });
});
