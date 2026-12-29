import { describe, expect, it } from "vitest";

import { cleanTitle, isUsableTitle } from "../web/lib/job-titles.ts";

describe("job titles from today's listings", () => {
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
});
