import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `refitJobs` with the database, the stores and the postings stood in for: what it works out for
// each row and which rows it writes. That the statement it writes is one Postgres accepts is
// tests/e2e/fit-store.e2e.ts.

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  executeRaw: vi.fn(),
  getProfile: vi.fn(),
  getCV: vi.fn(),
  getPostingFacts: vi.fn(),
}));

vi.mock("../src/lib/db.js", () => ({
  db: { application: { findMany: m.findMany }, $executeRaw: m.executeRaw },
}));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: m.getProfile }));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: m.getCV }));
vi.mock("../src/lib/postings.js", () => ({ getPostingFacts: m.getPostingFacts }));

import { refitJobs } from "../src/lib/fit-store.js";
import { CHOSEN_FLOOR } from "../src/lib/job-fit.js";

/** The day the tests run on: the CV's years are counted up to it. */
const TODAY = new Date("2027-01-01T00:00:00Z");

/** Four years as an engineer, with Python and Docker. */
const CV = {
  summary: "",
  skills: [{ category: "Skills", items: ["Python", "Docker"] }],
  experience: [
    {
      company: "A",
      role: "Software Engineer",
      location: "",
      period: "Jan 2023 - Present",
      highlights: [],
    },
  ],
};

interface Row {
  id: string;
  url: string | null;
  role: string;
  status: string;
  manual: boolean;
  fit: string | null;
  fitReason: string | null;
  fitOrder: number | null;
  chosen: boolean;
}
const row = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  url: `https://jobs.test/${id}`,
  role: "Engineer",
  status: "Evaluated",
  manual: false,
  fit: null,
  fitReason: null,
  fitOrder: null,
  chosen: false,
  ...over,
});

/** What the shared scan read from a posting, and the years it was quoted asking for. */
const read = (over: object = {}, minYears: number | null = null) => ({
  facts: {
    kind: "Backend engineering",
    field: "software",
    level: "mid",
    required: ["Python", "Docker"],
    preferred: [],
    model: "m",
    ...over,
  },
  minYears,
});
const LIKELY = read();
const NO_FACTS = { facts: null, minYears: null };

let rows: Row[];
/** The ids of the rows whose page couldn't be read and that have no pasted description. */
let unreadable: string[];
let postings: Map<string, unknown>;

/** What was written, by row id: [fit, fitReason, fitOrder, chosen]. */
function written(): Record<string, unknown[]> {
  const byId: Record<string, unknown[]> = {};
  for (const [strings, ...values] of m.executeRaw.mock.calls) {
    const params = Prisma.sql(strings as TemplateStringsArray, ...(values as unknown[])).values;
    // Five a row, in the order of the statement's VALUES; what is left over is the user's id.
    for (let i = 0; i + 5 <= params.length; i += 5) {
      const [id, ...rest] = params.slice(i, i + 5);
      if (typeof id === "string" && rows.some((r) => r.id === id)) byId[id] = rest;
    }
  }
  return byId;
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: TODAY });
  rows = [];
  unreadable = [];
  postings = new Map();
  m.getProfile.mockResolvedValue({ location: { country: "India" } });
  m.getCV.mockResolvedValue(CV);
  m.findMany.mockImplementation(async ({ select }: { select: Record<string, boolean> }) =>
    select.role ? rows : unreadable.map((id) => ({ id })),
  );
  m.getPostingFacts.mockImplementation(
    async (urls: string[]) => new Map([...postings].filter(([url]) => urls.includes(url))),
  );
  // As Postgres answers: the number of rows the statement changed.
  m.executeRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const params = Prisma.sql(strings, ...values).values;
    return params.filter((p) => typeof p === "string" && rows.some((r) => r.id === p)).length;
  });
});

describe("refitJobs", () => {
  it("changes nothing without a CV", async () => {
    rows = [row("a")];
    m.getCV.mockResolvedValue(null);
    expect(await refitJobs("u1")).toBe(0);
    expect(m.executeRaw).not.toHaveBeenCalled();
  });

  it("reads the list, the profile and the CV of the user it was given", async () => {
    rows = [row("a")];
    postings.set("https://jobs.test/a", LIKELY);
    await refitJobs("u1");
    expect(m.getProfile).toHaveBeenCalledWith("u1");
    expect(m.getCV).toHaveBeenCalledWith("u1");
    for (const [args] of m.findMany.mock.calls) expect(args.where.userId).toBe("u1");
    // The statement is held to that user's rows too.
    const [strings, ...values] = m.executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(Prisma.sql(strings, ...values).values.at(-1)).toBe("u1");
  });

  it("stores the label, the place and the chosen mark of a job with facts", async () => {
    rows = [row("a")];
    postings.set("https://jobs.test/a", LIKELY);
    expect(await refitJobs("u1")).toBe(1);
    expect(written()).toEqual({ a: ["likely", null, 1, true] });
  });

  it("stores why a job is unlikely", async () => {
    rows = [row("a")];
    postings.set("https://jobs.test/a", read({ level: "director" }));
    await refitJobs("u1");
    expect(written().a?.slice(0, 2)).toEqual(["unlikely", "a director role"]);
  });

  it("goes by the years the posting was quoted asking for", async () => {
    rows = [row("a")];
    postings.set("https://jobs.test/a", read({}, 12));
    await refitJobs("u1");
    expect(written().a?.slice(0, 2)).toEqual(["unlikely", "asks for 12+ years, you have about 4"]);
  });

  it("calls a job whose posting has no facts yet possible", async () => {
    rows = [row("a")];
    postings.set("https://jobs.test/a", NO_FACTS);
    await refitJobs("u1");
    expect(written()).toEqual({ a: ["possible", null, 0.5, true] });
  });

  it("gives a job with no posting no label", async () => {
    rows = [
      row("gone", { fit: "possible", fitOrder: 0.5, chosen: true }),
      row("linkless", { url: null, fit: "likely", fitOrder: 0.9, chosen: true }),
    ];
    await refitJobs("u1");
    expect(written()).toEqual({
      gone: [null, null, null, false],
      linkless: [null, null, null, false],
    });
  });

  it("writes only the rows that changed", async () => {
    rows = [
      row("right", { fit: "likely", fitOrder: 1, chosen: true }),
      row("also-right", { fit: "possible", fitOrder: 0.5, chosen: true }),
      row("wrong", { fit: "possible", fitOrder: 0.5, chosen: true }),
    ];
    postings.set("https://jobs.test/right", LIKELY);
    postings.set("https://jobs.test/also-right", NO_FACTS);
    postings.set("https://jobs.test/wrong", LIKELY);
    expect(await refitJobs("u1")).toBe(1);
    expect(written()).toEqual({ wrong: ["likely", null, 1, true] });
  });

  it("writes nothing when every row is right", async () => {
    rows = [row("right", { fit: "likely", fitOrder: 1, chosen: true })];
    postings.set("https://jobs.test/right", LIKELY);
    expect(await refitJobs("u1")).toBe(0);
    expect(m.executeRaw).not.toHaveBeenCalled();
  });

  it("chooses every likely job and fills up to the floor, leaving out what the person closed out", async () => {
    const possible = Array.from({ length: CHOSEN_FLOOR + 5 }, (_, i) => row(`p${i}`));
    const kept = ["open", "applied", "interview"];
    const closedOut = ["discarded", "rejected", "skipped"];
    rows = [
      ...possible,
      row("applied", { status: "Applied" }),
      row("interview", { status: "Interview" }),
      row("discarded", { status: "Discarded" }),
      row("rejected", { status: "Rejected" }),
      row("skipped", { status: "SKIP" }),
      row("open"),
    ];
    for (const { url } of possible) postings.set(url as string, NO_FACTS);
    for (const id of [...kept, ...closedOut]) postings.set(`https://jobs.test/${id}`, LIKELY);
    await refitJobs("u1");
    const marks = written();
    const isChosen = (id: string) => marks[id]?.[3];
    // A job the person applied to is still theirs to see scored. Only Discarded, Rejected and
    // SKIP are left out, as a background run leaves them out; they keep their label.
    for (const id of kept) expect(marks[id], id).toEqual(["likely", null, 1, true]);
    for (const id of closedOut) expect(marks[id], id).toEqual(["likely", null, 1, false]);
    // The three likely jobs, and the first seventeen of the rest in the order they came.
    expect(possible.filter(({ id }) => isChosen(id)).map(({ id }) => id)).toEqual(
      possible.slice(0, CHOSEN_FLOOR - kept.length).map(({ id }) => id),
    );
  });

  it("passes over a job whose page couldn't be read, and takes the next", async () => {
    rows = Array.from({ length: CHOSEN_FLOOR + 1 }, (_, i) => row(`p${i}`));
    for (const { url } of rows) postings.set(url as string, NO_FACTS);
    unreadable = ["p0"];
    await refitJobs("u1");
    const marks = written();
    expect(marks.p0).toEqual(["possible", null, 0.5, false]);
    expect(marks[`p${CHOSEN_FLOOR}`]?.[3]).toBe(true);
    // Asked of the database as: a reading error, and no description pasted since.
    const asked = m.findMany.mock.calls.map(([args]) => args.where).find((where) => where.jdError);
    expect(asked).toMatchObject({ userId: "u1", jdError: { not: null }, jdText: null });
  });

  it("chooses a job whose own page once couldn't be read, once its posting has been read", async () => {
    // The shared scan read the description another way: the old error says nothing any more.
    rows = [row("read-since"), row("still-unread")];
    postings.set("https://jobs.test/read-since", LIKELY);
    postings.set("https://jobs.test/still-unread", NO_FACTS);
    unreadable = ["read-since", "still-unread"];
    await refitJobs("u1");
    expect(written()).toEqual({
      "read-since": ["likely", null, 1, true],
      "still-unread": ["possible", null, 0.5, false],
    });
  });

  it("always chooses a hand-added job, on top of the floor", async () => {
    rows = [
      row("mine", { manual: true }),
      ...Array.from({ length: CHOSEN_FLOOR }, (_, i) => row(`p${i}`)),
    ];
    for (const { url, manual } of rows) if (!manual) postings.set(url as string, NO_FACTS);
    await refitJobs("u1");
    const marks = written();
    // No posting has its link, so it has no label; it is chosen all the same.
    expect(marks.mine).toEqual([null, null, null, true]);
    expect(Object.values(marks).filter(([, , , chosen]) => chosen)).toHaveLength(CHOSEN_FLOOR + 1);
  });

  it("counts the titles the person wants among their fields", async () => {
    rows = [row("a")];
    postings.set("https://jobs.test/a", read({ kind: "Bookkeeping", field: "finance" }));
    await refitJobs("u1");
    expect(written().a?.slice(0, 2)).toEqual(["unlikely", "a different kind of work: Bookkeeping"]);

    m.executeRaw.mockClear();
    m.getProfile.mockResolvedValue({ matching: { include_titles: ["Accountant"] } });
    await refitJobs("u1");
    expect(written().a?.[0]).not.toBe("unlikely");
  });

  it("works from the CV alone when the profile can't be found", async () => {
    rows = [row("a")];
    postings.set("https://jobs.test/a", LIKELY);
    m.getProfile.mockResolvedValue(null);
    expect(await refitJobs("u1")).toBe(1);
    expect(written()).toEqual({ a: ["likely", null, 1, true] });
  });

  it("writes a long list in more than one statement", async () => {
    rows = Array.from({ length: 1201 }, (_, i) => row(`p${i}`));
    for (const { url } of rows) postings.set(url as string, NO_FACTS);
    expect(await refitJobs("u1")).toBe(1201);
    expect(m.executeRaw.mock.calls.length).toBeGreaterThan(1);
    expect(Object.keys(written())).toHaveLength(1201);
  });
});
