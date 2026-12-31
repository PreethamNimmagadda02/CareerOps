import { describe, expect, it } from "vitest";
import type { Profile } from "../src/lib/profile-store.ts";
import { workRights } from "../src/lib/work-rights.ts";
import {
  homeNote,
  locationToSave,
  movedByResume,
  shownLocation,
} from "../web/lib/home-location.ts";
import type { StoredWork } from "../web/lib/work-save.ts";

const stored = (location: StoredWork["location"], address = "Pune, India"): StoredWork => ({
  candidate: { full_name: "Alex", location: address },
  location: { country: "India", city: "Pune", timezone: "Asia/Kolkata", ...location },
  matching: { preferred_locations: ["pune", "austin"] },
});
const rightsOf = (profile: StoredWork) => workRights(profile as Profile);
/** The profile once `address` is saved in the Location box. */
const after = (profile: StoredWork, address: string): StoredWork => ({
  ...profile,
  ...locationToSave(profile, address),
});

describe("the Location shown", () => {
  it("is the address, or else what an older profile has: the city, or the country", () => {
    expect(shownLocation(stored({}))).toBe("Pune, India");
    expect(shownLocation(stored({}, ""))).toBe("Pune");
    expect(shownLocation(stored({ city: "" }, ""))).toBe("India");
    expect(shownLocation(null)).toBe("");
  });

  it("says which home country counts, or asks for one", () => {
    expect(homeNote("India")).toBe("Your home country: India.");
    for (const none of ["", null, undefined]) {
      expect(homeNote(none)).toBe("Add your country, so we can hide jobs that rule you out.");
    }
  });
});

describe("a saved Location", () => {
  it("leaves the home as it is when it wasn't changed", () => {
    // The two disagree, and the country is what they answered.
    const older = stored({ country: "Germany", city: "Berlin" });
    expect(locationToSave(older, "Pune, India")).toEqual({ candidate: older.candidate });
    expect(locationToSave(older, " Pune, India ")).toEqual({ candidate: older.candidate });
  });

  it("moves the home to the country it names, or to none, and stays cleared", () => {
    const moved = after(stored({}), "Berlin, Germany");
    expect(moved.candidate).toEqual({ full_name: "Alex", location: "Berlin, Germany" });
    expect(moved.location).toEqual({ country: "Germany", city: "", timezone: "Asia/Kolkata" });
    const cleared = after(stored({}, ""), "");
    expect(cleared.location).toMatchObject({ country: "", city: "" });
    expect(shownLocation(cleared)).toBe("");
  });

  it("keeps what an older visa status said, read against the country before", () => {
    for (const visa_status of [
      "Citizen",
      "Permanent resident",
      "Authorized to work",
      "No sponsorship required",
      "Indian citizen",
    ]) {
      const before = stored({ visa_status });
      expect(rightsOf(before).countries).toEqual(["IN"]);
      const moved = after(before, "Berlin, Germany");
      expect(rightsOf(moved).countries).toEqual(["IN"]);
      // Nothing was asked about Germany: it hides nothing until they answer.
      expect(rightsOf(moved).unsaid).toContain("DE");
      expect(moved.location).toMatchObject({ visa_status });
    }
  });

  it("adds no answers where there were none, or while the country stays", () => {
    expect(after(stored({}), "Berlin").location).not.toHaveProperty("sponsor_countries");
    const same = after(stored({ visa_status: "Citizen" }), "Mumbai, India");
    expect(same.location).not.toHaveProperty("sponsor_countries");
    expect(rightsOf(same).countries).toEqual(["IN"]);
    const answered = stored({ work_countries: ["IN"], sponsor_countries: ["US"] });
    expect(after(answered, "Berlin").location).toMatchObject({
      work_countries: ["IN"],
      sponsor_countries: ["US"],
    });
  });
});

describe("a résumé in place of the one before", () => {
  const read = (location: string, country: string) => ({
    candidate: { location },
    location: { country },
  });

  it("brings its home with its address, and leaves the answers as they were", () => {
    const before = stored({ visa_status: "Citizen" });
    const moved = movedByResume(before, read("Berlin, Germany", "Germany"), "replace");
    expect(moved?.location).toMatchObject({ country: "Germany", city: "" });
    expect(rightsOf(moved ?? {}).countries).toEqual(["IN"]);
  });

  it("changes nothing with the address it had, without one, or when it only fills blanks", () => {
    const before = stored({ country: "Germany" });
    expect(movedByResume(before, read("Pune, India", "India"), "replace")).toBe(before);
    expect(movedByResume(before, read("", "India"), "replace")).toBe(before);
    expect(movedByResume(before, read("Remote", ""), "replace")).toBe(before);
    expect(movedByResume(before, read("Oslo, Norway", "Norway"), "fill")).toBe(before);
    expect(movedByResume(before, read("Oslo, Norway", "Norway"), "restart")).toBe(before);
    expect(movedByResume(null, read("Oslo, Norway", "Norway"), "replace")).toBeNull();
  });
});
