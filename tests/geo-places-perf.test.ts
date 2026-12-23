import { describe, expect, it } from "vitest";

import { clearPlaceCache, placeInfo } from "../src/lib/geo/places.js";

// Its own file, so the first test runs on a cold index: the index build is counted.

const BASE_PLACES = [
  "Bangalore",
  "Gurgaon",
  "Mumbai",
  "Tokyo",
  "東京都",
  "大阪",
  "Seoul",
  "上海",
  "Hong Kong",
  "Singapore",
  "Tel Aviv-Yafo",
  "Istanbul",
  "München",
  "Köln",
  "Zürich",
  "Wien",
  "Kraków",
  "Malmö",
  "Lisboa",
  "Milano",
  "Den Haag",
  "Kyiv",
  "București",
  "Москва",
  "Dublin",
  "London",
  "Lagos",
  "Cape Town",
  "San Francisco",
  "New York City",
  "Montréal",
  "Mexico City",
  "São Paulo",
  "Buenos Aires",
  "Sydney",
  "Auckland",
  "Austin, TX",
  "Toronto, CA",
  "Remote (EMEA)",
  "Bay Area, CA",
];

const INPUTS = BASE_PLACES.flatMap((place) => [
  place,
  `${place} (Remote)`,
  `Remote - ${place}`,
  `${place}; London, UK`,
  `Hybrid, ${place}`,
]);

function readAll(): number {
  const start = performance.now();
  for (let at = 0; at < 10_000; at += 1) placeInfo(INPUTS[at % INPUTS.length] ?? "");
  return performance.now() - start;
}

describe("placeInfo speed", () => {
  it("builds 200 distinct inputs", () => {
    expect(BASE_PLACES).toHaveLength(40);
    expect(new Set(INPUTS).size).toBe(200);
  });

  it("reads 10,000 locations (200 distinct) in under a second, index build included", () => {
    clearPlaceCache();
    expect(readAll()).toBeLessThan(1000);
  });

  it("answers repeats from memory", () => {
    expect(readAll()).toBeLessThan(100);
  });
});
