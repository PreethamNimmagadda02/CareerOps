import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  setPostingFacts: vi.fn(),
  markPostingFactsTried: vi.fn(),
  resolveEvaluateProvider: vi.fn(),
  callLLM: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("../src/lib/postings.js", () => ({
  setPostingFacts: m.setPostingFacts,
  markPostingFactsTried: m.markPostingFactsTried,
}));
vi.mock("../src/lib/evaluate-run.js", () => ({
  resolveEvaluateProvider: m.resolveEvaluateProvider,
}));
vi.mock("../src/lib/llm.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/llm.js")>()),
  callLLM: m.callLLM,
}));
vi.mock("../src/lib/logger.js", () => ({
  log: { info: vi.fn(), step: vi.fn(), warn: m.warn, error: vi.fn() },
}));

import {
  FACTS_AT_ONCE,
  FACTS_PER_SCAN,
  FACTS_RETRY_MS,
  FACTS_STEP_MS,
  FACTS_WITHIN_MS,
  readFactsFor,
} from "../src/lib/facts-run.js";
import { MAX_JD_CHARS } from "../src/lib/jd.js";
import { FACTS_MAX_TOKENS } from "../src/lib/job-facts.js";
import type { PostingToRead } from "../src/lib/postings.js";

/** A description long enough to be one, with a line the years can be quoted from. */
const jdFor = (title: string) =>
  `About the role: ${title}. Responsibilities: you will build and run our services with the ` +
  `team, review code and own what you ship. Requirements: 5+ years of Go, strong PostgreSQL, ` +
  `and experience running production systems. We offer a competitive salary and benefits.`;

const posting = (title: string): PostingToRead => ({
  url: `https://jobs.test/${title.toLowerCase().replaceAll(" ", "-")}`,
  company: "Acme",
  title,
  location: "Bengaluru",
  jd: jdFor(title),
});

const answer = (over: { field?: string } = {}) => `## JOB FACTS
KIND: Backend engineering
FIELD: ${over.field ?? "software"}
LEVEL: senior
REQUIRED_SKILLS: Go, PostgreSQL
PREFERRED_SKILLS: NONE

## ELIGIBILITY
SPONSORSHIP: UNKNOWN — none
WORK_AUTHORIZATION: NONE — none
MIN_YEARS: 5 — "5+ years of Go"
CLEARANCE: NO — none
REMOTE_SCOPE: NOT_REMOTE — none
LANGUAGES: NONE — none`;

/** An error as the AI client throws it. */
const httpError = (status: number) =>
  Object.assign(new Error(`HTTP ${status}`), { status, headers: new Headers() });
/** Which posting a prompt is about. */
const about = (prompt: string, title: string) => prompt.includes(`## JOB: Acme — ${title}\n`);

const THREE = [posting("Backend Engineer"), posting("Data Engineer"), posting("Site Engineer")];

beforeEach(() => {
  vi.resetAllMocks();
  m.setPostingFacts.mockResolvedValue(true);
  m.markPostingFactsTried.mockResolvedValue(undefined);
});

describe("readFactsFor", () => {
  it("stores what each answer says", async () => {
    const send = vi.fn(async () => answer());

    const run = await readFactsFor(THREE, { send, model: "m1" });

    expect(run).toEqual({ read: 3, failed: 0, stopped: false, outOfTime: false });
    expect(send).toHaveBeenCalledTimes(3);
    for (const { url, jd } of THREE) {
      expect(m.setPostingFacts).toHaveBeenCalledWith(
        url,
        jd,
        {
          kind: "Backend engineering",
          field: "software",
          level: "senior",
          required: ["Go", "PostgreSQL"],
          preferred: [],
          model: "m1",
        },
        expect.objectContaining({ minYears: { value: 5, quote: "5+ years of Go" } }),
      );
    }
    expect(m.markPostingFactsTried).not.toHaveBeenCalled();
  });

  it("marks a posting tried when its answer can't be read", async () => {
    const send = vi.fn(async () => answer({ field: "Engineering" }));

    const run = await readFactsFor([THREE[0]!], { send, model: "m1" });

    expect(run).toEqual({ read: 0, failed: 1, stopped: false, outOfTime: false });
    expect(send).toHaveBeenCalledTimes(3); // asked again, as a cut-off answer would be
    expect(m.markPostingFactsTried).toHaveBeenCalledWith(THREE[0]!.url);
    expect(m.setPostingFacts).not.toHaveBeenCalled();
  });

  it("goes on after one posting's call fails", async () => {
    const send = vi.fn(async (prompt: string) => {
      if (about(prompt, "Data Engineer")) throw httpError(400);
      return answer();
    });

    const run = await readFactsFor(THREE, { send, model: "m1" });

    expect(run).toEqual({ read: 2, failed: 1, stopped: false, outOfTime: false });
    expect(m.setPostingFacts.mock.calls.map(([url]) => url).sort()).toEqual(
      [THREE[0]!.url, THREE[2]!.url].sort(),
    );
    expect(m.markPostingFactsTried).toHaveBeenCalledWith(THREE[1]!.url);
  });

  it("stops asking when the service answers nobody, and leaves those postings for next time", async () => {
    const send = vi.fn(async () => {
      throw httpError(429);
    });

    const run = await readFactsFor(THREE, { send, model: "m1", giveUpMs: 20 });

    expect(run).toEqual({ read: 0, failed: 0, stopped: true, outOfTime: false });
    expect(m.setPostingFacts).not.toHaveBeenCalled();
    expect(m.markPostingFactsTried).not.toHaveBeenCalled();
  });

  it("stops, and marks nothing tried, when the service refuses the key", async () => {
    const send = vi.fn(async () => {
      throw httpError(401);
    });

    const run = await readFactsFor(THREE, { send, model: "m1" });

    // A wrong key says nothing about the postings: they are asked about again once it is right.
    expect(run).toEqual({ read: 0, failed: 0, stopped: true, outOfTime: false });
    expect(m.markPostingFactsTried).not.toHaveBeenCalled();
  });

  it("asks nothing more once the service has refused the key", async () => {
    const send = vi.fn(async () => {
      throw httpError(401);
    });
    const many = Array.from({ length: 6 }, (_, i) => posting(`Engineer ${i}`));

    const run = await readFactsFor(many, { send, model: "m1", atOnce: 1 });

    expect(run).toEqual({ read: 0, failed: 0, stopped: true, outOfTime: false });
    expect(send).toHaveBeenCalledTimes(1);
    expect(m.markPostingFactsTried).not.toHaveBeenCalled();
  });

  it("asks about no new posting once its time is up, and leaves the rest untouched", async () => {
    const send = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return answer();
    });
    const many = Array.from({ length: 10 }, (_, i) => posting(`Engineer ${i}`));

    const run = await readFactsFor(many, { send, model: "m1", atOnce: 1, withinMs: 50 });

    expect(run.outOfTime).toBe(true);
    expect(run.stopped).toBe(false);
    expect(run.failed).toBe(0);
    expect(run.read).toBeGreaterThan(0);
    expect(run.read).toBeLessThan(many.length);
    // The rest were not asked about and not marked: they are first in line at the next scan.
    expect(send).toHaveBeenCalledTimes(run.read);
    expect(m.markPostingFactsTried).not.toHaveBeenCalled();
  });

  it("is not out of time when every posting was asked about in time", async () => {
    const run = await readFactsFor(THREE, {
      send: async () => answer(),
      model: "m1",
      withinMs: 60_000,
    });

    expect(run).toEqual({ read: 3, failed: 0, stopped: false, outOfTime: false });
  });

  it("counts a late answer for a replaced text as not read", async () => {
    m.setPostingFacts.mockResolvedValue(false);

    const run = await readFactsFor([THREE[0]!], { send: async () => answer(), model: "m1" });

    expect(run).toEqual({ read: 0, failed: 0, stopped: false, outOfTime: false });
    expect(m.markPostingFactsTried).not.toHaveBeenCalled();
  });

  it("counts a posting whose facts couldn't be stored as failed, and goes on", async () => {
    m.setPostingFacts.mockImplementation(async (url: string) => {
      if (url === THREE[0]!.url) throw new Error("connection lost");
      return true;
    });

    const run = await readFactsFor(THREE, { send: async () => answer(), model: "m1" });

    expect(run).toEqual({ read: 2, failed: 1, stopped: false, outOfTime: false });
  });

  it("asks at most so many at once", async () => {
    let going = 0;
    let most = 0;
    const send = async () => {
      going += 1;
      most = Math.max(most, going);
      await new Promise((resolve) => setTimeout(resolve, 5));
      going -= 1;
      return answer();
    };
    const many = Array.from({ length: 9 }, (_, i) => posting(`Engineer ${i}`));

    await readFactsFor(many, { send, model: "m1", atOnce: 2 });

    expect(most).toBe(2);
  });

  it("gives the prompt no more of a description than a prompt takes", async () => {
    const long = {
      ...THREE[0]!,
      jd: `${jdFor("Backend Engineer")} ${"x".repeat(MAX_JD_CHARS)}END`,
    };
    const send = vi.fn(async () => answer());

    await readFactsFor([long], { send, model: "m1" });

    expect(send.mock.calls[0]![0]).not.toContain("END");
    // What is stored is judged against the whole text the posting has.
    expect(m.setPostingFacts).toHaveBeenCalledWith(
      long.url,
      long.jd,
      expect.anything(),
      expect.anything(),
    );
  });

  it("does not ask about a page that is no description", async () => {
    const send = vi.fn(async () => answer());

    const run = await readFactsFor([{ ...THREE[0]!, jd: "Just a moment..." }], {
      send,
      model: "m1",
    });

    expect(run).toEqual({ read: 0, failed: 1, stopped: false, outOfTime: false });
    expect(send).not.toHaveBeenCalled();
    expect(m.markPostingFactsTried).toHaveBeenCalledWith(THREE[0]!.url);
  });

  it("does nothing, and looks for no service, when there is nothing to read", async () => {
    expect(await readFactsFor([])).toEqual({
      read: 0,
      failed: 0,
      stopped: false,
      outOfTime: false,
    });
    expect(m.resolveEvaluateProvider).not.toHaveBeenCalled();
  });
});

describe("readFactsFor with the service the run is set up for", () => {
  const PROVIDER = {
    name: "nvidia",
    provider: { baseURL: "https://ai.test/v1" },
    model: "vendor/model-1",
    apiKey: "key-1",
    providerLabel: "nvidia / vendor/model-1",
    missingKeyWarning: null,
  };

  it("asks once per try, for a short answer, and stores which model read the facts", async () => {
    m.resolveEvaluateProvider.mockReturnValue(PROVIDER);
    m.callLLM.mockResolvedValue(answer());

    const run = await readFactsFor([THREE[0]!]);

    expect(run.read).toBe(1);
    expect(m.callLLM).toHaveBeenCalledWith({
      prompt: expect.stringContaining("## JOB: Acme — Backend Engineer"),
      apiKey: "key-1",
      baseURL: "https://ai.test/v1",
      model: "vendor/model-1",
      maxTokens: FACTS_MAX_TOKENS,
      onceWithinMs: FACTS_WITHIN_MS,
    });
    expect(m.setPostingFacts.mock.calls[0]![2]).toMatchObject({ model: "vendor/model-1" });
  });

  it("asks nothing without a key, and says so", async () => {
    m.resolveEvaluateProvider.mockReturnValue({
      ...PROVIDER,
      apiKey: "dummy",
      missingKeyWarning: ["⚠️  No API key found. Set NVIDIA_API_KEY in .env or env."],
    });

    const run = await readFactsFor(THREE);

    expect(run).toEqual({ read: 0, failed: 0, stopped: true, outOfTime: false });
    expect(m.callLLM).not.toHaveBeenCalled();
    expect(m.markPostingFactsTried).not.toHaveBeenCalled();
    expect(m.warn).toHaveBeenCalledWith(expect.stringContaining("No API key"));
  });

  it("asks nothing when the service it is set up for isn't one it knows", async () => {
    m.resolveEvaluateProvider.mockImplementation(() => {
      throw new Error('Unknown provider "nope".');
    });

    expect(await readFactsFor(THREE)).toEqual({
      read: 0,
      failed: 0,
      stopped: true,
      outOfTime: false,
    });
    expect(m.warn).toHaveBeenCalledWith(expect.stringContaining("Unknown provider"));
  });
});

describe("the numbers", () => {
  it("are the ones the plan names", () => {
    expect(FACTS_AT_ONCE).toBe(20);
    expect(FACTS_WITHIN_MS).toBe(30_000);
    expect(FACTS_PER_SCAN).toBe(2000);
    expect(FACTS_RETRY_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("give the scan's step a quarter of an hour", () => {
    expect(FACTS_STEP_MS).toBe(15 * 60 * 1000);
  });
});
