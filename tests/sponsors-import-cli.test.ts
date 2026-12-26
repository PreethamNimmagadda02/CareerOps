import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runCli } from "./helpers/run-cli.js";

// What the sponsors:import CLI does with its arguments. The import itself is
// covered in tests/sponsorship.test.ts; here every reader and writer is a mock,
// so nothing reaches a file or Postgres.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  readFileSync: vi.fn(),
  readSponsorRows: vi.fn(),
  importSponsorship: vi.fn(),
  sponsorImportScope: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));
vi.mock("../src/lib/sponsorship.js", () => ({
  importSponsorship: m.importSponsorship,
  readSponsorRows: m.readSponsorRows,
  sponsorImportScope: m.sponsorImportScope,
}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    default: { ...actual, readFileSync: m.readFileSync },
    readFileSync: m.readFileSync,
  };
});

const load = () => import("../src/cli/sponsors-import.ts");

beforeEach(() => {
  vi.resetAllMocks();
  m.readFileSync.mockReturnValue(Buffer.from(""));
  m.readSponsorRows.mockReturnValue([]);
  m.sponsorImportScope.mockReturnValue({ country: "US", source: "uscis-h1b" });
  m.importSponsorship.mockResolvedValue(0);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Nothing was read, checked or written. */
function expectUntouched(): void {
  expect(m.readFileSync).not.toHaveBeenCalled();
  expect(m.sponsorImportScope).not.toHaveBeenCalled();
  expect(m.importSponsorship).not.toHaveBeenCalled();
}

describe("sponsors:import refuses arguments it doesn't know (final review minor 5)", () => {
  it('fails fast on the typo "--dryrun", before anything is read or imported', async () => {
    const run = await runCli(load, ["data/uscis/fy2025.csv", "--dryrun"], m.closeDb);
    expect(run.exitCode).toBe(1);
    expect(run.lines.join("\n")).toContain('"--dryrun" isn\'t an option');
    expectUntouched();
  });

  it('fails fast on "--year=2025", saying to write "--year 2025"', async () => {
    const run = await runCli(
      load,
      ["--source", "uk-register", "--year=2025", "sponsors.csv", "--dry-run"],
      m.closeDb,
    );
    expect(run.exitCode).toBe(1);
    expect(run.lines.join("\n")).toContain('"--year 2025"');
    expectUntouched();
  });

  it('fails fast on "--dry-run=true", which takes no value', async () => {
    const run = await runCli(load, ["sponsors.csv", "--dry-run=true"], m.closeDb);
    expect(run.exitCode).toBe(1);
    expect(run.lines.join("\n")).toContain('"--dry-run" takes no value');
    expectUntouched();
  });

  it.each(["-dry-run", "\u2013dry-run", "\u2014dry-run"])(
    "fails fast on %j, a dry run typed with the wrong dash (re-review minor 5)",
    async (typed) => {
      const run = await runCli(load, ["a.csv", typed], m.closeDb);
      expect(run.exitCode).toBe(1);
      expect(run.lines.join("\n")).toContain(`"${typed}" isn't an option`);
      expectUntouched();
    },
  );

  it("still reads the files and writes nothing on a dry run with known flags", async () => {
    const run = await runCli(
      load,
      ["--source", "uk-register", "--year", "2025", "sponsors.csv", "--dry-run"],
      m.closeDb,
    );
    expect(run.exitCode).toBe(0);
    expect(m.readFileSync).toHaveBeenCalledTimes(1);
    expect(m.readFileSync).toHaveBeenCalledWith("sponsors.csv");
    expect(m.importSponsorship).not.toHaveBeenCalled();
  });
});
