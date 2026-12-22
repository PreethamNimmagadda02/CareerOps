#!/usr/bin/env node
/**
 * career-ops sponsors-import — load USCIS H-1B employer approvals into
 * `EmployerSponsorship`, one row per employer and fiscal year. Re-importing a
 * file replaces the stored figures for the years it holds.
 *
 * Usage:
 *   npm run sponsors:import -- <file> [--dry-run]
 *
 *   --dry-run  read and summarise the file, write nothing
 *
 * Where to get the file (keep downloads in `data/uscis/`, which is git-ignored):
 *   - Current data, FY2009 to the latest quarter: the H-1B Employer Data Hub,
 *     https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub.
 *     In the browser pick "Crosstab View", set the filters, then "Download to
 *     Excel" and choose CSV. It is saved as `Employer Information.csv`, though
 *     it is really UTF-16 and tab-separated. It is read as it comes.
 *   - Older years, FY2009–FY2023: one comma-separated file per year from
 *     https://www.uscis.gov/archive/h-1b-employer-data-hub-files.
 */
import "dotenv/config";
import { readFileSync } from "node:fs";

import { Args } from "../lib/args.js";
import { closeDb } from "../lib/db.js";
import { log } from "../lib/logger.js";
import { importSponsorship, readUscisRows } from "../lib/sponsorship.js";

async function main(): Promise<void> {
  const args = new Args();
  const [file] = args.positionals();
  if (!file) {
    log.error("Usage: npm run sponsors:import -- <file> [--dry-run]");
    process.exit(1);
  }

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
  if (args.has("--dry-run")) return;

  const saved = await importSponsorship(rows);
  log.info(`✅ Saved ${saved} employer-years`);
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
