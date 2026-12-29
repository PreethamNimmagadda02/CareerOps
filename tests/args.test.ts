import { describe, expect, it } from "vitest";

import { numberOr, strictArgs, SWITCH, TEXT } from "../src/lib/args.js";

const parse = (...args: string[]) =>
  strictArgs(args, { source: TEXT, year: TEXT, "dry-run": SWITCH });

describe("strictArgs", () => {
  it("reads values, switches and files, with a space or an equals sign", () => {
    const { values, positionals } = parse("--source", "uk", "fy-2025.csv", "--year=2025", "./-b");
    expect({ ...values }).toEqual({ source: "uk", year: "2025" });
    expect(positionals).toEqual(["fy-2025.csv", "./-b"]);
    expect(parse("--dry-run").values["dry-run"]).toBe(true);
  });

  it.each([
    "--dryrun",
    "--dry-run=true",
    "-dry-run",
    "\u2013dry-run",
    "\u2014dry-run",
    "\u2010dry-run",
    "\u2212dry-run",
    "-x",
    "-",
    "--",
  ])("refuses %j, which is no known flag", (typed) => {
    expect(() => parse("a.csv", typed)).toThrow();
  });

  it("refuses a flag without its value", () => {
    expect(() => parse("--year")).toThrow();
    expect(() => parse("--year", "--dry-run")).toThrow();
  });
});

it("numberOr falls back on a missing value or one that isn't a number", () => {
  expect(numberOr("12", 8)).toBe(12);
  for (const value of [undefined, true, "many"]) expect(numberOr(value, 8)).toBe(8);
});
