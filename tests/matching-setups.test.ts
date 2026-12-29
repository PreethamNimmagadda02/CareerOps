import { describe, expect, it } from "vitest";

import {
  locationMatch,
  normalizeMatchingPrefs,
  placeSetups,
  setupUnstated,
} from "../src/lib/matching.js";
import type { WorkSetup } from "../src/lib/work-setups.js";

const R = "remote";
const H = "hybrid";
const S = "on_site";

function fits(place: string, setups: WorkSetup[], preferred = ["berlin", "munich"]): boolean {
  const prefs = normalizeMatchingPrefs({ preferred_locations: preferred, work_setups: setups });
  return locationMatch(place, prefs).eligible;
}

describe("which setups a job is open to", () => {
  // The place, then whether it fits: remote only, hybrid only, on site only, remote and hybrid,
  // remote and on site, hybrid and on site, all three.
  it.each([
    ["Berlin", 0, 1, 1, 1, 1, 1, 1],
    ["Berlin (Hybrid)", 0, 1, 0, 1, 0, 1, 1],
    ["Berlin (On-site)", 0, 0, 1, 0, 1, 1, 1],
    ["Berlin (Remote)", 1, 0, 0, 1, 1, 0, 1],
    ["Berlin (Remote-friendly)", 1, 1, 1, 1, 1, 1, 1],
    ["Remote", 1, 0, 0, 1, 1, 0, 1],
    ["Berlin (Hybrid); Munich (On-site)", 0, 1, 1, 1, 1, 1, 1],
    ["Berlin (Hybrid); Paris (On-site)", 0, 1, 0, 1, 0, 1, 1],
    ["Paris (Hybrid)", 0, 0, 0, 0, 0, 0, 0],
  ])("%s", (place, ...want) => {
    const sets: WorkSetup[][] = [[R], [H], [S], [R, H], [R, S], [H, S], [R, H, S]];
    expect(sets.map((set) => Number(fits(place, set)))).toEqual(want);
  });

  it("takes a whole country for any setup", () => {
    const each: WorkSetup[][] = [[R], [H], [S]];
    expect(each.map((set) => fits("Germany", set, ["germany"]))).toEqual([true, true, true]);
  });

  it("keeps 'flexible' beside 'remote' open to all, as before", () => {
    const each: WorkSetup[][] = [[R], [H], [S]];
    expect(each.map((set) => fits("Flexible - Germany (Remote)", set, ["germany"]))).toEqual([
      true,
      true,
      true,
    ]);
  });

  it("reads the setups of one place", () => {
    expect(placeSetups("Berlin (Hybrid)")).toEqual([H]);
    expect(placeSetups("Berlin (Remote)")).toEqual([R]);
    expect(placeSetups("Berlin")).toEqual([H, S]);
    expect(placeSetups("Germany")).toEqual([R, H, S]);
  });

  it("reads the older answers the way it always did", () => {
    const old = (matching: object) =>
      normalizeMatchingPrefs({ preferred_locations: ["berlin"], ...matching });
    expect(locationMatch("Berlin", old({ remote_ok: true, remote_only: true })).eligible).toBe(
      false,
    );
    expect(locationMatch("Remote", old({ remote_ok: false })).eligible).toBe(false);
    expect(locationMatch("Berlin (Hybrid)", old({ remote_ok: false })).eligible).toBe(true);
  });
});

describe("setupUnstated", () => {
  it.each([
    ["Berlin", true],
    ["Berlin; Munich", true],
    ["Berlin (Hybrid)", false],
    ["Berlin; Remote", false],
    ["Germany", false],
    ["", false],
  ])("%j: %s", (place, unstated) => {
    expect(setupUnstated(place)).toBe(unstated);
  });
});
