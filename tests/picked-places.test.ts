import { describe, expect, it } from "vitest";

import { pickedPlaces } from "../src/lib/picked-places.js";

describe("the countries and regions behind the places a user picked", () => {
  it.each([
    [["berlin", "munich", "germany"], [{ code: "DE", places: ["berlin", "munich"] }]],
    [["austin", "texas"], [{ code: "US", places: ["austin", "texas"] }]],
    // A territory's jobs are its country's.
    [["puerto rico"], [{ code: "US", places: ["puerto rico"] }]],
    [
      ["india", "berlin", "pune"],
      [
        { code: "IN", places: ["pune"] },
        { code: "DE", places: ["berlin"] },
      ],
    ],
    // No table knows the first, the second is in many countries, and the third is no place.
    [["xyzville", "springfield", "remote"], []],
    [undefined, []],
  ])("%j is in %j, and no region", (picked, countries) => {
    expect(pickedPlaces(picked)).toEqual({ countries, regions: [] });
  });

  it('reads "US", which is stored as "us"', () => {
    for (const typed of ["US", "us", " us "]) {
      expect(pickedPlaces([typed]).countries).toEqual([{ code: "US", places: [] }]);
    }
    // Two letters that are also a state's stay open.
    expect(pickedPlaces(["ca", "de", "in"]).countries).toEqual([]);
  });

  it.each([
    ["europe", 58],
    ["eu", 27],
    ["dach", 3],
    ["remote - europe", 58],
  ])("%s is a region of %d countries, and none of them is picked", (name, size) => {
    const { countries, regions } = pickedPlaces([name]);
    expect(countries).toEqual([]);
    expect(regions.map((region) => [region.name, region.members.length])).toEqual([[name, size]]);
  });

  it("keeps a country picked beside its region, and one list for a region written twice", () => {
    const { countries, regions } = pickedPlaces(["europe", "berlin", "Remote - Europe"]);
    expect(countries).toEqual([{ code: "DE", places: ["berlin"] }]);
    expect(regions.map((region) => region.name)).toEqual(["europe"]);
  });
});
