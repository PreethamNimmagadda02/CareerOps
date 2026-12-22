import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/db.js", () => ({
  db: { $executeRaw: vi.fn() },
}));

import type { Prisma } from "@prisma/client";

import { db } from "../src/lib/db.js";
import {
  employerKey,
  importSponsorship,
  parseDelimited,
  readUscisRows,
  type EmployerYear,
} from "../src/lib/sponsorship.js";

const YEARLY = new URL("./fixtures/uscis-yearly-2023.csv", import.meta.url);
const HUB = new URL("./fixtures/uscis-hub-export.tsv", import.meta.url);

/** The hub's download as USCIS serves it: UTF-16LE with a byte-order mark. */
function hubExport(): Buffer {
  const tsv = readFileSync(HUB, "utf8");
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, "utf16le")]);
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("employerKey", () => {
  it.each([
    ["Stripe, Inc.", "stripe"],
    ["STRIPE INC", "stripe"],
    ["Amazon.com Services LLC", "amazon com services"],
    ["AMAZON COM SERVICES LLC", "amazon com services"],
    ["Acme Holdings Corp.", "acme holdings"],
    ["Foo Co., Ltd.", "foo"],
    ["Widgets L.L.C.", "widgets"],
    ["The Trade Desk, Inc.", "trade desk"],
    ["1-800-FLOWERS.COM, INC.", "1 800 flowers com"],
    ["Ltd", "ltd"],
  ])("normalises employer names: %s -> %s", (name, key) => {
    expect(employerKey(name)).toBe(key);
  });
});

describe("parseDelimited", () => {
  it("reads quoted fields, doubled quotes and CRLF", () => {
    expect(parseDelimited('a,"b, c","say ""hi"""\r\n1,2,3\r\n', ",")).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
  });

  it("keeps delimiters and line breaks inside quotes", () => {
    expect(parseDelimited('"a\nb"\t"c\td"\tx\n', "\t")).toEqual([["a\nb", "c\td", "x"]]);
    expect(parseDelimited('1,"two\r\nlines",3\n', ",")).toEqual([["1", "two\r\nlines", "3"]]);
  });

  it("skips blank lines, adds no row for a trailing newline, and reads a last line with none", () => {
    expect(parseDelimited("a,b\n\n\r\n1,2\n\n", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseDelimited("a,b\n1,2", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseDelimited("", ",")).toEqual([]);
  });

  it("keeps empty fields, including a trailing one", () => {
    expect(parseDelimited("a,,c,\n,,\n", ",")).toEqual([
      ["a", "", "c", ""],
      ["", "", ""],
    ]);
    expect(parseDelimited('"",x\n', ",")).toEqual([["", "x"]]);
  });

  it("treats a quote inside an unquoted field as text", () => {
    // Only a quote that opens a field starts quoting (RFC 4180). A 5" pipe must
    // not swallow the next rows up to the next quote.
    expect(parseDelimited('5" PIPE\tx\nnext\ty\nlast"\tz\n', "\t")).toEqual([
      ['5" PIPE', "x"],
      ["next", "y"],
      ['last"', "z"],
    ]);
  });

  it("reads a large file cell by cell", () => {
    const rowCount = 20_000;
    const lines = Array.from(
      { length: rowCount },
      (_, i) => `${i}\t2025\t"EMPLOYER ${i}, INC"\t54 - Professional, Scientific\tCITY ${i}`,
    );

    const rows = parseDelimited(lines.join("\r\n") + "\r\n", "\t");

    expect(rows).toHaveLength(rowCount);
    expect(rows[0]).toEqual([
      "0",
      "2025",
      "EMPLOYER 0, INC",
      "54 - Professional, Scientific",
      "CITY 0",
    ]);
    expect(rows[12_345]).toEqual([
      "12345",
      "2025",
      "EMPLOYER 12345, INC",
      "54 - Professional, Scientific",
      "CITY 12345",
    ]);
    expect(rows[rowCount - 1]?.[4]).toBe(`CITY ${rowCount - 1}`);
  });
});

describe("readUscisRows", () => {
  it("reads the yearly file and sums an employer's rows per year", () => {
    const rows = readUscisRows(readFileSync(YEARLY));

    expect(rows).toHaveLength(4);
    // The name comes from the row with the most approvals.
    expect(rows).toContainEqual({
      employerKey: "amazon com services",
      employerName: "AMAZON.COM SERVICES LLC",
      fiscalYear: 2023,
      initialApprovals: 140,
      continuingApprovals: 1000,
    });
    expect(rows).toContainEqual(
      expect.objectContaining({
        employerKey: "stripe",
        fiscalYear: 2022,
        initialApprovals: 25,
        continuingApprovals: 35,
      }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ employerKey: "22 miles digital signage", initialApprovals: 1 }),
    );
  });

  it("reads the yearly file with Windows line endings", () => {
    const unix = readFileSync(YEARLY);
    const windows = Buffer.from(unix.toString("utf8").replace(/\n/g, "\r\n"));

    expect(readUscisRows(windows)).toEqual(readUscisRows(unix));
  });

  it("reads the hub export: UTF-16, tabs, padded headers and thousands separators", () => {
    const rows = readUscisRows(hubExport());

    // The fifth row has no employer, so it is skipped.
    expect(rows).toHaveLength(3);
    // Two Stripe rows in FY2025: initial = new employment + new concurrent
    // (90+10, 30+10); continuing = the other four approval columns
    // (50+5+30+10, 1,200).
    expect(rows).toContainEqual({
      employerKey: "stripe",
      employerName: "STRIPE INC",
      fiscalYear: 2025,
      initialApprovals: 140,
      continuingApprovals: 1295,
    });
    expect(rows).toContainEqual(
      expect.objectContaining({
        employerKey: "stripe",
        fiscalYear: 2024,
        initialApprovals: 80,
        continuingApprovals: 60,
      }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ employerKey: "0 age medical spa", initialApprovals: 1 }),
    );
  });

  it("refuses a file it doesn't recognise", () => {
    expect(() => readUscisRows(Buffer.from("name,count\nx,1\n"))).toThrow(
      /Unrecognised USCIS file/,
    );
  });
});

describe("importSponsorship", () => {
  it("saves in batches and replaces a year's figures on re-import", async () => {
    vi.mocked(db.$executeRaw).mockResolvedValueOnce(1000 as never);
    vi.mocked(db.$executeRaw).mockResolvedValueOnce(1000 as never);
    vi.mocked(db.$executeRaw).mockResolvedValueOnce(500 as never);
    const rows: EmployerYear[] = Array.from({ length: 2500 }, (_, i) => ({
      employerKey: `employer ${i}`,
      employerName: `Employer ${i}`,
      fiscalYear: 2025,
      initialApprovals: 1,
      continuingApprovals: 2,
    }));

    const saved = await importSponsorship(rows);

    expect(saved).toBe(2500);
    expect(db.$executeRaw).toHaveBeenCalledTimes(3);
    const [strings, values] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [
      string[],
      Prisma.Sql,
    ];
    const sql = strings.join("?");
    expect(sql).toContain('ON CONFLICT ("employerKey", "fiscalYear") DO UPDATE SET');
    expect(sql).toContain('"initialApprovals" = EXCLUDED."initialApprovals"');
    expect(values.values).toContain("employer 0");
  });

  it("writes nothing for no rows", async () => {
    await expect(importSponsorship([])).resolves.toBe(0);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});
