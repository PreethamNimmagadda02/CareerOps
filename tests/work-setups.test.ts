import { describe, expect, it } from "vitest";

import { setupsOf, statedThere, WORK_SETUPS } from "../src/lib/work-setups.js";

describe("setupsOf", () => {
  it.each([
    [undefined, ["remote", "hybrid", "on_site"]],
    [null, ["remote", "hybrid", "on_site"]],
    [{}, ["remote", "hybrid", "on_site"]],
    [{ remote_ok: true }, ["remote", "hybrid", "on_site"]],
    [{ remote_ok: true, remote_only: true }, ["remote"]],
    [{ remote_only: true }, ["remote"]],
    [{ remote_ok: false }, ["hybrid", "on_site"]],
    [{ remote_ok: false, remote_only: true }, ["hybrid", "on_site"]],
    [{ work_setups: ["on_site", "remote", "remote"] }, ["remote", "on_site"]],
    [{ work_setups: ["hybrid"], remote_ok: false }, ["hybrid"]],
    [{ work_setups: [] }, ["remote", "hybrid", "on_site"]],
    [{ work_setups: ["office", 5], remote_ok: false }, ["hybrid", "on_site"]],
  ])("reads %j", (stored, setups) => {
    expect(setupsOf(stored)).toEqual(setups);
  });

  it("gives a list of its own each time", () => {
    setupsOf({}).pop();
    expect(setupsOf({})).toEqual([...WORK_SETUPS]);
  });
});

describe("statedThere", () => {
  it.each([
    ["Berlin (Hybrid)", "hybrid"],
    ["Hybrid/Remote", "hybrid"],
    ["Pune (On-site)", "on_site"],
    ["Onsite - Austin", "on_site"],
    ["In-office, Leeds", "on_site"],
    ["Office-based, Rome", "on_site"],
    ["In person, Oslo", "on_site"],
    ["Hybrid or on-site, Lyon", "hybrid"],
    ["Berlin", null],
    ["Remote", null],
    ["", null],
  ])("%j states %s", (text, setup) => {
    expect(statedThere(text)).toBe(setup);
  });
});
