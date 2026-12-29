/**
 * The one-off copy of profiles and CVs out of DynamoDB, where they lived before Postgres
 * (`npm run db:move-from-dynamodb`). It reads DynamoDB and never changes it, and it is safe to run
 * again: a record is copied only when Postgres has none, or an older one.
 *
 * Temporary. "Dropping the DynamoDB tables" in deploy/AWS_DEPLOY.md says when to remove it, with
 * src/cli/move-from-dynamodb.ts and the two DynamoDB packages.
 */
import { isDeepStrictEqual } from "node:util";

import { Prisma } from "@prisma/client";

import { db } from "./db.js";
import { jsonText, type UserTable } from "./user-json.js";

/** An item as DynamoDB holds it: PK "PROFILE#<userId>" or "CV#<userId>", SK "v1", then the record. */
export type DynamoItem = Record<string, unknown>;

/** What happened to a table's items, as user ids (or the key, for one that names no user). */
export interface MoveResult {
  /** Copied now, or on a dry run: would be. */
  copied: string[];
  /** Postgres already has this save. */
  same: string[];
  /** Postgres has a later save, which stays. */
  newerHere: string[];
  /** The account is gone, so there is nothing to attach the record to. */
  noAccount: string[];
  /** From before the app had accounts. The move to accounts copied it, and kept this one. */
  beforeAccounts: string[];
  /** Not a record this app wrote, or not the same once copied. Someone has to look. */
  failed: string[];
}

interface Candidate {
  userId: string;
  record: DynamoItem;
  /** When the record was last saved; null for one from before that was kept. */
  savedAt: Date | null;
}

/** The user and record in an item, or null when it isn't one this app wrote. */
function readItem(item: DynamoItem, prefix: string): Candidate | null {
  const { PK, SK, updatedAt, ...record } = item;
  if (typeof PK !== "string" || !PK.startsWith(prefix) || SK !== "v1") return null;
  const userId = PK.slice(prefix.length);
  if (!userId) return null;
  // A set or bytes would turn into {} as JSON. The app only ever wrote plain JSON.
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(record)), record)) return null;
  const savedAt = typeof updatedAt === "string" ? new Date(updatedAt) : null;
  return { userId, record, savedAt: savedAt && !isNaN(savedAt.getTime()) ? savedAt : null };
}

const readRows = (table: UserTable, userIds: string[]) => {
  const where = { userId: { in: userIds } };
  return table === "UserProfile"
    ? db.userProfile.findMany({ where })
    : db.userCv.findMany({ where });
};

/**
 * Copy `items` into `table`, then read every copied record back and compare it. Nothing is written
 * on a dry run. The write checks the dates again, so a save made meanwhile isn't overwritten.
 */
export async function moveItems(
  items: DynamoItem[],
  table: UserTable,
  { dryRun }: { dryRun: boolean },
): Promise<MoveResult> {
  const kind = table === "UserProfile" ? "PROFILE" : "CV";
  const result: MoveResult = {
    copied: [],
    same: [],
    newerHere: [],
    noAccount: [],
    beforeAccounts: [],
    failed: [],
  };

  const found: Candidate[] = [];
  for (const item of items) {
    const candidate = readItem(item, `${kind}#`);
    if (candidate) found.push(candidate);
    else if (item.PK === kind) result.beforeAccounts.push(kind);
    else result.failed.push(String(item.PK));
  }

  const ids = found.map((c) => c.userId);
  const [users, rows] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids } }, select: { id: true } }),
    readRows(table, ids),
  ]);
  const accounts = new Set(users.map((u) => u.id));
  const here = new Map(rows.map((r) => [r.userId, r.updatedAt.getTime()]));

  const toCopy: Candidate[] = [];
  for (const c of found) {
    const mine = here.get(c.userId);
    if (!accounts.has(c.userId)) result.noAccount.push(c.userId);
    else if (mine === undefined || (c.savedAt && c.savedAt.getTime() > mine)) toCopy.push(c);
    else if (c.savedAt?.getTime() === mine) result.same.push(c.userId);
    else result.newerHere.push(c.userId);
  }
  if (dryRun) {
    result.copied = toCopy.map((c) => c.userId);
    return result;
  }

  const name = Prisma.raw(`"${table}"`);
  const written: Candidate[] = [];
  for (const c of toCopy) {
    const savedAt = (c.savedAt ?? new Date()).toISOString();
    const count = await db.$executeRaw`
      INSERT INTO ${name} ("userId", "data", "updatedAt")
      VALUES (${c.userId}, ${jsonText(c.record)}::jsonb, ${savedAt}::timestamp(3))
      ON CONFLICT ("userId") DO UPDATE
        SET "data" = EXCLUDED."data", "updatedAt" = EXCLUDED."updatedAt"
        WHERE ${name}."updatedAt" < EXCLUDED."updatedAt"
    `;
    if (count === 1) written.push({ ...c, savedAt: new Date(savedAt) });
    else result.newerHere.push(c.userId);
  }

  const after = new Map(
    (
      await readRows(
        table,
        written.map((c) => c.userId),
      )
    ).map((r) => [r.userId, r]),
  );
  for (const c of written) {
    const row = after.get(c.userId);
    const savedSince = row && row.updatedAt.getTime() > c.savedAt!.getTime();
    const same = row && isDeepStrictEqual(row.data, JSON.parse(jsonText(c.record)));
    (same || savedSince ? result.copied : result.failed).push(c.userId);
  }
  return result;
}
