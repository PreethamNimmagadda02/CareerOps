import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { CITIES } from "../src/lib/geo/cities.js";
import { nameKey } from "../src/lib/geo/fold.js";
import { searchFilter } from "../web/lib/app-search.ts";
import { otherCityNames } from "../web/lib/city-names.ts";

/** Whether typing `typed` finds a job listed at `location`, as the server sends the row. */
function finds(typed: string, location: string): boolean {
  return searchFilter(typed)({
    company: "Acme",
    role: "Backend Engineer",
    location,
    notes: null,
    status: "Evaluated",
    cityNames: otherCityNames(location),
    otherPlaces: [],
  });
}

describe("a job is found by any name of its city", () => {
  it.each([
    [
      ["Munich", "München", "Muenchen", "munchen", "MUNICH"],
      ["München", "Munich, Germany"],
    ],
    [
      ["Bangalore", "Bengaluru", "बेंगलुरु", "ಬೆಂಗಳೂರು"],
      ["Bengaluru, Karnataka, India", "Bangalore"],
    ],
    [
      ["Cologne", "Köln", "Koeln", "koln"],
      ["Köln", "Cologne, Germany"],
    ],
    [
      ["Vienna", "Wien"],
      ["Wien, Österreich", "Vienna, Austria", "Vienna"],
    ],
    [
      ["Tokyo", "東京"],
      ["東京都港区", "東京", "Tokyo, Japan", "Remote - Tokyo"],
    ],
    [
      ["Seoul", "서울"],
      ["서울특별시", "Seoul"],
    ],
    [
      ["Mumbai", "Bombay"],
      ["Mumbai", "Bombay, India"],
    ],
    [
      ["København", "Copenhagen"],
      ["Copenhagen", "København"],
    ],
    [["Köln", "Munich"], ["Cologne / München"]],
    [
      ["NYC", "new york"],
      ["New York, NY", "NYC"],
    ],
    [
      ["SF", "san francisco"],
      ["San Francisco, CA", "SF or Remote (US)"],
    ],
  ])("%j finds %j", (typed, locations) => {
    for (const name of typed) {
      for (const location of locations) {
        expect(finds(name, location), `${name} in ${location}`).toBe(true);
      }
    }
  });

  it("finds it while the name is still being typed", () => {
    for (const typed of ["bang", "Banga", "bangalor"]) expect(finds(typed, "Bengaluru")).toBe(true);
    expect(finds("mun", "München")).toBe(true);
    expect(finds("unich", "München")).toBe(false);
  });
});

describe("a shared name doesn't list jobs in other places", () => {
  it.each([
    ["Paris", ["London", "Lyon, France", "Austin, TX", "Remote - France"]],
    // The city abroad has another name; the town that shares its English one hasn't.
    ["Wien", ["Vienna, VA", "Vienna, Virginia, United States"]],
    ["Firenze", ["Florence, SC"]],
    ["Köln", ["Cologne, MN"]],
    ["Warszawa", ["Warsaw, IN"]],
    ["Москва", ["Moscow, ID"]],
    ["Αθήνα", ["Athens, GA"]],
    // The bare name could be either city's, so neither's other names are added.
    ["Newcastle upon Tyne", ["Newcastle", "Newcastle, NSW"]],
    ["الإسكندرية", ["Alexandria", "Alexandria, VA"]],
    // Another city's name begins or sits inside one of these.
    ["Santiago", ["Querétaro, Mexico"]],
    ["Kobe", ["Copenhagen"]],
    ["京都", ["Tokyo"]],
    ["Jakarta", ["Yogyakarta"]],
  ])("%s", (typed, locations) => {
    for (const location of locations) {
      expect(finds(typed, location), `${typed} in ${location}`).toBe(false);
    }
  });

  it("holds for every city in the table: a name finds only the cities that have it", () => {
    const places = CITIES.map((city) => {
      const location = `${city.names[0]}`;
      return { city, location, extra: otherCityNames(location) };
    });
    const wrong: string[] = [];
    for (const typed of new Set(CITIES.flatMap((city) => city.names))) {
      const found = searchFilter(typed);
      for (const { city, location, extra } of places) {
        // Only what the added names find: the location's own text is searched as it always was.
        const blank = { company: "", role: "", location: null, notes: null, status: "" };
        const row = { ...blank, otherPlaces: [] };
        if (!extra || !found({ ...row, cityNames: extra })) continue;
        const own = city.names.some((name) => nameKey(name).startsWith(nameKey(typed)));
        const another = CITIES.some(
          (other) =>
            other !== city &&
            !city.names.some((name) => nameKey(name) === nameKey(typed)) &&
            other.names.some((name) => nameKey(name) === nameKey(typed)),
        );
        if (!own || another) wrong.push(`${typed} finds ${location}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("otherCityNames", () => {
  it("sends only what the location doesn't say already", () => {
    expect(otherCityNames("Munich")).toEqual({ names: ["München", "Muenchen"] });
    expect(otherCityNames("München (Munich)")).toEqual({ names: ["Muenchen"] });
    expect(otherCityNames("København")).toEqual({ names: ["Copenhagen"] });
    expect(otherCityNames("Copenhagen")).toEqual({ names: [], whole: ["København"] });
    for (const none of [null, "", "Remote", "Austin, TX", "Leeds, UK", "Cedar Park, TX"]) {
      expect(otherCityNames(none), String(none)).toBeUndefined();
    }
  });

  it("is unmoved by junk", () => {
    expect(otherCityNames("München ".repeat(2_000))).toEqual({ names: ["Munich", "Muenchen"] });
    expect(otherCityNames("\u0000}{][".repeat(500))).toBeUndefined();
  });
});

describe("the dashboard bundle", () => {
  it("doesn't take in the place tables", () => {
    const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(file, "utf8");
      for (const [, clause, from] of source.matchAll(
        /^(?:import|export)\s+(?!type\b)([^;]*?)\s*from\s+"([^"]+)"/gm,
      )) {
        // `import { type A, type B }` brings in no code.
        const named = /^\{([^}]*)\}$/.exec(clause ?? "")?.[1];
        if (named?.split(",").every((name) => /^\s*(?:type\s|$)/.test(name))) continue;
        const base = from!.startsWith("@/")
          ? path.join(root, "web", from!.slice(2))
          : from!.startsWith(".")
            ? path.join(path.dirname(file), from!)
            : null;
        if (base === null) continue;
        const target = [base, base.replace(/\.js$/, ".ts"), `${base}.ts`, `${base}.tsx`].find(
          (candidate) => /\.tsx?$/.test(candidate) && existsSync(candidate),
        );
        if (target) visit(target);
      }
    };
    visit(path.join(root, "web/components/dashboard.tsx"));

    const files = [...seen].map((file) => path.relative(root, file));
    expect(files).toContain(path.join("web", "lib", "app-search.ts"));
    for (const table of ["cities", "places", "subdivisions", "countries"]) {
      expect(files).not.toContain(path.join("src", "lib", "geo", `${table}.ts`));
    }
  });
});
