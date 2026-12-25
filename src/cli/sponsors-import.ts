#!/usr/bin/env node
/**
 * career-ops sponsors-import — load employer visa-sponsor lists into
 * `EmployerSponsorship`, one row per employer and year on each country's list.
 * Re-importing a file replaces the stored rows for the employers and years it
 * holds; other countries' and other sources' rows are left alone.
 *
 * Usage:
 *   npm run sponsors:import -- [--source uscis|uk-register|generic] [--country CC]
 *     [--name-column "<header>"] [--year N] <file> [<file> ...] [--dry-run]
 *
 *   Each file is read and imported in turn, with a line per file. One USCIS
 *   file per fiscal year keeps memory low: an all-years hub export peaks at
 *   about 1.5 GB.
 *
 *   --source       which kind of list the files are (default uscis):
 *                    uscis        USCIS H-1B approvals (US), per employer and fiscal year
 *                    uk-register  the UK register of licensed sponsors (GB): organisations
 *                                 licensed for Skilled Worker, Senior or Specialist Worker
 *                                 or Scale-up
 *                    generic      any country's list of sponsoring employers, CSV or TSV
 *   --country      generic only: the list's two-letter country code, e.g. NL
 *   --name-column  generic only: the header of the column with the employer names
 *                  (case and spaces ignored)
 *   --year         uk-register and generic only: the year the rows are dated (default:
 *                  this year, UTC). A register has no approval counts; being on it is
 *                  what is stored.
 *   --dry-run      read and summarise every file, write nothing. It never connects to
 *                  the database.
 *
 *   Every flag is checked before any file is read, so a bad one fails before
 *   anything is imported. Anything else starting with a dash stops the run: a
 *   typo such as --dryrun or -dry-run, or --year=2025 (write --year 2025).
 *
 * Where to get the files (download them by hand; never commit them):
 *   - USCIS, kept in `data/uscis/` (git-ignored):
 *     - Current data, FY2009 to the latest quarter: the H-1B Employer Data Hub,
 *       https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub.
 *       In the browser pick "Crosstab View", set the filters (one fiscal year at
 *       a time), then "Download to Excel" and choose CSV. It is saved as
 *       `Employer Information.csv`, though it is really UTF-16 and tab-separated.
 *       It is read as it comes.
 *     - Older years, FY2009–FY2023: one comma-separated file per year from
 *       https://www.uscis.gov/archive/h-1b-employer-data-hub-files.
 *   - The UK register, kept in `data/sponsors/` (git-ignored): gov.uk's
 *     "Register of licensed sponsors: workers",
 *     https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers.
 *     Download the CSV from that page; it is read as it comes.
 *   - Another country's list, kept in `data/sponsors/` too: whatever list of
 *     licensed or recognised sponsors that country's immigration service
 *     publishes, saved as CSV or TSV with a header row.
 *
 * Loading production data is an operator step run from your machine through the
 * bastion tunnel: see "Load USCIS H-1B data" and "Load other countries' sponsor
 * registers" in deploy/AWS_DEPLOY.md.
 */
import "dotenv/config";
import { readFileSync } from "node:fs";

import { Args } from "../lib/args.js";
import { closeDb } from "../lib/db.js";
import { log } from "../lib/logger.js";
import {
  importSponsorship,
  readSponsorRows,
  sponsorImportScope,
  type EmployerYear,
  type SponsorImportOptions,
  type SponsorSource,
} from "../lib/sponsorship.js";

const USAGE =
  "Usage: npm run sponsors:import -- [--source uscis|uk-register|generic] [--country CC] " +
  '[--name-column "<header>"] [--year N] <file> [<file> ...] [--dry-run]';

/** Flags that take a value, so the value isn't read as a file. */
const VALUE_FLAGS = ["--source", "--country", "--name-column", "--year"];

/** Every flag the import knows. */
const FLAGS = [...VALUE_FLAGS, "--dry-run"];

/**
 * Throws, in plain words, at the first argument that starts with a dash but isn't one of `FLAGS`.
 * Without this, "--dryrun" would be skipped, or "-dry-run" read as a file, and the files imported
 * for real.
 */
function refuseUnknownFlags(args: Args): void {
  const [unknown] = args.unknownFlags(FLAGS);
  if (unknown === undefined) return;
  const equals = unknown.indexOf("=");
  const flag = equals === -1 ? unknown : unknown.slice(0, equals);
  const value = unknown.slice(equals + 1);
  if (equals !== -1 && VALUE_FLAGS.includes(flag)) {
    throw new Error(`Write "${flag} ${value}", with a space, not "${unknown}". Nothing was read.`);
  }
  if (equals !== -1 && FLAGS.includes(flag)) {
    throw new Error(`"${flag}" takes no value: write just "${flag}". Nothing was read.`);
  }
  throw new Error(
    `"${unknown}" isn't an option. The options are ${VALUE_FLAGS.join(", ")} and --dry-run. ` +
      "Nothing was read.",
  );
}

/** The value after `flag`; undefined when the flag isn't given. Throws when it is given with no value. */
function option(args: Args, flag: string): string | undefined {
  if (!args.has(flag)) return undefined;
  const value = args.get(flag);
  if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value.`);
  return value;
}

/** The import's options from the flags; a `--year` that isn't four digits is NaN, which the scope check refuses. */
function importOptions(args: Args): SponsorImportOptions {
  const year = option(args, "--year");
  return {
    source: (option(args, "--source") ?? "uscis") as SponsorSource,
    country: option(args, "--country"),
    nameColumn: option(args, "--name-column"),
    year: year === undefined ? undefined : /^\d{4}$/.test(year) ? Number(year) : NaN,
  };
}

/** " (FY2023–FY2025)" for the fiscal years `rows` span, or "" for none. */
function fiscalRange(rows: EmployerYear[]): string {
  // Not Math.min(...years): the hub file has far more rows than a call can spread.
  let first = Infinity;
  let last = -Infinity;
  for (const r of rows) {
    first = Math.min(first, r.fiscalYear);
    last = Math.max(last, r.fiscalYear);
  }
  return rows.length > 0 ? ` (FY${first}–FY${last})` : "";
}

async function main(): Promise<void> {
  const args = new Args();
  refuseUnknownFlags(args);
  const files = args.positionals(VALUE_FLAGS);
  if (files.length === 0) {
    log.error(USAGE);
    process.exit(1);
  }
  const dryRun = args.has("--dry-run");
  const options = importOptions(args);
  // Checks every flag once, before any file is read or anything is saved.
  const scope = sponsorImportScope(options);
  const register = options.source !== "uscis";
  const now = new Date();
  const year = options.year ?? now.getUTCFullYear();

  for (const file of files) {
    const rows = readSponsorRows(readFileSync(file), options, now);
    log.info(
      register
        ? `📥 ${rows.length} employers from ${file} (${scope.country}, ${scope.source}, ${year})`
        : `📥 ${rows.length} employer-years from ${file}${fiscalRange(rows)}`,
    );
    if (dryRun) continue;

    const saved = await importSponsorship(rows, scope);
    log.info(`✅ Saved ${saved} ${register ? "employers" : "employer-years"} from ${file}`);
  }
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
