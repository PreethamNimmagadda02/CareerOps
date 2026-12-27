import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchGreenhouseDescription, greenhouseJobApiUrl } from "../src/lib/sources/greenhouse.js";
import { HttpError } from "../src/lib/sources/http.js";
import { routeFetch } from "./helpers/fetch-routes.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A posting's `source`: the board address the scan read it from. */
const BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
const JOB_API = `${BOARD}/8405589`;

describe("greenhouseJobApiUrl", () => {
  it.each([
    // An employer's own careers page: the id rides in `gh_jid`.
    ["https://www.acme.test/company/careers/departments/job.8405589?gh_jid=8405589", JOB_API],
    ["https://www.acme.test/open-positions/?gh_jid=8405589", JOB_API],
    ["https://careers.acme.test/jobs?team=eng&gh_jid=8405589#apply", JOB_API],
    // Greenhouse's own pages: the number after /jobs/.
    ["https://job-boards.greenhouse.io/acme/jobs/8405589", JOB_API],
    ["https://boards.greenhouse.io/acme/jobs/8405589?gh_src=abc", JOB_API],
    ["https://job-boards.eu.greenhouse.io/acme/jobs/8405589/", JOB_API],
  ])("finds the job in %s", (link, expected) => {
    expect(greenhouseJobApiUrl(BOARD, link)).toBe(expected);
  });

  it.each([
    ["a link with no id", "https://www.acme.test/careers/senior-engineer"],
    ["an id that isn't a number", "https://www.acme.test/careers?gh_jid=8405589abc"],
    ["an empty id", "https://www.acme.test/careers?gh_jid="],
    // A number after /jobs/ on another site is that site's own, not Greenhouse's.
    ["a /jobs/ number on another site", "https://www.acme.test/jobs/8405589"],
    ["a site that only ends like Greenhouse", "https://notgreenhouse.io/acme/jobs/8405589"],
    ["no link at all", ""],
    ["text that is no link", "not a url"],
  ])("has no address for %s", (_what, link) => {
    expect(greenhouseJobApiUrl(BOARD, link)).toBeNull();
  });

  it.each([
    ["a Lever board", "https://api.lever.co/v0/postings/acme?mode=json"],
    ["a careers page", "https://www.acme.test/careers"],
    ["a board address with more after it", `${BOARD}?content=true`],
    [
      "another host with the same path",
      "https://boards-api.greenhouse.io.evil.test/v1/boards/acme/jobs",
    ],
    ["a job added by hand", ""],
  ])("has no address for a posting from %s", (_what, source) => {
    expect(
      greenhouseJobApiUrl(source, "https://job-boards.greenhouse.io/acme/jobs/8405589"),
    ).toBeNull();
  });

  it("takes the id from the link and never the board from it", () => {
    // The board asked is the one the scan read the posting from.
    expect(greenhouseJobApiUrl(BOARD, "https://job-boards.greenhouse.io/other/jobs/7")).toBe(
      `${BOARD}/7`,
    );
  });
});

describe("fetchGreenhouseDescription", () => {
  const LINK = "https://www.acme.test/open-positions/?gh_jid=8405589";

  it("gives the title, the place and the description as text", async () => {
    // Greenhouse sends the description as HTML with its own markup escaped.
    const fetchMock = routeFetch({
      [JOB_API]: {
        body: {
          title: "Senior Backend Engineer",
          location: { name: "Bengaluru, India" },
          content:
            "&lt;h3&gt;About the role&lt;/h3&gt;&lt;p&gt;You will build R&amp;amp;D tools.&lt;/p&gt;" +
            "&lt;ul&gt;&lt;li&gt;5+ years of experience&lt;/li&gt;&lt;li&gt;Go&lt;/li&gt;&lt;/ul&gt;",
        },
      },
    });
    expect(await fetchGreenhouseDescription(BOARD, LINK)).toBe(
      "Senior Backend Engineer\nBengaluru, India\n\nAbout the role\nYou will build R&D tools.\n\n" +
        "- 5+ years of experience\n- Go",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(JOB_API);
  });

  it("gives the description alone when the answer has no title or place", async () => {
    routeFetch({
      [JOB_API]: { body: { content: "&lt;p&gt;Only this.&lt;/p&gt;", location: null } },
    });
    expect(await fetchGreenhouseDescription(BOARD, LINK)).toBe("Only this.");
  });

  it.each([
    ["no description", { title: "Engineer" }],
    ["an empty one", { title: "Engineer", content: "" }],
    ["markup with no text", { title: "Engineer", content: "&lt;div&gt;&lt;br&gt;&lt;/div&gt;" }],
    ["a description that isn't text", { title: "Engineer", content: ["x"] }],
    ["an answer that is no job", null],
  ])("is null for %s", async (_what, body) => {
    routeFetch({ [JOB_API]: { body } });
    expect(await fetchGreenhouseDescription(BOARD, LINK)).toBeNull();
  });

  it("asks nothing for a posting it has no address for", async () => {
    const fetchMock = routeFetch({});
    expect(await fetchGreenhouseDescription(BOARD, "https://www.acme.test/careers")).toBeNull();
    expect(await fetchGreenhouseDescription("", LINK)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws when the board says the job is gone", async () => {
    routeFetch({}); // every address answers 404
    await expect(fetchGreenhouseDescription(BOARD, LINK)).rejects.toBeInstanceOf(HttpError);
  });
});
