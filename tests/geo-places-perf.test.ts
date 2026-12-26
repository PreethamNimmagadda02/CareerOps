import { describe, expect, it } from "vitest";

import { clearPlaceCache, placeInfo } from "../src/lib/geo/places.js";
import { BASE_PLACES, LOCATION_SAMPLES } from "./helpers/location-samples.js";

// Its own file, so the first test runs on a cold index: the index build is counted.

function readAll(): number {
  const start = performance.now();
  for (let at = 0; at < 10_000; at += 1)
    placeInfo(LOCATION_SAMPLES[at % LOCATION_SAMPLES.length] ?? "");
  return performance.now() - start;
}

describe("placeInfo speed", () => {
  it("builds 200 distinct inputs", () => {
    expect(BASE_PLACES).toHaveLength(40);
    expect(new Set(LOCATION_SAMPLES).size).toBe(200);
  });

  it("reads 10,000 locations (200 distinct) in under a second, index build included", () => {
    clearPlaceCache();
    expect(readAll()).toBeLessThan(1000);
  });

  it("answers repeats from memory", () => {
    expect(readAll()).toBeLessThan(100);
  });
});
