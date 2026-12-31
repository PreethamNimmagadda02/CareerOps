import { describe, expect, it } from "vitest";
import { countryOfAddress, movedTo, withHome } from "../src/lib/home-country.js";

describe("countryOfAddress", () => {
  it.each([
    ["Hyderabad, India", "India"],
    ["India", "India"],
    ["Berlin", "Germany"],
    ["Austin, TX", "United States"],
    ["", null],
    ["Remote", null],
    ["Not specified", null],
    ["NA", null],
    ["Atlantis", null],
    ["Europe", null],
    ["Berlin or Paris", null],
    [undefined, null],
    [7, null],
  ])("reads %j as %j", (address, country) => {
    expect(countryOfAddress(address)).toBe(country);
  });
});

describe("withHome", () => {
  const profile = (address: string, country: string) => ({
    candidate: { full_name: "Alex", location: address },
    location: { country, city: "Pune" },
  });
  const homeOf = (address: string, country: string) =>
    withHome(profile(address, country)).location.country;

  it("takes the country from the Location when it names another, or none is saved", () => {
    const moved = withHome(profile("Berlin, Germany", "India")).location;
    expect(moved).toEqual({ country: "Germany", city: "" });
    expect(homeOf("Pune, India", "")).toBe("India");
    expect(withHome(profile("Pune, India", "")).location.city).toBe("Pune");
  });

  it("leaves a saved country that already holds it as it is written", () => {
    for (const saved of ["India", "IN", "Pune", "India, Germany"]) {
      expect(homeOf("Pune, India", saved)).toBe(saved);
    }
  });

  it("keeps the saved country when the Location names none, or more than one", () => {
    for (const address of ["", "Remote", "Atlantis", "Berlin or Paris"]) {
      const stored = profile(address, "India");
      expect(withHome(stored)).toBe(stored);
    }
  });

  it("doesn't change the profile it is given, and takes one with parts missing", () => {
    const stored = profile("Pune, India", "France");
    withHome(stored);
    expect(stored.location.country).toBe("France");
    expect(withHome({})).toEqual({});
    expect(withHome({ candidate: null, location: "x" })).toEqual({
      candidate: null,
      location: "x",
    });
    expect(withHome({ candidate: { location: "Pune, India" } })).toEqual({
      candidate: { location: "Pune, India" },
      location: { country: "India" },
    });
  });
});

describe("movedTo", () => {
  const saved = {
    country: "India",
    city: "Pune",
    timezone: "Asia/Kolkata",
    work_countries: ["IN"],
  };

  it("gives the country a changed Location names, or none, and lets go of the old city", () => {
    expect(movedTo(saved, "Berlin, Germany")).toEqual({ ...saved, country: "Germany", city: "" });
    for (const address of ["", "Remote", "Atlantis"]) {
      expect(movedTo(saved, address)).toEqual({ ...saved, country: "", city: "" });
    }
    expect(movedTo(undefined, "Berlin")).toEqual({ country: "Germany", city: "" });
  });
});
