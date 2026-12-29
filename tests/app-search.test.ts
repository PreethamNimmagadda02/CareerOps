import { describe, expect, it } from "vitest";

import { searchFilter } from "../web/lib/app-search.ts";

const app = (fields: object) => ({
  company: "Acme",
  role: "Backend Engineer",
  location: null,
  notes: null,
  status: "Evaluated",
  otherPlaces: [],
  ...fields,
});

describe("searchFilter", () => {
  it("finds a name typed with or without its accents", () => {
    const saoPaulo = app({ location: "São Paulo, Brazil" });
    for (const typed of ["sao paulo", "São Paulo", "SÃO", "  sao  paulo "]) {
      expect(searchFilter(typed)(saoPaulo)).toBe(true);
    }
    // And the other way round: accents typed, none stored.
    expect(searchFilter("são")(app({ location: "Sao Paulo" }))).toBe(true);
    expect(searchFilter("strasse")(app({ company: "Straße 7 GmbH" }))).toBe(true);
    expect(searchFilter("lodz")(app({ location: "Łódź" }))).toBe(true);
    expect(searchFilter("東京")(app({ location: "東京都" }))).toBe(true);
  });

  it("finds a job by the other places it is open in", () => {
    const one = app({
      location: "Remote",
      otherPlaces: [{ url: "https://jobs.test/1", place: "Kraków, Poland" }],
    });
    expect(searchFilter("krakow")(one)).toBe(true);
    expect(searchFilter("jobs.test")(one)).toBe(false);
  });

  it("looks in the company, role, location, notes and status", () => {
    const one = app({ location: "Lagos", notes: "Ask Chidi", status: "Interview" });
    for (const typed of ["acm", "BACKEND", "lagos", "chidi", "interview"]) {
      expect(searchFilter(typed)(one)).toBe(true);
    }
    expect(searchFilter("nairobi")(one)).toBe(false);
    // One field at a time: words from two fields don't join up.
    expect(searchFilter("acme backend")(one)).toBe(false);
  });

  it("keeps every job for an empty search", () => {
    for (const typed of ["", "   "]) expect(searchFilter(typed)(app({}))).toBe(true);
  });
});
