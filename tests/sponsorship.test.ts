import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/db.js", () => ({
  db: {
    $executeRaw: vi.fn(),
    portal: { findMany: vi.fn() },
    employerSponsorship: { findMany: vi.fn() },
  },
}));

import type { Prisma } from "@prisma/client";

import { db } from "../src/lib/db.js";
import {
  employerKey,
  importSponsorship,
  parseDelimited,
  readNamedListRows,
  readSponsorRows,
  readUkRegisterRows,
  readUscisRows,
  sponsorHistoryFor,
  sponsorHistoryLine,
  sponsorImportScope,
  USCIS_H1B,
  type EmployerYear,
  type SponsorHistory,
  type SponsorImportOptions,
  type SponsorSource,
} from "../src/lib/sponsorship.js";

const YEARLY = new URL("./fixtures/uscis-yearly-2023.csv", import.meta.url);
const HUB = new URL("./fixtures/uscis-hub-export.tsv", import.meta.url);
const UK_REGISTER = new URL("./fixtures/uk-register-sample.csv", import.meta.url);
const SPONSOR_LIST = new URL("./fixtures/sponsor-list-sample.csv", import.meta.url);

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
    expect(sql).toContain(
      'ON CONFLICT ("country", "source", "employerKey", "fiscalYear") DO UPDATE SET',
    );
    expect(sql).toContain('(id, "country", "source", "employerKey", "employerName"');
    expect(sql).toContain('"initialApprovals" = EXCLUDED."initialApprovals"');
    expect(values.values).toContain("employer 0");
    expect(values.values).toContain("US");
    expect(values.values).toContain("uscis-h1b");
  });

  it("saves another country's list under its own country and source", async () => {
    vi.mocked(db.$executeRaw).mockResolvedValueOnce(1 as never);
    const rows: EmployerYear[] = [
      {
        employerKey: "globex",
        employerName: "Globex Ltd",
        fiscalYear: 2026,
        initialApprovals: 0,
        continuingApprovals: 0,
      },
    ];

    await expect(importSponsorship(rows, { country: "GB", source: "uk-register" })).resolves.toBe(
      1,
    );

    const [strings, values] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [
      string[],
      Prisma.Sql,
    ];
    expect(strings.join("?")).toContain(
      'ON CONFLICT ("country", "source", "employerKey", "fiscalYear") DO UPDATE SET',
    );
    expect(values.values).toEqual(expect.arrayContaining(["GB", "uk-register", "globex"]));
    expect(values.values).not.toContain("US");
    expect(values.values).not.toContain("uscis-h1b");
  });

  it("writes nothing for no rows", async () => {
    await expect(importSponsorship([])).resolves.toBe(0);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});

/** A stored US H-1B employer-year, as the db returns it. */
function stored(employerKey: string, fiscalYear: number, initialApprovals: number) {
  return {
    id: `${employerKey}-${fiscalYear}`,
    country: "US",
    source: "uscis-h1b",
    employerKey,
    employerName: employerKey.toUpperCase(),
    fiscalYear,
    initialApprovals,
    continuingApprovals: 10,
  };
}

describe("sponsorHistoryFor", () => {
  it("matches through the portal's employer name first", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([
      { name: "Amazon", employerName: "Amazon.com Services LLC" },
    ] as never);
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
      stored("amazon com services", 2025, 140),
      stored("amazon com services", 2024, 90),
    ] as never);

    const history = await sponsorHistoryFor(["Amazon"], "US");

    expect(history.get("Amazon")).toEqual({
      country: "US",
      source: "uscis-h1b",
      employerName: "AMAZON COM SERVICES",
      fiscalYear: 2025,
      initialApprovals: 140,
      continuingApprovals: 10,
    });
    expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { country: "US", employerKey: { in: ["amazon com services"] } },
      }),
    );
  });

  it("falls back to the company name", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
      stored("stripe", 2025, 140),
    ] as never);

    const history = await sponsorHistoryFor(["Stripe, Inc."], "US");

    expect(history.get("Stripe, Inc.")?.initialApprovals).toBe(140);
    expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { country: "US", employerKey: { in: ["stripe"] } } }),
    );
  });

  it("falls back to the company name for a portal with no employer name", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([
      { name: "Stripe", employerName: null },
      { name: "Plaid", employerName: "" },
    ] as never);
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([] as never);

    await sponsorHistoryFor(["Stripe", "Plaid"], "US");

    expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { country: "US", employerKey: { in: ["stripe", "plaid"] } },
      }),
    );
  });

  it("uses each employer's latest year", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    const newest = stored("stripe", 2025, 140);
    const oldest = stored("stripe", 2023, 30);

    // The query asks for newest first, but the pick must not depend on it.
    for (const rows of [
      [newest, oldest],
      [oldest, newest],
    ]) {
      vi.mocked(db.employerSponsorship.findMany).mockResolvedValue(rows as never);

      const history = await sponsorHistoryFor(["Stripe"], "US");

      expect(history.get("Stripe")).toMatchObject({
        country: "US",
        source: "uscis-h1b",
        fiscalYear: 2025,
        initialApprovals: 140,
      });
    }
  });

  it("gives each company its own employer's year, and leaves out one USCIS has no record of", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
      stored("stripe", 2025, 140),
      stored("plaid", 2023, 12),
    ] as never);

    const history = await sponsorHistoryFor(["Stripe", "Plaid", "Nobody Corp", "Stripe"], "US");

    expect(history.get("Stripe")?.fiscalYear).toBe(2025);
    expect(history.get("Plaid")?.fiscalYear).toBe(2023);
    expect(history.has("Nobody Corp")).toBe(false);
    expect(db.portal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { name: { in: ["Stripe", "Plaid", "Nobody Corp"] } },
      }),
    );
  });

  it("reads only the job's country", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    const register = {
      ...stored("globex", 2026, 0),
      id: "globex-gb-2026",
      country: "GB",
      source: "uk-register",
      employerName: "Globex Ltd",
    };
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([register] as never);

    const history = await sponsorHistoryFor(["Globex"], "GB");

    expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { country: "GB", employerKey: { in: ["globex"] } } }),
    );
    expect(history.get("Globex")).toEqual({
      country: "GB",
      source: "uk-register",
      employerName: "Globex Ltd",
      fiscalYear: 2026,
      initialApprovals: 0,
      continuingApprovals: 10,
    });
  });

  it("asks for the newest year first, and keeps the first row on a tie between two lists", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    const generic = { ...stored("globex", 2026, 0), id: "globex-generic", source: "generic" };
    const register = { ...stored("globex", 2026, 0), id: "globex-uk", source: "uk-register" };
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([generic, register] as never);

    const history = await sponsorHistoryFor(["Globex"], "US");

    expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: [{ fiscalYear: "desc" }, { source: "asc" }] }),
    );
    expect(history.get("Globex")?.source).toBe("generic");
  });

  it("skips the database for an empty page", async () => {
    const history = await sponsorHistoryFor([], "US");

    expect(history.size).toBe(0);
    expect(db.portal.findMany).not.toHaveBeenCalled();
    expect(db.employerSponsorship.findMany).not.toHaveBeenCalled();
  });

  it("never looks up an empty key", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);

    const none = await sponsorHistoryFor(["!!!"], "US");

    expect(none.size).toBe(0);
    expect(db.employerSponsorship.findMany).not.toHaveBeenCalled();

    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
      stored("stripe", 2025, 140),
    ] as never);

    const some = await sponsorHistoryFor(["!!!", "Stripe"], "US");

    expect([...some.keys()]).toEqual(["Stripe"]);
    expect(db.employerSponsorship.findMany).toHaveBeenCalledTimes(1);
    expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { country: "US", employerKey: { in: ["stripe"] } } }),
    );
  });

  describe("final review minor 7: outside the US, the job's own company name too", () => {
    const listed = (employerKey: string, fiscalYear: number, employerName: string) => ({
      ...stored(employerKey, fiscalYear, 0),
      id: `${employerKey}-gb-${fiscalYear}`,
      country: "GB",
      source: "uk-register",
      employerName,
    });

    beforeEach(() => {
      // The portal's legal name is the US one, which the UK register doesn't use.
      vi.mocked(db.portal.findMany).mockResolvedValue([
        { name: "Amazon", employerName: "Amazon.com Services LLC" },
      ] as never);
    });

    it("finds a UK register row under the job's company name", async () => {
      vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
        listed("amazon", 2026, "Amazon UK Services Ltd"),
      ] as never);

      const history = await sponsorHistoryFor(["Amazon"], "GB");

      expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { country: "GB", employerKey: { in: ["amazon com services", "amazon"] } },
        }),
      );
      expect(history.get("Amazon")?.employerName).toBe("Amazon UK Services Ltd");
    });

    it("takes the newer year of the two names, and the legal name's row on a tie", async () => {
      vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
        listed("amazon", 2026, "Amazon UK Services Ltd"),
        listed("amazon com services", 2025, "Amazon.com Services LLC"),
      ] as never);
      expect((await sponsorHistoryFor(["Amazon"], "GB")).get("Amazon")?.fiscalYear).toBe(2026);

      vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
        listed("amazon", 2026, "Amazon UK Services Ltd"),
        listed("amazon com services", 2026, "Amazon.com Services LLC"),
      ] as never);
      expect((await sponsorHistoryFor(["Amazon"], "GB")).get("Amazon")?.employerName).toBe(
        "Amazon.com Services LLC",
      );
    });

    it("leaves the US lookup to the legal name alone", async () => {
      vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([] as never);

      await sponsorHistoryFor(["Amazon"], "US");

      expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { country: "US", employerKey: { in: ["amazon com services"] } },
        }),
      );
    });
  });
});

describe("sponsorHistoryLine", () => {
  const history = (initialApprovals: number, fiscalYear = 2025) => ({
    employerName: "STRIPE INC",
    fiscalYear,
    initialApprovals,
    continuingApprovals: 7,
  });

  it("words the USCIS line", () => {
    expect(sponsorHistoryLine(history(140))).toBe(
      "This company got 140 new H-1B approvals in FY2025 (USCIS, whole company — not this role)",
    );
    expect(sponsorHistoryLine(history(1, 2023))).toBe(
      "This company got 1 new H-1B approval in FY2023 (USCIS, whole company — not this role)",
    );
    expect(sponsorHistoryLine(history(0))).toBe(
      "This company got no new H-1B approvals in FY2025 (USCIS, whole company — not this role)",
    );
    expect(sponsorHistoryLine(history(1234))).toContain("got 1,234 new H-1B approvals");
  });

  it("words a register line with the country's English name", () => {
    const register = (country: string, source: string, fiscalYear: number): SponsorHistory => ({
      country,
      source,
      employerName: "GLOBEX",
      fiscalYear,
      initialApprovals: 0,
      continuingApprovals: 0,
    });

    expect(sponsorHistoryLine(register("GB", "uk-register", 2026))).toBe(
      "On the United Kingdom register of licensed visa sponsors (2026)",
    );
    expect(sponsorHistoryLine(register("NL", "generic", 2025))).toBe(
      "On the Netherlands register of licensed visa sponsors (2025)",
    );
  });
});

describe("readUkRegisterRows", () => {
  it("reads the UK register's worker routes, one row per organisation", () => {
    const rows = readUkRegisterRows(readFileSync(UK_REGISTER), 2026);

    // The seasonal-only farm is left out, and Acme's second route adds no second row.
    expect(rows).toEqual(
      ["Acme Widgets Ltd", "Bristol Care Homes Ltd", "Ünïcode Labs Ltd"].map((name) => ({
        employerKey: employerKey(name),
        employerName: name,
        fiscalYear: 2026,
        initialApprovals: 0,
        continuingApprovals: 0,
      })),
    );
  });

  it("refuses a file that isn't the UK register", () => {
    expect(() => readUkRegisterRows(readFileSync(YEARLY), 2026)).toThrow(/Organisation Name/);
  });
});

describe("readNamedListRows", () => {
  const expected = ["Voorbeeld Software B.V.", "Tulpen Data B.V."].map((name) => ({
    employerKey: employerKey(name),
    employerName: name,
    fiscalYear: 2025,
    initialApprovals: 0,
    continuingApprovals: 0,
  }));

  it("reads a named column from any list", () => {
    // The blank name on the Delft row is dropped.
    expect(readNamedListRows(readFileSync(SPONSOR_LIST), "organisation", 2025)).toEqual(expected);

    const tsv = Buffer.from(readFileSync(SPONSOR_LIST, "utf8").replaceAll(",", "\t"));
    expect(readNamedListRows(tsv, "organisation", 2025)).toEqual(expected);
  });

  it("says which columns a list has when the named one is missing", () => {
    expect(() => readNamedListRows(readFileSync(SPONSOR_LIST), "Employer", 2025)).toThrow(
      '"Organisation", "City"',
    );
  });

  it("leaves out only a name with no letters or digits, which no lookup could match", () => {
    const list = Buffer.from("Organisation\n株式会社サンプル\n!!!\nTulpen Data B.V.\n");

    expect(readNamedListRows(list, "Organisation", 2025).map((r) => r.employerName)).toEqual([
      "株式会社サンプル",
      "Tulpen Data B.V.",
    ]);
  });

  it("keeps employers whose names share only a Latin part", () => {
    const names = ["LG전자", "LG화학", "SK하이닉스", "SK텔레콤", "NTTデータ", "NTTドコモ"];
    const list = Buffer.from(["Organisation", ...names].join("\n"));

    const rows = readNamedListRows(list, "Organisation", 2025);

    expect(rows.map((r) => r.employerName)).toEqual(names);
    expect(new Set(rows.map((r) => r.employerKey)).size).toBe(6);
  });
});

describe("sponsorImportScope", () => {
  it("works out where a list is from", () => {
    expect(sponsorImportScope({ source: "uscis" })).toEqual(USCIS_H1B);
    expect(sponsorImportScope({ source: "uk-register" })).toEqual({
      country: "GB",
      source: "uk-register",
    });
    expect(
      sponsorImportScope({ source: "generic", country: "nl", nameColumn: "Organisation" }),
    ).toEqual({ country: "NL", source: "generic" });

    const refusals: [SponsorImportOptions, string][] = [
      [{ source: "generic", nameColumn: "Organisation" }, "needs --country"],
      [{ source: "generic", country: "XX", nameColumn: "Organisation" }, "Unknown country code"],
      [{ source: "generic", country: "NL" }, "needs --name-column"],
      [{ source: "uk-register", country: "GB" }, "--country only goes with --source generic"],
      [{ source: "nope" as SponsorSource }, "use uscis, uk-register or generic"],
      // Flags that would otherwise be ignored without a word.
      [{ source: "uscis", country: "US" }, "--country only goes with --source generic"],
      [
        { source: "uk-register", nameColumn: "Name" },
        "--name-column only goes with --source generic",
      ],
      [{ source: "uscis", year: 2025 }, "--year only goes with --source uk-register or generic"],
      [{ source: "uk-register", year: 2026.5 }, "--year must be a year such as 2026"],
    ];
    for (const [options, message] of refusals) {
      expect(() => sponsorImportScope(options), JSON.stringify(options)).toThrow(message);
    }
  });
});

describe("readSponsorRows", () => {
  const now = new Date("2026-12-23T00:00:00Z");

  it("dates a register import this year unless told otherwise", () => {
    const file = readFileSync(UK_REGISTER);
    const years = (options: SponsorImportOptions) =>
      new Set(readSponsorRows(file, options, now).map((r) => r.fiscalYear));

    expect(years({ source: "uk-register" })).toEqual(new Set([2026]));
    expect(years({ source: "uk-register", year: 2025 })).toEqual(new Set([2025]));
    expect(() => readSponsorRows(file, { source: "uk-register", year: 1700 }, now)).toThrow(
      "--year must be a year such as 2026",
    );
  });

  it("reads each preset's file with its own reader", () => {
    expect(readSponsorRows(readFileSync(YEARLY), { source: "uscis" }, now)).toEqual(
      readUscisRows(readFileSync(YEARLY)),
    );
    expect(
      readSponsorRows(
        readFileSync(SPONSOR_LIST),
        { source: "generic", country: "NL", nameColumn: "Organisation" },
        now,
      ).map((r) => [r.employerName, r.fiscalYear]),
    ).toEqual([
      ["Voorbeeld Software B.V.", 2026],
      ["Tulpen Data B.V.", 2026],
    ]);
  });
});

describe("employerKey in any script", () => {
  it.each([
    ["Société Générale", "Societe Generale"],
    ["Müller GmbH", "Muller GmbH"],
    ["株式会社メルカリ", "メルカリ"],
    ["メルカリ株式会社", "メルカリ"],
    ["ООО Яндекс", "Яндекс"],
  ])("gives %s the key of %s", (name, other) => {
    expect(employerKey(name)).not.toBe("");
    expect(employerKey(name)).toBe(employerKey(other));
  });

  it.each([
    ["Société Générale", "societe generale"],
    ["Müller GmbH", "muller"],
    ["Ünïcode Labs Ltd", "unicode labs"],
    ["Straße & Söhne AG", "strasse sohne"],
    ["株式会社 メルカリ", "メルカリ"],
    ["ООО «Яндекс»", "яндекс"],
    ["ПАО Сбербанк", "сбербанк"],
    ["삼성전자 주식회사", "삼성전자"],
    ["주식회사카카오", "카카오"],
    ["华为技术有限公司", "华为技术"],
    ["台积电股份有限公司", "台积电"],
    ["字节跳动有限责任公司", "字节跳动"],
    ["ﾒﾙｶﾘ株式会社", "メルカリ"],
    // Vowel signs are part of the letter: "टाटा" doesn't fall apart into "ट ट".
    ["टाटा कंसल्टेंसी", "टाटा कंसल्टेंसी"],
    // A form is dropped only as a word of its own in a spaced script, and a name made only of one keeps it.
    ["Аорта", "аорта"],
    ["株式会社", "株式会社"],
    // A name with letters outside a-z keeps all of them, Latin ones included.
    ["LINEヤフー株式会社", "lineヤフー"],
    ["LG전자", "lg전자"],
    ["株式会社NTTデータ", "nttデータ"],
    ["ООО Ромашка-2", "ромашка 2"],
  ])("keys %s as %s", (name, key) => {
    expect(employerKey(name)).toBe(key);
  });

  it.each([
    ["LG전자", "LG화학"],
    ["SK하이닉스", "SK텔레콤"],
    ["NTTデータ", "NTTドコモ"],
    ["ООО Ромашка-2", "ООО Василёк-2"],
  ])("tells %s from %s", (name, other) => {
    expect(employerKey(name)).not.toBe(employerKey(other));
  });

  it("keys a name of only punctuation as empty", () => {
    expect(employerKey("!!! — ...")).toBe("");
  });
});

describe("sponsorHistoryFor with keys stored before folding", () => {
  it("still finds a row stored under the old key for an accented name", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
      stored("soci t g n rale", 2024, 5),
    ] as never);

    const history = await sponsorHistoryFor(["Société Générale"], "US");

    expect(history.get("Société Générale")).toMatchObject({
      fiscalYear: 2024,
      initialApprovals: 5,
    });
    expect(db.employerSponsorship.findMany).toHaveBeenCalledTimes(1);
    expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { country: "US", employerKey: { in: ["societe generale", "soci t g n rale"] } },
      }),
    );
  });

  it("asks once for every company's keys, today's first, then the old ones that differ", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([
      { name: "SocGen", employerName: "Société Générale" },
    ] as never);
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([] as never);

    await sponsorHistoryFor(["SocGen", "Stripe", "Müller GmbH", "メルカリ株式会社"], "US");

    expect(db.employerSponsorship.findMany).toHaveBeenCalledTimes(1);
    expect(db.employerSponsorship.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          country: "US",
          employerKey: {
            in: ["societe generale", "stripe", "muller", "メルカリ", "soci t g n rale", "m ller"],
          },
        },
      }),
    );
  });

  it("takes the newest year from either key, and today's key on a tie", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    const old2025 = stored("soci t g n rale", 2025, 5);
    const new2024 = stored("societe generale", 2024, 9);
    const new2025 = stored("societe generale", 2025, 9);
    const approvals = async (rows: unknown[]) => {
      vi.mocked(db.employerSponsorship.findMany).mockResolvedValue(rows as never);
      return (await sponsorHistoryFor(["Société Générale"], "US")).get("Société Générale")
        ?.initialApprovals;
    };

    expect(await approvals([old2025, new2024])).toBe(5);
    expect(await approvals([new2024, old2025])).toBe(5);
    expect(await approvals([new2025, old2025])).toBe(9);
    expect(await approvals([old2025, new2025])).toBe(9);
  });

  it("prefers today's key on a same-year tie in either row order, then the first source", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    const row = (key: string, source: string, initialApprovals: number) => ({
      ...stored(key, 2025, initialApprovals),
      id: `${key}-${source}`,
      source,
    });
    const oldGeneric = row("soci t g n rale", "generic", 5);
    const newGeneric = row("societe generale", "generic", 7);
    const newRegister = row("societe generale", "uk-register", 9);
    const picked = async (rows: unknown[]) => {
      vi.mocked(db.employerSponsorship.findMany).mockResolvedValue(rows as never);
      return (await sponsorHistoryFor(["Société Générale"], "US")).get("Société Générale")
        ?.initialApprovals;
    };

    // The old key's row comes first in source order, but today's key wins the tie.
    expect(await picked([oldGeneric, newRegister])).toBe(9);
    expect(await picked([newRegister, oldGeneric])).toBe(9);
    // Within today's key, the first source still wins.
    expect(await picked([oldGeneric, newGeneric, newRegister])).toBe(7);
    expect(await picked([newGeneric, newRegister, oldGeneric])).toBe(7);
  });

  it("maps a row back to every company whose keys hold it", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
      stored("soci t g n rale", 2024, 5),
      stored("societe generale", 2023, 3),
    ] as never);

    const history = await sponsorHistoryFor(["Société Générale", "Societe Generale"], "US");

    expect(history.get("Société Générale")?.fiscalYear).toBe(2024);
    expect(history.get("Societe Generale")?.fiscalYear).toBe(2023);
  });

  it("asks for old keys only in a US lookup, the one country with rows stored before them", async () => {
    vi.mocked(db.portal.findMany).mockResolvedValue([] as never);
    const lgCorp = { ...stored("lg", 2025, 0), id: "lg-kr", country: "KR", source: "generic" };
    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([lgCorp] as never);

    // "LG Corp" on a Korean list keys "lg", LG화학's old key: a Korean job at LG화학 must not meet it.
    const korean = await sponsorHistoryFor(["LG화학"], "KR");

    expect(korean.has("LG화학")).toBe(false);
    expect(db.employerSponsorship.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { country: "KR", employerKey: { in: ["lg화학"] } } }),
    );

    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([] as never);
    await sponsorHistoryFor(["Société Générale"], "GB");
    expect(db.employerSponsorship.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { country: "GB", employerKey: { in: ["societe generale"] } },
      }),
    );

    vi.mocked(db.employerSponsorship.findMany).mockResolvedValue([
      stored("soci t g n rale", 2024, 5),
    ] as never);
    const american = await sponsorHistoryFor(["Société Générale"], "US");

    expect(american.get("Société Générale")?.initialApprovals).toBe(5);
    expect(db.employerSponsorship.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { country: "US", employerKey: { in: ["societe generale", "soci t g n rale"] } },
      }),
    );
  });
});
