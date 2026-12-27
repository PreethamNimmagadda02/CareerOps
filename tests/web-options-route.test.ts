import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Today's listings come from the shared cache; here it holds two titles.
vi.mock("../web/lib/kv.ts", () => ({
  cacheGetJSON: vi.fn(async () => ["Développeur Backend", "Backend Engineer"]),
  cacheSetJSON: vi.fn(),
}));

import { GET } from "../web/app/api/options/route.ts";
import { MAX_SHOWN, type Option } from "../web/lib/options/match.ts";

const fetched = vi.fn();
beforeEach(() => {
  fetched.mockReset();
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => vi.unstubAllGlobals());

async function ask(query: Record<string, string>): Promise<{ status: number; options: Option[] }> {
  const res = await GET(new Request(`http://x/api/options?${new URLSearchParams(query)}`));
  const body: unknown = await res.json();
  return { status: res.status, options: Array.isArray(body) ? (body as Option[]) : [] };
}

describe("GET /api/options", () => {
  it("answers from the app's own lists: nothing typed leaves it", async () => {
    for (const list of ["places", "homes", "workplaces", "titles", "avoid", "zones", "skills"]) {
      const { status, options } = await ask({ list, q: "ban", near: "India" });
      expect(status, list).toBe(200);
      expect(options.length, list).toBeGreaterThan(0);
    }
    for (const list of ["fields", "schools", "companies", "certificates", "issuers", "degrees"]) {
      expect((await ask({ list, q: "a" })).options.length, list).toBeGreaterThan(0);
    }
    expect(fetched).not.toHaveBeenCalled();
  });

  it("lists the places of the user's country first, from a country or a home", async () => {
    for (const near of ["India", "IN", "Pune, India", "Bengaluru, Karnataka, India"]) {
      const { options } = await ask({ list: "places", q: "hyd", near });
      expect(options[0], near).toMatchObject({ value: "Hyderabad, India", label: "Hyderabad" });
    }
    const { options } = await ask({ list: "places", q: "", near: "Nowhere" });
    expect(options.every(({ detail }) => detail === "Country")).toBe(true);
  });

  it("lists the skills of the group's own kind first", async () => {
    const open = async (group: string) =>
      (await ask({ list: "skills", q: "", group })).options[0]?.value;
    expect(await open("databases")).toBe("SQL");
    expect(await open("people")).toBe("Communication");
    expect(await open("nope")).toBe(await open(""));
  });

  it("goes by the skills already in the group when there is no kind", async () => {
    const res = await GET(
      new Request("http://localhost/api/options?list=skills&q=&like=Prometheus&like=Grafana"),
    );
    const options = (await res.json()) as { detail?: string }[];
    expect(options[0]?.detail).toBe("Cloud and DevOps");
  });

  it("adds today's listings to the titles", async () => {
    const { options } = await ask({ list: "titles", q: "developpeur" });
    expect(options).toContainEqual({ value: "Développeur Backend", detail: "In today's listings" });
    const backend = (await ask({ list: "titles", q: "backend eng" })).options;
    expect(backend.filter(({ value }) => value === "Backend Engineer")).toHaveLength(1);
  });

  it("offers Remote for where a job was", async () => {
    expect((await ask({ list: "workplaces", q: "" })).options[0]).toEqual({ value: "Remote" });
    expect((await ask({ list: "workplaces", q: "rem" })).options[0]).toEqual({ value: "Remote" });
    expect((await ask({ list: "workplaces", q: "wfh" })).options[0]).toEqual({ value: "Remote" });
    const pune = (await ask({ list: "workplaces", q: "pune", near: "India" })).options;
    expect(pune[0]?.value).toBe("Pune, India");
    expect(pune.map(({ value }) => value)).not.toContain("Remote");
    // A home is a place to live: nobody lives in "Remote".
    expect((await ask({ list: "homes", q: "rem" })).options[0]?.value).not.toBe("Remote");
  });

  it("finds a school among the companies too, since schools employ people", async () => {
    const { options } = await ask({ list: "companies", q: "indian institute of technology bom" });
    expect(options.map(({ value }) => value)).toContain("Indian Institute of Technology Bombay");
  });

  it("never sends more than a list shows, however little is typed", async () => {
    for (const list of ["places", "titles", "skills", "schools", "companies", "zones"]) {
      for (const q of ["", "a"]) {
        expect((await ask({ list, q })).options.length, list).toBeLessThanOrEqual(MAX_SHOWN);
      }
    }
  });

  it("refuses a list it doesn't have", async () => {
    for (const list of ["", "nope", "__proto__", "constructor"]) {
      expect((await ask({ list, q: "a" })).status, list).toBe(404);
    }
    const res = await GET(new Request("http://x/api/options"));
    expect(res.status).toBe(404);
  });

  it("reads only the start of a very long text", async () => {
    const { status, options } = await ask({ list: "skills", q: `python${"x".repeat(5000)}` });
    expect(status).toBe(200);
    expect(options).toEqual([]);
  });

  it("lets the browser keep an answer, and nobody else", async () => {
    const res = await GET(new Request("http://x/api/options?list=degrees&q="));
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=600");
  });
});
