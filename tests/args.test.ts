import { describe, expect, it } from "vitest";

import { Args } from "../src/lib/args.js";

describe("Args.unknownFlags (final review minor 5)", () => {
  const known = ["--source", "--year", "--dry-run"];

  it("lists every argument that looks like a flag but isn't a known one, in order", () => {
    const args = new Args(["--dryrun", "file.csv", "--year=2025", "--source", "uscis", "--"]);
    expect(args.unknownFlags(known)).toEqual(["--dryrun", "--year=2025", "--"]);
  });

  it("lists nothing when every flag is known, and never a file or a value", () => {
    const args = new Args(["--source", "uk-register", "a.csv", "--year", "2025", "--dry-run"]);
    expect(args.unknownFlags(known)).toEqual([]);
  });
});

describe("Args.unknownFlags on any dash (re-review minor 5)", () => {
  it.each([
    "-dry-run",
    "\u2013dry-run",
    "\u2014dry-run",
    "\u2010dry-run",
    "\u2212dry-run",
    "-x",
    "-",
  ])("lists %j, which starts with a dash but is no known flag", (typed) => {
    expect(new Args(["a.csv", typed]).unknownFlags(["--dry-run"])).toEqual([typed]);
  });

  it("never lists a file with a dash inside its name", () => {
    expect(new Args(["fy-2025.csv", "./-odd.csv"]).unknownFlags(["--dry-run"])).toEqual([]);
  });
});
