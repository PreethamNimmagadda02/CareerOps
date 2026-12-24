/**
 * Employer visa-sponsor data per country and source, one row per employer and
 * year in `EmployerSponsorship`, and the USCIS H-1B reader that fills the US
 * rows.
 *
 * Two file layouts are read. The hub's current download is UTF-16, tab-separated
 * and splits approvals into six I-129 categories; the archived yearly files
 * (FY2009–FY2023) are UTF-8, comma-separated, with "Initial" and "Continuing"
 * columns. Both have many rows per employer (one per tax ID and address) and
 * spelling variants of one name, so rows are summed per `employerKey` and year.
 */
import { Prisma } from "@prisma/client";

import { db } from "./db.js";
import { countryName } from "./geo/countries.js";

/** One employer's approvals in one fiscal year, all its rows summed. */
export interface EmployerYear {
  employerKey: string;
  employerName: string;
  fiscalYear: number;
  initialApprovals: number;
  continuingApprovals: number;
}

/** Legal-form words that don't tell two spellings of one employer apart. */
const LEGAL_SUFFIXES = new Set(
  (
    "inc incorporated llc llp lp ltd limited corp corporation co company plc pllc pc " +
    "gmbh ag sa bv nv pvt private"
  ).split(" "),
);

/**
 * The key two spellings of one employer share: lower-case words with the
 * legal-form suffix ("Inc", "LLC", "Co., Ltd.") and a leading "The" dropped.
 * Never empty: a name made only of suffixes keeps them.
 */
export function employerKey(name: string): string {
  const words = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\bl[.\s]+l[.\s]+c\b/g, "llc")
    .replace(/\bl[.\s]+l[.\s]+p\b/g, "llp")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const tokens = words === "" ? [] : words.split(" ");
  if (tokens[0] === "the") tokens.shift();
  while (tokens.length > 0 && LEGAL_SUFFIXES.has(tokens[tokens.length - 1] as string)) {
    tokens.pop();
  }
  return tokens.length > 0 ? tokens.join(" ") : words;
}

const QUOTE = 34;
const CR = 13;
const LF = 10;

/**
 * Split delimited text into rows of fields. A field that opens with a quote
 * runs to the closing quote and may hold delimiters, line breaks and doubled
 * quotes (`""` is one `"`). A quote anywhere else in a field is plain text
 * (RFC 4180), so `5" PIPE` is read as it is. CRLF line ends are accepted and
 * blank lines are dropped.
 *
 * Cells are cut out of `text` with `slice`, never built up a character at a
 * time: a hub file has millions of cells the importer never looks at, and
 * per-character appends would leave each one as a chain of string fragments.
 */
export function parseDelimited(text: string, delimiter: "," | "\t"): string[][] {
  const sep = delimiter.charCodeAt(0);
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;

  /** The index of the next delimiter or line feed at or after `from`, or the end. */
  const stop = (from: number): number => {
    let j = from;
    while (j < text.length) {
      const c = text.charCodeAt(j);
      if (c === sep || c === LF) break;
      j += 1;
    }
    return j;
  };
  /** `text.slice(from, to)`, less the carriage return of a CRLF line end. */
  const cut = (from: number, to: number): string => {
    const crlf =
      to > from &&
      text.charCodeAt(to - 1) === CR &&
      (to === text.length || text.charCodeAt(to) === LF);
    return text.slice(from, crlf ? to - 1 : to);
  };

  for (;;) {
    let field = "";
    if (text.charCodeAt(i) === QUOTE) {
      i += 1;
      for (;;) {
        const close = text.indexOf('"', i);
        if (close === -1) {
          field += text.slice(i);
          i = text.length;
          break;
        }
        field += text.slice(i, close);
        if (text.charCodeAt(close + 1) === QUOTE) {
          field += '"';
          i = close + 2;
        } else {
          i = close + 1;
          break;
        }
      }
      // Anything glued on after the closing quote stays in the field.
      const end = stop(i);
      field += cut(i, end);
      i = end;
    } else {
      const end = stop(i);
      field = cut(i, end);
      i = end;
    }
    row.push(field);

    if (i < text.length && text.charCodeAt(i) === sep) {
      i += 1;
      continue;
    }
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    if (i >= text.length) return rows;
    i += 1; // past the line feed
  }
}

/** Decode a download by its byte-order mark: UTF-16 either way, else UTF-8. */
function decode(file: Buffer): string {
  if (file[0] === 0xff && file[1] === 0xfe) return file.subarray(2).toString("utf16le");
  if (file[0] === 0xfe && file[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(file.subarray(2));
  }
  if (file[0] === 0xef && file[1] === 0xbb && file[2] === 0xbf) {
    return file.subarray(3).toString("utf8");
  }
  return file.toString("utf8");
}

const UNRECOGNISED =
  "Unrecognised USCIS file: expected the H-1B Employer Data Hub export " +
  '("Fiscal Year", "Employer (Petitioner) Name", "New Employment Approval", …) or a yearly file ' +
  '("Fiscal Year", "Employer", "Initial Approval", "Continuing Approval", …).';

/** Column positions of the fields the importer reads. */
interface Layout {
  fiscalYear: number;
  employer: number;
  /** Columns summed into `initialApprovals`. */
  initial: number[];
  /** Columns summed into `continuingApprovals`. */
  continuing: number[];
}

/** The hub's six approval columns, split the way USCIS's own yearly files were. */
const HUB_INITIAL = ["new employment approval", "new concurrent approval"];
const HUB_CONTINUING = [
  "continuation approval",
  "change with same employer approval",
  "change of employer approval",
  "amended approval",
];

/** Work out which file layout a header row is, or null if it is neither. */
function detectLayout(header: string[]): Layout | null {
  const names = header.map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
  const find = (match: string | RegExp): number =>
    names.findIndex((n) => (typeof match === "string" ? n === match : match.test(n)));
  const all = (indexes: number[]): boolean => indexes.every((i) => i !== -1);

  const fiscalYear = find("fiscal year");

  const hubEmployer = find("employer (petitioner) name");
  const hubInitial = HUB_INITIAL.map(find);
  const hubContinuing = HUB_CONTINUING.map(find);
  if (all([fiscalYear, hubEmployer, ...hubInitial, ...hubContinuing])) {
    return { fiscalYear, employer: hubEmployer, initial: hubInitial, continuing: hubContinuing };
  }

  const employer = find("employer");
  const initial = find(/^initial approvals?$/);
  const continuing = find(/^continuing approvals?$/);
  if (all([fiscalYear, employer, initial, continuing])) {
    return { fiscalYear, employer, initial: [initial], continuing: [continuing] };
  }
  return null;
}

/** A count cell: thousands separators and spaces removed; empty or not a number is 0. */
function count(cell: string | undefined): number {
  const digits = (cell ?? "").replace(/[,\s]/g, "");
  return /^\d+$/.test(digits) ? Number(digits) : 0;
}

/**
 * Read a USCIS download (either layout) into one row per employer and fiscal
 * year. Rows with no employer or no four-digit fiscal year are skipped. The
 * employer name kept is the spelling on the row with the most approvals (the
 * first one on a tie). Throws "Unrecognised USCIS file: …" for any other file.
 */
export function readUscisRows(file: Buffer): EmployerYear[] {
  const text = decode(file);
  const firstLine = text.split("\n", 1)[0] as string;
  const table = parseDelimited(text, firstLine.includes("\t") ? "\t" : ",");
  const layout = table[0] ? detectLayout(table[0]) : null;
  if (!layout) throw new Error(UNRECOGNISED);

  const byEmployerYear = new Map<string, EmployerYear>();
  // The largest single row seen so far for each employer-year, to pick its name.
  const bestRow = new Map<string, number>();
  for (const cells of table.slice(1)) {
    const name = (cells[layout.employer] ?? "").trim();
    const year = (cells[layout.fiscalYear] ?? "").trim();
    if (name === "" || !/^\d{4}$/.test(year)) continue;

    const initial = layout.initial.reduce((sum, i) => sum + count(cells[i]), 0);
    const continuing = layout.continuing.reduce((sum, i) => sum + count(cells[i]), 0);
    const key = employerKey(name);
    const mapKey = `${key}|${year}`;

    const existing = byEmployerYear.get(mapKey);
    if (!existing) {
      byEmployerYear.set(mapKey, {
        employerKey: key,
        employerName: name,
        fiscalYear: Number(year),
        initialApprovals: initial,
        continuingApprovals: continuing,
      });
      bestRow.set(mapKey, initial + continuing);
      continue;
    }
    existing.initialApprovals += initial;
    existing.continuingApprovals += continuing;
    if (initial + continuing > (bestRow.get(mapKey) as number)) {
      existing.employerName = name;
      bestRow.set(mapKey, initial + continuing);
    }
  }

  return [...byEmployerYear.values()];
}

/** Which list a sponsor row comes from: the list's two-letter country code and its name. */
export interface SponsorScope {
  country: string;
  source: string;
}

/** USCIS H-1B approvals: the US list, and the one rows stored before there were others are on. */
export const USCIS_H1B: SponsorScope = Object.freeze({ country: "US", source: "uscis-h1b" });

/**
 * Save employer-years to `scope`'s list (USCIS H-1B unless given), replacing
 * the stored figures for any employer and year already on that list. Other
 * lists' rows are left alone. Returns rows written.
 */
export async function importSponsorship(
  rows: EmployerYear[],
  scope: SponsorScope = USCIS_H1B,
): Promise<number> {
  // Collapse repeats within the batch — employer and year are the identity within
  // one list, and a repeat inside one INSERT would make Postgres refuse the whole
  // statement.
  const byEmployerYear = new Map<string, EmployerYear>();
  for (const r of rows) byEmployerYear.set(`${r.employerKey}|${r.fiscalYear}`, r);
  const unique = [...byEmployerYear.values()];

  const CHUNK = 1000;
  let written = 0;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const values = unique
      .slice(i, i + CHUNK)
      .map(
        (r) =>
          Prisma.sql`(gen_random_uuid(), ${scope.country}, ${scope.source}, ${r.employerKey}, ${r.employerName}, ${r.fiscalYear}, ${r.initialApprovals}, ${r.continuingApprovals})`,
      );
    written += await db.$executeRaw`
      INSERT INTO "EmployerSponsorship" (id, "country", "source", "employerKey", "employerName", "fiscalYear", "initialApprovals", "continuingApprovals")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("country", "source", "employerKey", "fiscalYear") DO UPDATE SET
        "employerName" = EXCLUDED."employerName",
        "initialApprovals" = EXCLUDED."initialApprovals",
        "continuingApprovals" = EXCLUDED."continuingApprovals"
    `;
  }
  return written;
}

/** An employer's row in its most recent year on file in one country's sponsor data. */
export interface SponsorHistory {
  /** The list's two-letter country code. */
  country: string;
  /** The list it is on: "uscis-h1b", "uk-register", "generic", … */
  source: string;
  employerName: string;
  fiscalYear: number;
  initialApprovals: number;
  continuingApprovals: number;
}

/**
 * Each company's newest year in `country`'s rows only, keyed by the company
 * string given. A company is matched through its portal's legal `employerName`
 * when that is set, else through its own name. Companies with no row in that
 * country, and names that normalise to nothing, get no entry. When two of the
 * country's lists have the same newest year, the source first in alphabetical
 * order wins.
 */
export async function sponsorHistoryFor(
  companies: string[],
  country: string,
): Promise<Map<string, SponsorHistory>> {
  const history = new Map<string, SponsorHistory>();
  const unique = [...new Set(companies)];
  if (unique.length === 0) return history;

  const portals = await db.portal.findMany({
    where: { name: { in: unique } },
    select: { name: true, employerName: true },
  });
  const legalName = new Map(portals.map((p) => [p.name, p.employerName]));

  const keyOf = new Map<string, string>();
  for (const company of unique) {
    const key = employerKey(legalName.get(company) || company);
    if (key !== "") keyOf.set(company, key);
  }
  if (keyOf.size === 0) return history;

  const rows = await db.employerSponsorship.findMany({
    where: { country, employerKey: { in: [...new Set(keyOf.values())] } },
    orderBy: [{ fiscalYear: "desc" }, { source: "asc" }],
  });
  // The newest year per employer, whatever order the rows arrive in; the first row wins a tie.
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const seen = latest.get(row.employerKey);
    if (!seen || row.fiscalYear > seen.fiscalYear) latest.set(row.employerKey, row);
  }

  for (const [company, key] of keyOf) {
    const row = latest.get(key);
    if (!row) continue;
    history.set(company, {
      country: row.country,
      source: row.source,
      employerName: row.employerName,
      fiscalYear: row.fiscalYear,
      initialApprovals: row.initialApprovals,
      continuingApprovals: row.continuingApprovals,
    });
  }
  return history;
}

/** Sources that are a register of licensed sponsors: being on it is the whole fact. */
const REGISTER_SOURCES = ["uk-register", "generic"];

/**
 * The dashboard line for an employer's sponsor data: for a register, that the
 * employer is on the country's register (by its English name) that year; for
 * any other source, USCIS's count of new H-1B approvals.
 */
export function sponsorHistoryLine(h: SponsorHistory): string {
  if (REGISTER_SOURCES.includes(h.source)) {
    return `On the ${countryName(h.country)} register of licensed visa sponsors (${h.fiscalYear})`;
  }
  const n = h.initialApprovals;
  const approvals =
    n === 0
      ? "no new H-1B approvals"
      : `${n.toLocaleString("en-US")} new H-1B ${n === 1 ? "approval" : "approvals"}`;
  return `This company got ${approvals} in FY${h.fiscalYear} (USCIS, whole company — not this role)`;
}
