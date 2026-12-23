import { describe, expect, it, vi } from "vitest";

// The route imports these through the web app's "@/" alias, which vitest doesn't resolve.
vi.mock("@/lib/kv", () => ({
  cacheGetJSON: vi.fn(async () => ["Développeur Backend", "Backend Developer"]),
  cacheSetJSON: vi.fn(),
}));
vi.mock("@/lib/job-titles", () => import("../web/lib/job-titles.ts"));

import { GET } from "../web/app/api/job-titles/route.ts";
import { cleanTitle, isUsableTitle, matchTitles } from "../web/lib/job-titles.ts";

describe("job titles", () => {
  it("keeps titles in any language", () => {
    expect(isUsableTitle("Développeur Backend")).toBe(true);
    expect(isUsableTitle("Softwareentwickler")).toBe(true);
    expect(isUsableTitle("ソフトウェアエンジニア")).toBe(true);
    expect(isUsableTitle("ab")).toBe(false);
    expect(isUsableTitle("x".repeat(71))).toBe(false);
  });

  it("cleans titles written with any letters", () => {
    expect(cleanTitle("Acme GmbH: Softwareentwickler (m/w/d)")).toBe("Softwareentwickler");
    expect(cleanTitle("Développeur Backend (H/F)")).toBe("Développeur Backend");
    expect(cleanTitle("Développeur Backend - Montréal, QC")).toBe("Développeur Backend");
  });

  it("finds titles whatever the accents", () => {
    const titles = ["Développeur Backend", "Backend Developer", "Data Engineer"];
    expect(matchTitles(titles, "developpeur")).toEqual(["Développeur Backend"]);
    // Starts-with first, then the shorter title.
    expect(matchTitles(titles, "dév")).toEqual(["Développeur Backend", "Backend Developer"]);
    expect(matchTitles(titles, "back")).toEqual(["Backend Developer", "Développeur Backend"]);
  });

  it("the route answers from cached titles with folded matching", async () => {
    const res = await GET(new Request("http://x/api/job-titles?q=developpeur"));
    expect(await res.json()).toEqual(["Développeur Backend"]);
  });
});
