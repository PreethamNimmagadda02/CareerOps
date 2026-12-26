import { beforeEach, describe, expect, it, vi } from "vitest";

// `importPortals` is what `npm run portals -- import <file>` runs: it creates the companies the
// Portal table doesn't have yet and leaves every existing row exactly as it is. The database is
// mocked here, so nothing reaches Postgres.

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  createMany: vi.fn(),
  update: vi.fn(),
  upsert: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("../src/lib/db.js", () => ({
  db: {
    portal: {
      findMany: m.findMany,
      createMany: m.createMany,
      update: m.update,
      upsert: m.upsert,
      delete: m.delete,
    },
  },
}));

import { importPortals, portalSeedsFrom } from "../src/lib/portals-db.js";

const BITPANDA = {
  name: "Bitpanda",
  careersUrl: "https://job-boards.eu.greenhouse.io/bitpanda",
  api: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  m.findMany.mockResolvedValue([{ name: "Adyen" }]);
  m.createMany.mockImplementation(async ({ data }: { data: unknown[] }) => ({
    count: data.length,
  }));
});

describe("importPortals", () => {
  it("adds only companies the table doesn't have", async () => {
    const result = await importPortals([
      { name: "Adyen", careersUrl: "https://job-boards.greenhouse.io/adyen", api: null },
      { name: "adyen ", careersUrl: "https://job-boards.greenhouse.io/adyen", api: null },
      BITPANDA,
    ]);
    expect(result).toEqual({ added: ["Bitpanda"], existing: ["Adyen"], invalid: 0 });
    expect(m.createMany).toHaveBeenCalledTimes(1);
    expect(m.createMany).toHaveBeenCalledWith({
      data: [
        {
          name: "Bitpanda",
          careersUrl: "https://job-boards.eu.greenhouse.io/bitpanda",
          api: null,
          enabled: true,
        },
      ],
      skipDuplicates: true,
    });
  });

  it("never changes an existing row", async () => {
    await importPortals([
      { name: "Adyen", careersUrl: "https://example.com/new-link", api: "https://example.com/api" },
      BITPANDA,
    ]);
    expect(m.update).not.toHaveBeenCalled();
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.delete).not.toHaveBeenCalled();
  });

  it("a dry run writes nothing", async () => {
    const result = await importPortals([BITPANDA], { dryRun: true });
    expect(m.createMany).not.toHaveBeenCalled();
    expect(result.added).toEqual(["Bitpanda"]);
  });

  it("skips entries without a name or link", async () => {
    const result = await importPortals([
      { name: "", careersUrl: "x", api: null },
      { name: "Acme", careersUrl: null, api: null },
    ]);
    expect(result).toEqual({ added: [], existing: [], invalid: 2 });
    expect(m.createMany).not.toHaveBeenCalled();
  });

  it("counts a name repeated in the input once, the first spelling winning", async () => {
    const result = await importPortals([
      { name: " Bitpanda ", careersUrl: BITPANDA.careersUrl, api: null },
      { name: "BITPANDA", careersUrl: "https://example.com/other", api: null },
    ]);
    expect(result.added).toEqual(["Bitpanda"]);
    expect(m.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ careersUrl: BITPANDA.careersUrl })],
      skipDuplicates: true,
    });
  });

  it("treats a blank name or a blank link as missing", async () => {
    const result = await importPortals([
      { name: "   ", careersUrl: "https://example.com", api: null },
      { name: "Acme", careersUrl: "   ", api: null },
    ]);
    expect(result.invalid).toBe(2);
  });

  it("compares names with the table's case-insensitively", async () => {
    m.findMany.mockResolvedValue([{ name: "MotherDuck" }]);
    const result = await importPortals([
      { name: "motherduck", careersUrl: "https://jobs.ashbyhq.com/motherduck", api: null },
    ]);
    expect(result).toEqual({ added: [], existing: ["motherduck"], invalid: 0 });
  });

  it("writes nothing when every company is already there", async () => {
    const result = await importPortals([
      { name: "Adyen", careersUrl: "https://job-boards.greenhouse.io/adyen", api: null },
    ]);
    expect(result.added).toEqual([]);
    expect(m.createMany).not.toHaveBeenCalled();
  });
});

describe("portalSeedsFrom", () => {
  it("reads a list of entries and keeps what is text", () => {
    expect(
      portalSeedsFrom([
        { name: "A", careersUrl: "https://a.example", api: null },
        { name: "B", careersUrl: "https://b.example", api: "https://api.example" },
      ]),
    ).toEqual([
      { name: "A", careersUrl: "https://a.example", api: null },
      { name: "B", careersUrl: "https://b.example", api: "https://api.example" },
    ]);
  });

  it("turns anything that isn't text into a missing value, so the entry is skipped and counted", () => {
    expect(
      portalSeedsFrom([null, "x", 3, { name: 7, careersUrl: {}, api: 1 }, { name: "A" }]),
    ).toEqual([
      { name: "", careersUrl: null, api: null },
      { name: "", careersUrl: null, api: null },
      { name: "", careersUrl: null, api: null },
      { name: "", careersUrl: null, api: null },
      { name: "A", careersUrl: null, api: null },
    ]);
  });

  it("refuses a file that isn't a list", () => {
    expect(() => portalSeedsFrom({ name: "A" })).toThrow(/list/);
    expect(() => portalSeedsFrom("x")).toThrow(/list/);
  });
});
