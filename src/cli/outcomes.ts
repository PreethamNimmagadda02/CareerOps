#!/usr/bin/env node
/**
 * career-ops outcomes — do the jobs we grade highly actually get replies?
 *
 * Reads the logged status changes and, for each grade an application had when the
 * user applied, shows how many got a reply, an interview and an offer.
 *
 * Usage:
 *   career-ops-outcomes [--user <id>]
 */
import { Args } from "../lib/args.js";
import { db, closeDb } from "../lib/db.js";
import { log } from "../lib/logger.js";
import { summariseOutcomes, type OutcomeEvent, type OutcomeRow } from "../lib/outcomes.js";

/** A count with its share of the applications, e.g. "5 (42%)". */
function share(count: number, applied: number): string {
  return `${count} (${Math.round((count / applied) * 100)}%)`;
}

function formatTable(rows: OutcomeRow[]): string[] {
  const table = [
    ["Grade", "Applied", "Replied", "Interviewed", "Offered"],
    ...rows.map((row) => [
      row.grade,
      String(row.applied),
      share(row.replied, row.applied),
      share(row.interviewed, row.applied),
      share(row.offered, row.applied),
    ]),
  ];
  const widths = table[0]!.map((_, col) => Math.max(...table.map((line) => line[col]!.length)));
  return table.map((line) =>
    line
      .map((cell, col) => cell.padEnd(widths[col]!))
      .join("  ")
      .trimEnd(),
  );
}

async function main(): Promise<void> {
  const args = new Args();

  let userId: string | undefined;
  if (args.has("--user")) {
    const value = args.get("--user");
    if (value === undefined || value.trim() === "" || value.startsWith("--")) {
      log.error("❌ --user needs a user id. Usage: career-ops-outcomes [--user <id>]");
      process.exit(1);
    }
    userId = value;
  }

  const stored = await db.applicationEvent.findMany({
    where: { kind: "status", ...(userId ? { userId } : {}) },
    select: { applicationId: true, toStatus: true, recommendation: true, at: true },
  });
  const events: OutcomeEvent[] = stored.map((event) => ({
    applicationId: event.applicationId,
    toStatus: event.toStatus === null ? null : String(event.toStatus),
    recommendation: event.recommendation,
    at: event.at,
  }));

  const rows = summariseOutcomes(events);
  if (rows.length === 0) {
    log.info("No applications recorded yet.");
    return;
  }
  for (const line of formatTable(rows)) log.info(line);
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
