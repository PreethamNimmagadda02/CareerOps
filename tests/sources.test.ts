import { afterEach, describe, expect, it, vi } from "vitest";

import { companiesSafeToRetire, scanCompany } from "../src/lib/scanner.js";
import { ashby } from "../src/lib/sources/ashby.js";
import { greenhouse } from "../src/lib/sources/greenhouse.js";
import { HttpError, fetchJson, fetchText } from "../src/lib/sources/http.js";
import { SOURCES, boardFor, readBoard, readGreenhouseApi } from "../src/lib/sources/index.js";
import { lever } from "../src/lib/sources/lever.js";
import { arr, rec, safeDecode, str } from "../src/lib/sources/shared.js";
import type { JobSource } from "../src/lib/sources/types.js";
import type { Company, Job, ScanResult } from "../src/types.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("job boards", () => {
  it.each([
    ["https://job-boards.greenhouse.io/acme", "greenhouse", "acme"],
    ["https://boards.greenhouse.io/acme/jobs/4012345", "greenhouse", "acme"],
    ["https://jobs.lever.co/acme/6ed76ce8", "lever", "acme"],
    ["https://jobs.ashbyhq.com/acme?utm_source=x", "ashby", "acme"],
    ["HTTPS://JOBS.ASHBYHQ.COM/acme", "ashby", "acme"],
    ["https://jobs.ashbyhq.com/caf%C3%A9", "ashby", "café"],
    ["https://jobs.ashbyhq.com/%E0%A4%A", "ashby", "%E0%A4%A"],
  ])("finds the board and key in a careers URL: %s", (url, id, slug) => {
    const board = boardFor(url);
    expect(board && { id: board.source.id, slug: board.slug }).toEqual({ id, slug });
  });

  it("finds no board in a page that is not one", () => {
    expect(boardFor("https://careers.acme.com/jobs")).toBeNull();
    expect(boardFor("")).toBeNull();
    expect(boardFor(undefined)).toBeNull();
  });
});

describe("job board API URLs", () => {
  it("builds each board's API URL", () => {
    expect(greenhouse.apiUrl("acme")).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs");
    expect(lever.apiUrl("acme")).toBe("https://api.lever.co/v0/postings/acme?mode=json");
    expect(ashby.apiUrl("acme")).toBe("https://api.ashbyhq.com/posting-api/job-board/acme");
  });
});

describe("job board discovery order", () => {
  it("keeps today's discovery order", () => {
    expect(SOURCES.slice(0, 3).map((s) => s.id)).toEqual(["ashby", "lever", "greenhouse"]);
  });
});

describe("a board read in part", () => {
  function jobs(company: string, count: number): Job[] {
    return Array.from({ length: count }, (_, i) => ({
      company,
      title: `Engineer ${i}`,
      url: `https://example.com/${company}/${i}`,
      location: "Remote",
      source: "test",
    }));
  }
  function result(
    name: string,
    method: ScanResult["method"],
    count: number,
    complete?: boolean,
  ): ScanResult {
    return {
      company: { name },
      method,
      jobs: jobs(name, count),
      error: "",
      ...(complete === undefined ? {} : { complete }),
    };
  }

  it("a board read only in part is never proof a posting is gone", () => {
    expect(
      companiesSafeToRetire(
        [result("Acme", "greenhouse", 3, false)],
        [result("Globex", "greenhouse", 5, false)],
      ),
    ).toEqual([]);
    expect(
      companiesSafeToRetire([result("Acme", "greenhouse", 3)], [result("Globex", "greenhouse", 5)]),
    ).toEqual(["Acme", "Globex"]);
  });

  it("holds back only the company that was read in part", () => {
    expect(
      companiesSafeToRetire(
        [result("Acme", "greenhouse", 3, false), result("Initech", "lever", 2, true)],
        [],
      ),
    ).toEqual(["Initech"]);
  });
});

describe("reading a board through its adapter", () => {
  const company: Company = { name: "Acme", careers_url: "https://jobs.lever.co/acme" };

  function stubSource(read: JobSource["fetchJobs"]): JobSource {
    return {
      id: "lever",
      slugFrom: () => "acme",
      apiUrl: (slug) => `https://api.example.test/${slug}`,
      fetchJobs: read,
    };
  }
  const one: Job = {
    company: "Acme",
    title: "Engineer",
    url: "https://example.com/1",
    location: "Remote",
    source: "test",
  };

  it("reports an adapter failure as the board's error, with no jobs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 503, statusText: "Service Unavailable" })),
    );
    const r = await scanCompany(company);
    expect(r).toEqual({
      company,
      method: "lever",
      jobs: [],
      error: "503 Service Unavailable: down",
    });
  });

  it("never throws: whatever an adapter throws becomes the error", async () => {
    const r = await readBoard(
      company,
      stubSource(async () => {
        throw new Error("boom");
      }),
      "acme",
    );
    expect(r).toEqual({ company, method: "lever", jobs: [], error: "boom" });
    const odd = await readBoard(
      company,
      stubSource(async () => {
        throw "not an Error";
      }),
      "acme",
    );
    expect(odd.error).toBe("not an Error");
    expect(odd.jobs).toEqual([]);
  });

  it("marks a partial read, and says nothing for a full one", async () => {
    const partial = await readBoard(
      company,
      stubSource(async () => ({ jobs: [one], complete: false })),
      "acme",
    );
    expect(partial).toEqual({ company, method: "lever", jobs: [one], error: "", complete: false });

    const full = await readBoard(
      company,
      stubSource(async () => ({ jobs: [one], complete: true })),
      "acme",
    );
    expect(full).toEqual({ company, method: "lever", jobs: [one], error: "" });
    expect("complete" in full).toBe(false);
  });

  it("gives the adapter its key and the company", async () => {
    const read = vi.fn(async () => ({ jobs: [], complete: true }));
    await readBoard(company, stubSource(read), "the-key");
    expect(read).toHaveBeenCalledWith("the-key", company);
  });

  it("an explicit API URL wins over the careers URL", async () => {
    const api = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ jobs: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await scanCompany({
      name: "Acme",
      api,
      careers_url: "https://jobs.ashbyhq.com/acme",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(api);
    expect(r.method).toBe("greenhouse");
    expect(r.error).toBe("");
  });

  it("reads an explicit Greenhouse API URL, stamping it as each job's source", async () => {
    const api = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              jobs: [
                {
                  title: "Engineer",
                  absolute_url: "https://acme.test/jobs/1",
                  location: { name: " Remote " },
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    const r = await readGreenhouseApi({ name: "Acme", api }, api);
    expect(r.method).toBe("greenhouse");
    expect(r.jobs).toEqual([
      {
        company: "Acme",
        title: "Engineer",
        url: "https://acme.test/jobs/1",
        location: "Remote",
        source: api,
        postedAt: null,
      },
    ]);
  });

  it("falls back to the careers URL and job id for an Ashby job with no link", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ jobs: [{ id: "abc", title: "Designer", location: "" }] }), {
            status: 200,
          }),
      ),
    );
    const r = await scanCompany({ name: "Acme", careers_url: "https://jobs.ashbyhq.com/acme" });
    expect(r.jobs[0]).toMatchObject({
      url: "https://jobs.ashbyhq.com/acme/abc",
      location: "",
      source: "https://api.ashbyhq.com/posting-api/job-board/acme",
    });
  });

  it("is unsupported when the company has neither an API URL nor a known board", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await scanCompany({ name: "Acme", careers_url: "https://careers.acme.com" });
    expect(r).toEqual({
      company: { name: "Acme", careers_url: "https://careers.acme.com" },
      method: "unsupported",
      jobs: [],
      error: "",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("HTTP helpers", () => {
  it("sends the user agent on a GET and parses the JSON", async () => {
    const fetchMock = vi.fn(async () => new Response('{"a":1}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchJson("https://x.test/a")).resolves.toEqual({ a: 1 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.test/a");
    expect(init.method).toBeUndefined();
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ "user-agent": "career-ops-scan/1.0" });
  });

  it("POSTs a JSON body with JSON headers and the user agent", async () => {
    const fetchMock = vi.fn(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchJson("https://x.test/search", { method: "POST", json: { limit: 20 } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"limit":20}');
    expect(init.headers).toEqual({
      "user-agent": "career-ops-scan/1.0",
      "content-type": "application/json",
      accept: "application/json",
    });
  });

  it("throws an HttpError carrying the status and the first 80 characters of the body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x".repeat(200), { status: 429, statusText: "Too Many Requests" }),
      ),
    );
    const err = await fetchJson("https://x.test/a").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toBeInstanceOf(Error);
    expect((err as HttpError).status).toBe(429);
    expect((err as HttpError).message).toBe(`429 Too Many Requests: ${"x".repeat(80)}`);
  });

  it("reads text, and throws the same HttpError on a bad status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<xml/>", { status: 200 })),
    );
    await expect(fetchText("https://x.test/feed")).resolves.toBe("<xml/>");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 404, statusText: "Not Found" })),
    );
    await expect(fetchText("https://x.test/feed")).rejects.toMatchObject({
      status: 404,
      message: "404 Not Found: nope",
    });
  });
});

describe("shared readers", () => {
  it("str collapses whitespace, keeps finite numbers, and drops anything else", () => {
    expect(str("  Senior \n  Engineer\t")).toBe("Senior Engineer");
    expect(str(42)).toBe("42");
    expect(str(0)).toBe("0");
    for (const v of [NaN, Infinity, null, undefined, {}, [], true]) expect(str(v)).toBe("");
  });

  it("rec gives the object, or an empty one", () => {
    const o = { a: 1 };
    expect(rec(o)).toBe(o);
    for (const v of ["x", 3, null, undefined, [1]]) expect(rec(v)).toEqual({});
  });

  it("arr gives the array, or an empty one", () => {
    const a = [1, 2];
    expect(arr(a)).toBe(a);
    for (const v of ["x", 3, null, undefined, {}]) expect(arr(v)).toEqual([]);
  });

  it("safeDecode decodes, and returns malformed input unchanged", () => {
    expect(safeDecode("caf%C3%A9")).toBe("café");
    expect(safeDecode("%E0%A4%A")).toBe("%E0%A4%A");
  });
});
