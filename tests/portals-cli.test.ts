import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runCli } from "./helpers/run-cli.js";

// What the portals CLI does with its arguments. The import itself is covered in
// tests/portals-import.test.ts; here every reader and writer is a mock, so
// nothing reaches a file or Postgres.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  readFileSync: vi.fn(),
  importPortals: vi.fn(),
  portalCount: vi.fn(),
  portalSeedsFrom: vi.fn(),
  portal: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb, db: { portal: m.portal } }));
vi.mock("../src/lib/portals-db.js", () => ({
  importPortals: m.importPortals,
  portalCount: m.portalCount,
  portalSeedsFrom: m.portalSeedsFrom,
}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    default: { ...actual, readFileSync: m.readFileSync },
    readFileSync: m.readFileSync,
  };
});

const load = () => import("../src/cli/portals.ts");
const run = (...argv: string[]) => runCli(load, argv, m.closeDb);

const ACME = { id: 1, name: "Acme", careersUrl: "https://jobs.ashbyhq.com/acme", api: null };

beforeEach(() => {
  vi.resetAllMocks();
  m.readFileSync.mockReturnValue("[]");
  m.portalSeedsFrom.mockReturnValue([]);
  m.importPortals.mockResolvedValue({ added: [], existing: [], invalid: 0 });
  m.portalCount.mockResolvedValue(1);
  m.portal.findMany.mockResolvedValue([]);
  m.portal.findFirst.mockResolvedValue(ACME);
  m.portal.count.mockResolvedValue(1);
  m.portal.create.mockResolvedValue(ACME);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** No file was read and nothing in the database was read or written. */
function expectUntouched(): void {
  expect(m.readFileSync).not.toHaveBeenCalled();
  expect(m.importPortals).not.toHaveBeenCalled();
  expect(m.portalCount).not.toHaveBeenCalled();
  for (const call of Object.values(m.portal)) expect(call).not.toHaveBeenCalled();
}

describe("portals refuses arguments it doesn't know", () => {
  it('fails fast on the typo "--dryrun", before the file is read or anything is added', async () => {
    const { exitCode, lines } = await run("import", "scripts/portals.json", "--dryrun");
    expect(exitCode).toBe(1);
    expect(lines.join("\n")).toContain('"--dryrun" isn\'t an option of "import"');
    expectUntouched();
  });

  it.each(["-dry-run", "\u2013dry-run", "\u2014dry-run"])(
    "fails fast on %j, a dry run typed with the wrong dash",
    async (typed) => {
      const { exitCode, lines } = await run("import", "scripts/portals.json", typed);
      expect(exitCode).toBe(1);
      expect(lines.join("\n")).toContain(`"${typed}" isn't an option`);
      expectUntouched();
    },
  );

  it('fails fast on "--dry-run=true", which takes no value', async () => {
    const { exitCode, lines } = await run("import", "scripts/portals.json", "--dry-run=true");
    expect(exitCode).toBe(1);
    expect(lines.join("\n")).toContain('"--dry-run" takes no value');
    expectUntouched();
  });

  it('fails fast on "--url=…", saying to write it with a space', async () => {
    const { exitCode, lines } = await run("update", "--name", "Acme", "--url=https://acme.dev");
    expect(exitCode).toBe(1);
    expect(lines.join("\n")).toContain('"--url https://acme.dev"');
    expectUntouched();
  });

  // --dry-run is an option of import alone: these would have written for real.
  it.each([
    ["list", ["--json", "--disable"]],
    ["count", ["--json"]],
    ["add", ["--name", "Acme", "--careers-url", "https://acme.dev"]],
    ["update", ["--name", "Acme", "--url", "https://acme.dev", "--dry-run"]],
    ["delete", ["--name", "Acme", "--dry-run"]],
    ["enable", ["--name", "Acme", "--dry-run"]],
    ["disable", ["--name", "Acme", "--dry-run"]],
    ["import", ["scripts/portals.json", "--dry-run", "--force"]],
  ])("fails fast in %s on an option it doesn't have", async (sub, rest) => {
    const { exitCode, lines } = await run(sub, ...rest);
    expect(exitCode).toBe(1);
    expect(lines.join("\n")).toContain("isn't an option");
    expectUntouched();
  });
});

describe("portals still runs with the options it knows", () => {
  it("import --dry-run reads the file and only reports", async () => {
    const { exitCode, lines } = await run("import", "scripts/portals.json", "--dry-run");
    expect(exitCode).toBe(0);
    expect(m.readFileSync).toHaveBeenCalledWith("scripts/portals.json", "utf8");
    expect(m.importPortals).toHaveBeenCalledWith([], { dryRun: true });
    expect(lines).toContain("Dry run: nothing was written.");
  });

  it("import without it adds the companies", async () => {
    expect((await run("import", "scripts/portals.json")).exitCode).toBe(0);
    expect(m.importPortals).toHaveBeenCalledWith([], { dryRun: false });
  });

  it("list, count, delete, enable and disable", async () => {
    expect((await run("list", "--disabled")).exitCode).toBe(0);
    expect(m.portal.findMany).toHaveBeenCalledWith({ where: undefined, orderBy: { name: "asc" } });
    expect((await run("count")).exitCode).toBe(0);
    expect((await run("delete", "--name", "Acme")).exitCode).toBe(0);
    expect(m.portal.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    for (const [sub, enabled] of [
      ["enable", true],
      ["disable", false],
    ] as const) {
      expect((await run(sub, "--name", "Acme")).exitCode).toBe(0);
      expect(m.portal.update).toHaveBeenLastCalledWith({ where: { id: 1 }, data: { enabled } });
    }
  });

  it("add and update take every field, and an empty legal name clears it", async () => {
    m.portal.findFirst.mockResolvedValueOnce(null);
    const url = "https://jobs.ashbyhq.com/acme";
    const fields = ["--name", "Acme", "--url", url, "--api", "https://api.acme.dev"];
    expect((await run("add", ...fields, "--employer-name", "Acme Inc.")).exitCode).toBe(0);
    const data = { careersUrl: url, api: "https://api.acme.dev" };
    expect(m.portal.create).toHaveBeenCalledWith({
      data: { ...data, name: "Acme", employerName: "Acme Inc.", enabled: true },
    });
    expect((await run("update", ...fields, "--employer-name", "")).exitCode).toBe(0);
    expect(m.portal.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: { ...data, employerName: null },
    });
  });
});
