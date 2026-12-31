import { describe, expect, it } from "vitest";

import {
  jobAndPlace,
  planCards,
  readOtherPlaces,
  sameDescription,
  employerKey,
  sharedTexts,
  type CopyPosting,
  type TrackedJob,
} from "../src/lib/job-copies.js";

const at = (title: string, location: string, company = "Acme") =>
  jobAndPlace({ company, title, location });

describe("the job a posting is for, and where", () => {
  it.each([
    ["Software Engineer - Berlin", "Berlin, Germany", "Berlin, Germany"],
    ["Software Engineer – Paris", "Remote", "Paris"],
    ["Software Engineer (London)", "Hybrid", "London"],
    ["Software Engineer, UK", "London", "London"],
    ["Software Engineer - Dallas, TX, USA", "Remote", "Dallas, TX, USA"],
    ["Software Engineer - Bakersfield, CA, USA", "Remote", "Bakersfield, CA, USA"],
    ["Software Engineer - Hempstead, NY", "Hempstead, NY", "Hempstead, NY"],
    ["Software Engineer - EMEA", "Remote", "EMEA"],
    ["Software Engineer - SF", "San Francisco", "San Francisco"],
    ["Software Engineer | München", "Munich", "Munich"],
    ["Software Engineer", "Tokyo", "Tokyo"],
    ["Software Engineer", "Remote", "Remote"],
  ])("reads %s in %s as the software engineer job", (title, location, label) => {
    expect(at(title, location)).toMatchObject({ job: "acme|software engineer", label });
  });

  it.each([
    // Words and codes that are also a place's name or code.
    ["Software Engineer, AI", "Berlin"],
    ["Software Engineer - IT", "Berlin"],
    ["Software Engineer - ARM", "Remote"],
    ["Software Engineer, Payments, US", "New York"],
    // A place with something else said about it.
    ["Software Engineer (UK-Qualified)", "London"],
    ["Software Engineer - Korea Market", "Remote"],
    ["Software Engineer, AI Data", "Remote"],
    ["Software Engineer - West", "Remote"],
    // The title's place isn't where the job is.
    ["Software Engineer - Phoenix", "San Francisco"],
  ])("keeps %s in %s whole", (title, location) => {
    expect(at(title, location)?.job).not.toBe("acme|software engineer");
  });

  it("gives one place under any of its names", () => {
    expect(at("Engineer", "Bangalore")?.place).toBe(at("Engineer", "Bengaluru, India")?.place);
    expect(at("Engineer", "Modena, Italy")?.place).not.toBe(at("Engineer", "Rimini, Italy")?.place);
  });

  it("gives nothing when no place is said, so such postings never merge", () => {
    expect(at("Engineer", "for Autonomy Engineer -")).toBeNull();
    expect(at("Engineer", "")).toBeNull();
    expect(at("", "Berlin")).toBeNull();
    expect(
      jobAndPlace({ company: undefined as never, title: "Engineer", location: "Berlin" }),
    ).toBeNull();
  });
});

describe("whether two descriptions are one job's", () => {
  const text = (words: string) =>
    `${words} design build review ship measure improve document support`;

  it("allows for the city's own lines", () => {
    expect(sameDescription(text("Berlin office"), text("Paris office"))).toBe(true);
  });

  it("tells two teams' jobs apart", () => {
    expect(
      sameDescription(
        "payments ledger reconciliation settlement banks",
        "video codecs streaming playback latency",
      ),
    ).toBe(false);
  });

  it("takes them as the same when either isn't known", () => {
    expect(sameDescription(undefined, text("a"))).toBe(true);
    expect(sameDescription(text("a"), "")).toBe(true);
  });
});

// ─── Which cards the copies make ─────────────────────────────────────────────

const url = (name: string) => `https://jobs.test/${name}`;
const posting = (name: string, location: string, title = "Engineer"): CopyPosting => ({
  company: "Acme",
  title,
  location,
  url: url(name),
});
const row = (name: string, location: string, over: Partial<TrackedJob> = {}): TrackedJob => ({
  ...posting(name, location),
  id: name,
  considering: true,
  removable: true,
  scored: false,
  gone: false,
  others: [],
  ...over,
});
/** The user's own cities first, then India, then the rest. */
const rank = (place: string) =>
  /bengaluru/i.test(place) ? 0 : /india|^remote$/i.test(place) ? 1 : 2;

function plan(
  tracked: TrackedJob[],
  postings: CopyPosting[],
  over: { closed?: string[]; texts?: Record<string, string> } = {},
) {
  const closed = new Set((over.closed ?? []).map(url));
  const every = [
    ...tracked,
    ...postings,
    ...tracked.flatMap((job) => job.others.map((o) => ({ ...job, url: o.url, location: o.place }))),
  ];
  return planCards({
    tracked,
    postings,
    open: new Map(
      every.filter((job) => !closed.has(job.url)).map((job) => [job.url, job as CopyPosting]),
    ),
    rank,
    sameText: (a, b) => sameDescription(over.texts?.[a], over.texts?.[b]),
  });
}
const names = (list: { url: string }[]) => list.map((entry) => entry.url.split("/").pop());

describe("new postings", () => {
  it("make one card for a job posted in several places, listing the others", () => {
    const { create, update, remove } = plan(
      [],
      [posting("berlin", "Berlin"), posting("blr", "Bengaluru"), posting("austin", "Austin, TX")],
    );
    expect(create).toHaveLength(1);
    // The user's own city stands for the job; the rest are listed by place.
    expect(create[0]?.posting.url).toBe(url("blr"));
    expect(create[0]?.others).toEqual([
      { url: url("austin"), place: "Austin, TX" },
      { url: url("berlin"), place: "Berlin" },
    ]);
    expect(update).toEqual([]);
    expect(remove).toEqual([]);
  });

  it("make a card each for different jobs, and for two openings in one place", () => {
    const { create } = plan(
      [],
      [
        posting("a", "Berlin"),
        posting("b", "Berlin"),
        posting("c", "Berlin", "Designer"),
        { ...posting("d", "Paris"), company: "Globex" },
      ],
    );
    expect(names(create.map((card) => card.posting)).sort()).toEqual(["a", "b", "c", "d"]);
    expect(create.every((card) => card.others.length === 0)).toBe(true);
  });

  it("make a card each when the descriptions say they are different jobs", () => {
    const texts = {
      [url("a")]: "payments ledger reconciliation settlement banks",
      [url("b")]: "video codecs streaming playback latency",
    };
    const { create } = plan([], [posting("a", "Berlin"), posting("b", "Paris")], { texts });
    expect(create).toHaveLength(2);
  });

  it("join the card the user already has instead of making another", () => {
    const { create, update } = plan([row("blr", "Bengaluru")], [posting("berlin", "Berlin")]);
    expect(create).toEqual([]);
    expect(update).toEqual([{ id: "blr", others: [{ url: url("berlin"), place: "Berlin" }] }]);
  });

  it("make a card of their own when the user already applied to, or closed out, the job", () => {
    const applied = row("london", "London", { considering: false, removable: false });
    const { create, update } = plan(
      [applied],
      [posting("berlin", "Berlin"), posting("rome", "Rome")],
    );
    expect(create).toHaveLength(1);
    expect(create[0]?.others).toHaveLength(1);
    expect(update).toEqual([]);
  });
});

describe("cards the user already has", () => {
  it("become one card, keeping the one in the user's city", () => {
    const { update, remove } = plan(
      [row("berlin", "Berlin", { scored: true }), row("blr", "Bengaluru"), row("rome", "Rome")],
      [],
    );
    expect(remove.sort()).toEqual(["berlin", "rome"]);
    expect(update).toEqual([
      {
        id: "blr",
        others: [
          { url: url("berlin"), place: "Berlin" },
          { url: url("rome"), place: "Rome" },
        ],
      },
    ]);
  });

  it("keep the scored one when no place is better", () => {
    const { remove } = plan([row("a", "Berlin"), row("b", "Rome", { scored: true })], []);
    expect(remove).toEqual(["a"]);
  });

  it("are never removed once the user has acted on them", () => {
    const noted = row("noted", "Berlin", { removable: false });
    const applied = row("applied", "Rome", { removable: false, considering: false });
    const { update, remove } = plan([row("blr", "Bengaluru"), noted, applied], []);
    expect(remove).toEqual(["blr"]);
    expect(update).toEqual([{ id: "noted", others: [{ url: url("blr"), place: "Bengaluru" }] }]);
  });

  it("come out the same on the next scan", () => {
    const listed = row("blr", "Bengaluru", { others: [{ url: url("berlin"), place: "Berlin" }] });
    // A second Berlin opening has its own card; neither swaps places with the listed one.
    const second = row("berlin2", "Berlin");
    expect(plan([listed, second], [])).toEqual({ create: [], update: [], remove: [] });
    expect(plan([second, listed], [])).toEqual({ create: [], update: [], remove: [] });
  });

  it("show each other place as its posting writes it now", () => {
    const listed = row("blr", "Bengaluru", { others: [{ url: url("munich"), place: "Munich" }] });
    const now = (location: string) =>
      planCards({
        tracked: [listed],
        postings: [],
        open: new Map([listed, posting("munich", location)].map((job) => [job.url, job])),
        rank,
        sameText: () => true,
      }).update;
    expect(now("Munich (Hybrid)")).toEqual([
      { id: "blr", others: [{ url: url("munich"), place: "Munich (Hybrid)" }] },
    ]);
    expect(now("Munich")).toEqual([]);
    // One that no longer says where it is keeps the place the card has.
    expect(now("")).toEqual([]);
  });

  it("don't offer again a place that is already listed", () => {
    const listed = row("blr", "Bengaluru", { others: [{ url: url("berlin"), place: "Berlin" }] });
    expect(plan([listed], [posting("berlin", "Berlin")])).toEqual({
      create: [],
      update: [],
      remove: [],
    });
  });
});

describe("postings that close", () => {
  const others = [
    { url: url("berlin"), place: "Berlin" },
    { url: url("rome"), place: "Rome" },
  ];

  it("leave the list", () => {
    const { update } = plan([row("blr", "Bengaluru", { others })], [], { closed: ["berlin"] });
    expect(update).toEqual([{ id: "blr", others: [{ url: url("rome"), place: "Rome" }] }]);
  });

  it("hand the card to a place that is still open, so its score stays", () => {
    const { update, remove, create } = plan(
      [row("blr", "Bengaluru", { others, scored: true, gone: true })],
      [],
      { closed: ["blr"] },
    );
    expect(update).toEqual([
      {
        id: "blr",
        moveTo: { url: url("berlin"), title: "Engineer", location: "Berlin" },
        others: [{ url: url("rome"), place: "Rome" }],
      },
    ]);
    expect(remove).toEqual([]);
    expect(create).toEqual([]);
  });

  it("don't move a card the user acted on, and leave a lone closed one to the prune", () => {
    const applied = row("a", "Bengaluru", {
      others,
      removable: false,
      considering: false,
      gone: true,
    });
    expect(plan([applied], [], { closed: ["a"] })).toEqual({ create: [], update: [], remove: [] });
    const lone = row("b", "Bengaluru", { gone: true });
    expect(plan([lone], [], { closed: ["b"] })).toEqual({ create: [], update: [], remove: [] });
  });

  it("don't take new places for a closed card", () => {
    const lone = row("b", "Bengaluru", { gone: true });
    const { create, update } = plan([lone], [posting("berlin", "Berlin")], { closed: ["b"] });
    expect(names(create.map((card) => card.posting))).toEqual(["berlin"]);
    expect(update).toEqual([]);
  });
});

describe("the stored list", () => {
  it("reads only whole entries with a web link", () => {
    expect(
      readOtherPlaces([
        { url: "https://jobs.test/1", place: "Berlin", extra: 1 },
        { url: "javascript:alert(1)", place: "Rome" },
        { url: "https://jobs.test/2" },
        null,
        "x",
      ]),
    ).toEqual([{ url: "https://jobs.test/1", place: "Berlin" }]);
    expect(readOtherPlaces(null)).toEqual([]);
    expect(readOtherPlaces({ url: "https://jobs.test/1", place: "Berlin" })).toEqual([]);
  });
});

describe("employerKey", () => {
  it("is the same however the employer's name is written", () => {
    expect(employerKey(" ACME  Corp ")).toBe(employerKey("Acme corp"));
    expect(employerKey("Acme")).not.toBe(employerKey("Globex"));
  });
});

describe("sharedTexts", () => {
  const job = (title: string, text: string, company = "Acme", location = "Berlin") => ({
    company,
    title,
    location,
    text,
  });
  const PAGE = "We use cookies on our careers page.";

  it("names the text three different jobs of one employer share", () => {
    const jobs = [
      job("Backend Engineer", PAGE),
      job("Product Designer", PAGE),
      job("Accountant", PAGE),
      job("Data Engineer", "Build our data platform."),
    ];
    expect(sharedTexts(jobs)).toEqual(new Set([PAGE]));
  });

  it("leaves alone one job in many cities, two jobs, and employers that share one text", () => {
    const cities = ["Berlin", "Paris", "Madrid", "Rome"].map((city) =>
      job(`Backend Engineer - ${city}`, "Build our API.", "Acme", city),
    );
    const two = [job("Backend Engineer", PAGE), job("Accountant", PAGE)];
    const others = [job("Designer", PAGE, "Beta"), job("Recruiter", PAGE, "Gamma")];
    expect(sharedTexts([...cities, ...two, ...others])).toEqual(new Set());
  });
});
