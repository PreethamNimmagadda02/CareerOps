import { describe, expect, it } from "vitest";

import { Args } from "../src/lib/args.js";

describe("Args.unknownFlags (final review minor 5)", () => {
  const known = ["--source", "--year", "--dry-run"];

  it("lists every argument that looks like a flag but isn't a known one, in order", () => {
    const args = new Args(["--dryrun", "file.csv", "--year=2025", "--source", "uscis", "--"]);
    expect(args.unknownFlags(known)).toEqual(["--dryrun", "--year=2025", "--"]);
  });

  it("lists nothing when every flag is known, and never a file or a value", () => {
    const args = new Args([
      "--source",
      "uk-register",
      "a.csv",
      "--year",
      "2025",
      "-x",
      "--dry-run",
    ]);
    expect(args.unknownFlags(known)).toEqual([]);
  });
});
