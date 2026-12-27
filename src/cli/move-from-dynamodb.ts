#!/usr/bin/env node
/**
 * career-ops move-from-dynamodb: copy every profile and CV from DynamoDB, where they lived before,
 * into Postgres. A one-off step of the release that moved them: see "This Release" in
 * deploy/AWS_DEPLOY.md, which has the deploy run it, and "Moving from DynamoDB" in
 * openwiki/storage/profiles-and-cvs.md for a local copy.
 *
 * Usage:
 *   npm run db:move-from-dynamodb:dry   # what it would copy; writes nothing
 *   npm run db:move-from-dynamodb       # copy
 *
 * DynamoDB is only read. Running it again is safe: a record is copied only when Postgres has none
 * or an older one. It logs user ids and counts, never what is in a record.
 *
 * Exits 1 when a table can't be read, or when a record couldn't be copied as it was. A missing
 * table is an error, not "nothing to copy": with the wrong region or name, everyone's profile would
 * look empty after the release.
 *
 * Env: DATABASE_URL, and what the app read before: DYNAMODB_ENDPOINT (only for DynamoDB Local),
 * DYNAMODB_REGION, DYNAMODB_TABLE_PROFILE (default "Profiles"), DYNAMODB_TABLE_CV (default "CVs").
 */
import "dotenv/config";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, paginateScan } from "@aws-sdk/lib-dynamodb";

import { Args } from "../lib/args.js";
import { closeDb } from "../lib/db.js";
import { moveItems, type DynamoItem, type MoveResult } from "../lib/dynamodb-move.js";
import { log } from "../lib/logger.js";
import type { UserTable } from "../lib/user-json.js";

const endpoint = process.env.DYNAMODB_ENDPOINT || undefined;
const region = process.env.DYNAMODB_REGION || process.env.AWS_REGION || "us-east-1";

const TABLES: { label: string; from: string; to: UserTable }[] = [
  {
    label: "Profiles",
    from: process.env.DYNAMODB_TABLE_PROFILE || "Profiles",
    to: "UserProfile",
  },
  { label: "CVs", from: process.env.DYNAMODB_TABLE_CV || "CVs", to: "UserCv" },
];

function connect(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(
    new DynamoDBClient({
      region,
      // DynamoDB Local takes any credentials, but the client needs some.
      ...(endpoint && {
        endpoint,
        credentials: {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "local",
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "local",
        },
      }),
    }),
  );
}

/** Every item in a table. Throws, naming the table and region, when there is no such table. */
async function readTable(client: DynamoDBDocumentClient, table: string): Promise<DynamoItem[]> {
  const items: DynamoItem[] = [];
  try {
    const pages = paginateScan({ client }, { TableName: table, ConsistentRead: true });
    for await (const page of pages) items.push(...(page.Items ?? []));
  } catch (err) {
    if ((err as Error).name !== "ResourceNotFoundException") throw err;
    throw new Error(
      `There is no DynamoDB table "${table}" in ${endpoint ?? region}. Check DYNAMODB_REGION, ` +
        "DYNAMODB_TABLE_PROFILE and DYNAMODB_TABLE_CV. Nothing was copied.",
    );
  }
  return items;
}

function report(label: string, found: number, r: MoveResult, dryRun: boolean): void {
  log.info(
    `${label}: ${found} in DynamoDB, ${r.copied.length} ${dryRun ? "to copy" : "copied"}, ` +
      `${r.same.length} already here, ${r.newerHere.length} saved later here.`,
  );
  if (r.noAccount.length > 0) {
    log.warn(`   ${r.noAccount.length} left out, their account is gone: ${r.noAccount.join(", ")}`);
  }
  if (r.beforeAccounts.length > 0) {
    log.warn(`   1 left out, from before the app had accounts (key "${r.beforeAccounts[0]}")`);
  }
  if (r.failed.length > 0) {
    log.error(`   ${r.failed.length} could not be copied as they are: ${r.failed.join(", ")}`);
  }
}

async function main(): Promise<void> {
  const args = new Args();
  const [unknown] = [...args.unknownFlags(["--dry-run"]), ...args.positionals([])];
  if (unknown !== undefined) {
    throw new Error(`"${unknown}" isn't an option. The only one is --dry-run. Nothing was copied.`);
  }
  const dryRun = args.has("--dry-run");

  const client = connect();
  // Read both before writing either, so a wrong name stops the run with nothing half done.
  const items = await Promise.all(TABLES.map(({ from }) => readTable(client, from)));
  client.destroy();

  let failed = 0;
  for (const [i, { label, to }] of TABLES.entries()) {
    const result = await moveItems(items[i], to, { dryRun });
    report(label, items[i].length, result, dryRun);
    failed += result.failed.length;
  }
  if (failed > 0) throw new Error(`${failed} records need a look before DynamoDB is dropped.`);
  log.info(dryRun ? "Dry run: nothing was written." : "✅ Everything is in Postgres.");
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
