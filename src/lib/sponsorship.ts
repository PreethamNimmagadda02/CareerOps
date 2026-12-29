/**
 * Employer visa-sponsor data per country and source, one row per employer and
 * year in `EmployerSponsorship`, and the readers that fill it: USCIS H-1B data
 * for the US, the UK register of licensed sponsors, and any country's list with
 * a column of employer names.
 *
 * USCIS has two file layouts. The hub's current download is UTF-16, tab-separated
 * and splits approvals into six I-129 categories; the archived yearly files
 * (FY2009–FY2023) are UTF-8, comma-separated, with "Initial" and "Continuing"
 * columns. Both have many rows per employer (one per tax ID and address) and
 * spelling variants of one name, so rows are summed per `employerKey` and year.
 *
 * A register only says an employer may sponsor, so its rows carry no approval
 * counts: one row per employer, dated the year it was imported for.
 */
import { Prisma } from "@prisma/client";

import { db } from "./db.js";
import { COUNTRY_CODES, countryName } from "./geo/countries.js";
import { foldText, nameKey } from "./geo/fold.js";
import { NON_LATIN_LEGAL_FORMS } from "./world-words.js";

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
 * The a-z0-9 words of lower-cased text, with "L.L.C." and "L.L.P." joined, a
 * leading "the" and the legal-form suffixes dropped. A name made only of
 * suffixes keeps them; "" when the text has no a-z or 0-9 at all.
 */
function latinKey(lower: string): string {
  const words = lower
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

/**
 * The key rows were saved under before keys were folded: NFKC and lower case,
 * then only a-z0-9, so accented letters were lost ("Société Générale" →
 * "soci t g n rale") and other scripts gave "". `sponsorHistoryFor` still
 * looks rows up by it, so stored data needs no backfill.
 */
function legacyEmployerKey(name: string): string {
  return latinKey(name.normalize("NFKC").toLowerCase());
}

/** Scripts whose legal forms are often written glued to the name ("株式会社メルカリ"). */
const GLUED_FORM_SCRIPT = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{M}\p{N}]/u;

/** NON_LATIN_LEGAL_FORMS, longest first, so "股份有限公司" goes before "有限公司". Built on first use. */
let legalFormsLongestFirst: readonly string[] | undefined;

/**
 * Folded text less one non-Latin legal form at its start and one at its end.
 * A Han, kana or Hangul form may touch the name; any other form must stand
 * apart from it, so "Аорта" keeps its "ао". Unchanged when nothing else would
 * be left.
 */
function withoutLegalForms(folded: string): string {
  legalFormsLongestFirst ??= [...NON_LATIN_LEGAL_FORMS].sort((a, b) => b.length - a.length);
  const apart = (form: string, neighbour: string): boolean =>
    GLUED_FORM_SCRIPT.test(form) || !LETTER_OR_DIGIT.test(neighbour);

  let text = folded;
  const start = legalFormsLongestFirst.find(
    (form) => text.startsWith(form) && apart(form, text.charAt(form.length)),
  );
  if (start !== undefined) text = text.slice(start.length);
  const end = legalFormsLongestFirst.find(
    (form) => text.endsWith(form) && apart(form, text.charAt(text.length - form.length - 1)),
  );
  if (end !== undefined) text = text.slice(0, text.length - end.length);
  return nameKey(text) === "" ? folded : text;
}

/** A letter other than a-z, once folded: a letter of another script, or one the fold leaves alone. */
const NON_AZ_LETTER = /(?![a-z])\p{L}/u;

/**
 * The key two spellings of one employer share. The name is folded first
 * (accents removed, "ß" → "ss", lower case; see `foldText`), so "Société
 * Générale" and "Societe Generale" meet. Then:
 * - a name whose letters are all a-z keys on its a-z0-9 words, with the
 *   legal-form suffix ("Inc", "LLC", "Co., Ltd.") and a leading "The" dropped;
 * - a name with any other letter keeps all its letters and digits, in every
 *   script, with a non-Latin legal form ("株式会社", "ООО") dropped from either
 *   end. So "LG전자" and "LG화학" stay apart, and "ООО Ромашка-2" is
 *   "ромашка 2", not "2".
 * A name made only of a legal form keeps it. "" only for a name with no
 * letters or digits at all.
 */
export function employerKey(name: string): string {
  const folded = foldText(name);
  return NON_AZ_LETTER.test(folded) ? nameKey(withoutLegalForms(folded)) : latinKey(folded);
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

/** A download as rows of cells: tab-separated when its header line holds a tab, else comma-separated. */
function readTable(file: Buffer): string[][] {
  const text = decode(file);
  const firstLine = text.split("\n", 1)[0] as string;
  return parseDelimited(text, firstLine.includes("\t") ? "\t" : ",");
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
  const table = readTable(file);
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

/** The UK register of licensed sponsors. */
const UK_REGISTER: SponsorScope = Object.freeze({ country: "GB", source: "uk-register" });

/** The file presets `sponsors:import --source` takes. */
export type SponsorSource = "uscis" | "uk-register" | "generic";

const SOURCES: readonly string[] = ["uscis", "uk-register", "generic"];

/** What the operator said about a sponsor file: the import's flags. */
export interface SponsorImportOptions {
  source: SponsorSource;
  /** Generic lists only: the list's two-letter country code, any case. */
  country?: string;
  /** Generic lists only: the header of the column with the employer names. */
  nameColumn?: string;
  /** Registers only: the year the rows are dated. Defaults to the current UTC year. */
  year?: number;
}

/**
 * The list `options` imports into: uscis → `USCIS_H1B`; uk-register →
 * `{ GB, uk-register }`; generic → `{ <country>, generic }`. Throws a
 * plain-English error naming the flag for a source it doesn't know, a missing
 * or unknown country, a missing name column, a year outside 1990–2100, or a flag
 * that doesn't go with the source (and would otherwise be ignored).
 */
export function sponsorImportScope(options: SponsorImportOptions): SponsorScope {
  const { source, country, nameColumn, year } = options;
  if (!SOURCES.includes(source)) {
    throw new Error(`Unknown --source "${String(source)}": use uscis, uk-register or generic.`);
  }
  if (source !== "generic" && country !== undefined) {
    throw new Error("--country only goes with --source generic.");
  }
  if (source !== "generic" && nameColumn !== undefined) {
    throw new Error("--name-column only goes with --source generic.");
  }
  if (year !== undefined) {
    if (source === "uscis") {
      throw new Error(
        "--year only goes with --source uk-register or generic: USCIS files carry their own fiscal years.",
      );
    }
    if (!Number.isInteger(year) || year < 1990 || year > 2100) {
      throw new Error("--year must be a year such as 2026.");
    }
  }
  if (source === "uscis") return USCIS_H1B;
  if (source === "uk-register") return UK_REGISTER;

  const code = (country ?? "").trim().toUpperCase();
  if (code === "") {
    throw new Error(
      "--source generic needs --country, the list's two-letter country code (such as NL).",
    );
  }
  if (!COUNTRY_CODES.includes(code)) {
    throw new Error(`Unknown country code "${country}": use a two-letter code such as NL.`);
  }
  if ((nameColumn ?? "").trim() === "") {
    throw new Error(
      "--source generic needs --name-column, the header of the column with the employer names.",
    );
  }
  return { country: code, source: "generic" };
}

/** A header cell as matched: case and spaces ignored. */
function headerKey(cell: string): string {
  return cell.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

/**
 * Register rows from a column of names: one per employer key, the first
 * spelling kept, dated `year`, with no approval counts. Blank names are left
 * out, and so are names with no letters or digits in any script, whose key is
 * empty: a lookup never matches an empty key.
 */
function registerRows(names: string[], year: number): EmployerYear[] {
  const byKey = new Map<string, EmployerYear>();
  for (const cell of names) {
    const name = cell.trim();
    if (name === "") continue;
    const key = employerKey(name);
    if (key === "" || byKey.has(key)) continue;
    byKey.set(key, {
      employerKey: key,
      employerName: name,
      fiscalYear: year,
      initialApprovals: 0,
      continuingApprovals: 0,
    });
  }
  return [...byKey.values()];
}

/** The UK register's routes for skilled jobs; the seasonal, charity, creative and other temporary routes are left out. */
const UK_WORKER_ROUTES = /skilled worker|senior or specialist worker|scale-?up/i;

const NOT_UK_REGISTER =
  'Unrecognised UK register file: expected gov.uk\'s "Register of licensed sponsors: workers" CSV ' +
  '("Organisation Name", "Town/City", "County", "Type & Rating", "Route").';

/**
 * Read gov.uk's "Register of licensed sponsors: workers" CSV: one row per
 * organisation licensed for a skilled-worker route (Skilled Worker, Senior or
 * Specialist Worker, Scale-up), dated `year`, with 0 approvals. The register
 * lists an organisation once per route; the first spelling is kept. Throws
 * "Unrecognised UK register file: …" for a file without the "Organisation Name"
 * and "Route" columns.
 */
export function readUkRegisterRows(file: Buffer, year: number): EmployerYear[] {
  const [header = [], ...rows] = readTable(file);
  const columns = header.map(headerKey);
  const name = columns.indexOf("organisationname");
  const route = columns.indexOf("route");
  if (name === -1 || route === -1) throw new Error(NOT_UK_REGISTER);

  const kept = rows.filter((cells) => UK_WORKER_ROUTES.test(cells[route] ?? ""));
  return registerRows(
    kept.map((cells) => cells[name] ?? ""),
    year,
  );
}

/**
 * Read any CSV or TSV list of sponsoring employers: names from the column
 * whose header matches `nameColumn` (case and spaces ignored), one row per
 * employer, dated `year`, with 0 approvals. Throws, listing the file's columns,
 * when no header matches.
 */
export function readNamedListRows(file: Buffer, nameColumn: string, year: number): EmployerYear[] {
  const [header = [], ...rows] = readTable(file);
  const wanted = headerKey(nameColumn);
  const column = wanted === "" ? -1 : header.map(headerKey).indexOf(wanted);
  if (column === -1) {
    const columns =
      header.length > 0
        ? `its columns are ${header.map((cell) => `"${cell.trim()}"`).join(", ")}`
        : "it has no header row";
    throw new Error(`No column named "${nameColumn}" in the list: ${columns}.`);
  }
  return registerRows(
    rows.map((cells) => cells[column] ?? ""),
    year,
  );
}

/**
 * Read a file with its preset's reader, after checking the options as
 * `sponsorImportScope` does (and throwing the same errors). A register is dated
 * `options.year`, else `now`'s UTC year.
 */
export function readSponsorRows(
  file: Buffer,
  options: SponsorImportOptions,
  now: Date = new Date(),
): EmployerYear[] {
  sponsorImportScope(options);
  if (options.source === "uscis") return readUscisRows(file);
  const year = options.year ?? now.getUTCFullYear();
  if (options.source === "uk-register") return readUkRegisterRows(file, year);
  return readNamedListRows(file, options.nameColumn ?? "", year);
}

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
 * when that is set, else through its own name, by its `employerKey` or, in a
 * US lookup, by the key rows were saved under before keys were folded (one
 * query for both; every such row is USCIS H-1B data). Outside the US the
 * company's own name is tried as well: the portal's legal name is the US
 * employer's ("Amazon.com Services LLC"), which another country's list
 * needn't use. Companies with no row in that country, and names that
 * normalise to nothing, get no entry. The newest year wins across the keys.
 * On the same year, the legal name's row wins over the own name's, and
 * today's key over the old key's, whatever order the rows come in; then,
 * within one key, the row first in the query's order (source in alphabetical
 * order).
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

  // Each company's key, and the legacy key its rows may be stored under (the same for most names).
  // Every row stored before keys were folded is USCIS H-1B data, so only a US lookup has legacy
  // rows to find; elsewhere the old key ("lg" for "LG화학") would only meet another employer's row.
  const withLegacy = country === USCIS_H1B.country;
  // Each company's keys in the order a tie goes: the legal name, the own name, the legacy key.
  const keysOf = new Map<string, string[]>();
  for (const company of unique) {
    const name = legalName.get(company) || company;
    const own = withLegacy || name === company ? "" : employerKey(company);
    const keys = [employerKey(name), own, withLegacy ? legacyEmployerKey(name) : ""];
    if (keys.some((key) => key !== "")) keysOf.set(company, keys);
  }
  if (keysOf.size === 0) return history;

  // Every company's first key, then every second, then every third: today's keys before old ones.
  const entries = [...keysOf.values()];
  const lookup = [...new Set([0, 1, 2].flatMap((i) => entries.map((keys) => keys[i] ?? "")))];
  const rows = await db.employerSponsorship.findMany({
    where: { country, employerKey: { in: lookup.filter((key) => key !== "") } },
    orderBy: [{ fiscalYear: "desc" }, { source: "asc" }],
  });
  // The newest year per stored key, whatever order the rows arrive in; the first row wins a tie.
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const seen = latest.get(row.employerKey);
    if (!seen || row.fiscalYear > seen.fiscalYear) latest.set(row.employerKey, row);
  }

  for (const [company, keys] of keysOf) {
    // The newest of the keys' rows. On the same year the earlier key wins, whatever order the rows
    // came in: a re-import writes under today's key, and the old key's row is the stale one.
    let row: (typeof rows)[number] | undefined;
    for (const key of keys) {
      const found = key === "" ? undefined : latest.get(key);
      if (found && (!row || found.fiscalYear > row.fiscalYear)) row = found;
    }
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
