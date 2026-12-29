import { afterEach, describe, expect, it, vi } from "vitest";

import { ashby } from "../src/lib/sources/ashby.js";
import { fetchGreenhouseBoardDescriptions } from "../src/lib/sources/greenhouse.js";
import { HttpError } from "../src/lib/sources/http.js";
import { lever } from "../src/lib/sources/lever.js";
import { routeFetch } from "./helpers/fetch-routes.js";

// Some boards send every job's description with the job list, so no job's page has to be opened.

const COMPANY = { name: "Acme", careers_url: "https://www.acme.test/careers" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Ashby's job list", () => {
  const read = async (job: Record<string, unknown>) => {
    routeFetch({
      [ashby.apiUrl("acme")]: {
        body: { jobs: [{ title: "Engineer", jobUrl: "https://jobs.ashbyhq.com/acme/1", ...job }] },
      },
    });
    return (await ashby.fetchJobs("acme", COMPANY)).jobs[0]!;
  };

  it("gives the title, the place and the description", async () => {
    const job = await read({ location: "Berlin", descriptionPlain: "You will build R&D tools.\n" });
    expect(job.description).toBe("Engineer\nBerlin\n\nYou will build R&D tools.");
  });

  it.each([
    ["none", undefined],
    ["an empty one", " \n"],
    ["one that isn't text", ["x"]],
  ])("keeps the job when it has %s", async (_what, descriptionPlain) => {
    const job = await read({ descriptionPlain });
    expect(job.title).toBe("Engineer");
    expect(job.description).toBeUndefined();
  });
});

describe("Lever's job list", () => {
  const read = async (job: Record<string, unknown>) => {
    routeFetch({
      [lever.apiUrl("acme")]: {
        body: [{ text: "Engineer", hostedUrl: "https://jobs.lever.co/acme/1", ...job }],
      },
    });
    return (await lever.fetchJobs("acme", COMPANY)).jobs[0]!;
  };

  it("puts the parts together in the order the page shows them", async () => {
    // The requirements are in `lists`, as HTML; leaving them out would lose the years asked for.
    const job = await read({
      categories: { location: "Singapore" },
      descriptionPlain: "The role\n",
      lists: [
        { text: "What we require", content: "<li>5+ years of Go</li><li>R&amp;D</li>" },
        { text: "What we value", content: "<li>Care</li>" },
      ],
      salaryDescriptionPlain: "S$100,000 a year",
      additionalPlain: "We don't sponsor visas.",
    });
    expect(job.description).toBe(
      "Engineer\nSingapore\n\nThe role\n\nWhat we require\n- 5+ years of Go\n- R&D\n\n" +
        "What we value\n- Care\n\nS$100,000 a year\n\nWe don't sponsor visas.",
    );
  });

  it.each([
    ["no parts", {}],
    ["parts of the wrong kind", { descriptionPlain: 7, lists: "x", additionalPlain: null }],
    ["empty lists", { lists: [null, {}, { text: "Heading", content: "" }] }],
  ])("keeps the job when it has %s", async (_what, parts) => {
    const job = await read(parts);
    expect(job.title).toBe("Engineer");
    expect(job.description).toBeUndefined();
  });
});

describe("fetchGreenhouseBoardDescriptions", () => {
  const BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
  const link = (id: number) => `https://www.acme.test/jobs?gh_jid=${id}`;
  const job = (id: number, content: unknown) => ({
    absolute_url: link(id),
    title: `Engineer ${id}`,
    location: { name: "Paris" },
    content,
  });

  it("reads the jobs asked for with one request", async () => {
    const fetchMock = routeFetch({
      [`${BOARD}?content=true`]: {
        body: {
          jobs: [
            job(1, "&lt;p&gt;Build R&amp;amp;D tools.&lt;/p&gt;"),
            job(2, "&lt;p&gt;Not asked for.&lt;/p&gt;"),
            job(3, ""),
            null,
          ],
        },
      },
    });
    const found = await fetchGreenhouseBoardDescriptions(BOARD, new Set([link(1), link(3)]));
    expect([...found]).toEqual([[link(1), "Engineer 1\nParis\n\nBuild R&D tools."]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks nothing when the address isn't a Greenhouse board's", async () => {
    const fetchMock = routeFetch({});
    const elsewhere = "https://boards-api.greenhouse.io.evil.test/v1/boards/acme/jobs";
    expect((await fetchGreenhouseBoardDescriptions(elsewhere, new Set([link(1)]))).size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws when the board can't be read", async () => {
    routeFetch({});
    await expect(
      fetchGreenhouseBoardDescriptions(BOARD, new Set([link(1)])),
    ).rejects.toBeInstanceOf(HttpError);
  });
});
