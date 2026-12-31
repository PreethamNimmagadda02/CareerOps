import { describe, expect, it } from "vitest";
import { countryOfAddress, movedTo, resumeHome, withHome } from "../src/lib/home-country.js";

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
  const homeOf = (address: string, country: string, city = "") =>
    withHome({ candidate: { location: address }, location: { country, city } }).location.country;

  it("takes a missing country from the Location, or else from the saved city", () => {
    for (const blank of ["", "Not specified", "NA", "Remote"]) {
      expect(homeOf("Pune, India", blank)).toBe("India");
    }
    expect(homeOf("", "", "Berlin, Germany")).toBe("Germany");
    expect(homeOf("Pune, India", "", "Berlin")).toBe("India");
    expect(withHome({ candidate: { location: "Pune, India" } })).toEqual({
      candidate: { location: "Pune, India" },
      location: { country: "India" },
    });
  });

  it("never replaces a country they gave", () => {
    for (const [address, given] of [
      ["Birmingham", "United States"],
      ["Hyderabad", "Pakistan"],
      ["Pune, India", "Germany"],
      ["Pune, India", "IN"],
      ["Pune, India", "India, Germany"],
      ["Berlin or Paris", "India"],
      ["", "India"],
    ] as const) {
      const stored = { candidate: { location: address }, location: { country: given, city: "X" } };
      expect(withHome(stored)).toBe(stored);
    }
  });

  it("leaves it missing when nothing names one country, and takes a profile with parts missing", () => {
    for (const address of ["", "Remote", "Atlantis", "Berlin or Paris"]) {
      expect(homeOf(address, "")).toBe("");
    }
    expect(withHome({})).toEqual({});
    expect(withHome({ candidate: null, location: "x" })).toEqual({
      candidate: null,
      location: "x",
    });
  });

  it("doesn't change the profile it is given", () => {
    const stored = { candidate: { location: "Pune, India" }, location: { country: "" } };
    withHome(stored);
    expect(stored.location.country).toBe("");
  });
});

describe("resumeHome", () => {
  it.each([
    ["Berlin, Germany", "Germany", "Germany"],
    ["Berlin, Germany", "", "Germany"],
    // The address decides when it names a country; a bare city leaves it to the résumé's own.
    ["Berlin, Germany", "India", "Germany"],
    ["Austin, TX", "India", "United States"],
    ["Birmingham", "United States", "United States"],
    ["Birmingham", "US", "United States"],
    ["Pune", "IN", "India"],
    ["Hyderabad", "Pakistan", "Pakistan"],
    ["Remote", "India", "India"],
    ["", "India", "India"],
    ["Remote", "", ""],
  ])("reads %j beside %j as %j", (address, country, home) => {
    expect(resumeHome(address, country)).toBe(home);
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
