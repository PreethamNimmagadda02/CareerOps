#!/usr/bin/env node
/**
 * career-ops sponsors-import — load USCIS H-1B employer approvals into
 * `EmployerSponsorship`, one row per employer and fiscal year. Re-importing a
 * file replaces the stored figures for the years it holds.
 *
 * Usage:
 *   npm run sponsors:import -- <file> [<file> ...] [--dry-run]
 *
 *   Each file is read and imported in turn, with a line per file. One file per
 *   fiscal year keeps memory low: an all-years hub export peaks at about 1.5 GB.
 *
 *   --dry-run  read and summarise every file, write nothing
 *
 * Where to get the files (keep downloads in `data/uscis/`, which is git-ignored;
 * never commit them):
 *   - Current data, FY2009 to the latest quarter: the H-1B Employer Data Hub,
 *     https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub.
 *     In the browser pick "Crosstab View", set the filters (one fiscal year at
 *     a time), then "Download to Excel" and choose CSV. It is saved as
 *     `Employer Information.csv`, though it is really UTF-16 and tab-separated.
 *     It is read as it comes.
 *   - Older years, FY2009–FY2023: one comma-separated file per year from
 *     https://www.uscis.gov/archive/h-1b-employer-data-hub-files.
 *
 * Loading production data is an operator step run from your machine through the
 * bastion tunnel: see "Load USCIS H-1B data" in deploy/AWS_DEPLOY.md.
 */
import "dotenv/config";
import { readFileSync } from "node:fs";

import { Args } from "../lib/args.js";
import { closeDb } from "../lib/db.js";
import { log } from "../lib/logger.js";
import { importSponsorship, readUscisRows } from "../lib/sponsorship.js";

async function main(): Promise<void> {
  const args = new Args();
  const files = args.positionals();
  if (files.length === 0) {
    log.error("Usage: npm run sponsors:import -- <file> [<file> ...] [--dry-run]");
    process.exit(1);
  }
  const dryRun = args.has("--dry-run");

  for (const file of files) {
    const rows = readUscisRows(readFileSync(file));
    // Not Math.min(...years): the hub file has far more rows than a call can spread.
    let first = Infinity;
    let last = -Infinity;
    for (const r of rows) {
      first = Math.min(first, r.fiscalYear);
      last = Math.max(last, r.fiscalYear);
    }
    const range = rows.length > 0 ? ` (FY${first}–FY${last})` : "";
    log.info(`📥 ${rows.length} employer-years from ${file}${range}`);
    if (dryRun) continue;

    const saved = await importSponsorship(rows);
    log.info(`✅ Saved ${saved} employer-years from ${file}`);
  }
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
