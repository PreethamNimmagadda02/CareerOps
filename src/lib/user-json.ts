/**
 * One JSON record per user, in a table of its own: how the profile (`UserProfile`) and the CV
 * (`UserCv`) are stored. Both writes are a single statement, so two saves at the same moment
 * can't lose each other's fields, and neither can bring back a deleted account: the row needs
 * its `User`.
 */
import { Prisma } from "@prisma/client";

import { db } from "./db.js";

/** The tables that hold one record per user. */
export type UserTable = "UserProfile" | "UserCv";

/**
 * `value` as JSON text that Postgres takes. Its jsonb refuses two things a string can hold: NUL,
 * which some PDFs leave in their text and is dropped, and half of an emoji (a text cut in the
 * middle of one), which becomes "�".
 */
export function jsonText(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === "string" ? v.replaceAll("\u0000", "").replace(/\p{Surrogate}/gu, "\uFFFD") : v,
  );
}

/** A stored row as the app reads it: the record, with when it was last saved. */
export function fromRow(row: { data: unknown; updatedAt: Date } | null): object | null {
  return row && { ...(row.data as object), updatedAt: row.updatedAt.toISOString() };
}

/**
 * Save a user's record and stamp `updatedAt`. "replace" writes the whole record. "merge" sets only
 * the top-level fields given, each as a whole, and leaves the others; with no field to set it
 * writes nothing. Either creates the record when there is none.
 */
export async function saveUserJson(
  table: UserTable,
  userId: string,
  fields: object,
  mode: "replace" | "merge",
): Promise<void> {
  // The date has a column of its own. Spreading also makes sure this is an object, not a list.
  const { updatedAt: _stamped, ...record } = fields as Record<string, unknown>;
  const text = jsonText(record);
  if (mode === "merge" && text === "{}") return;

  const name = Prisma.raw(`"${table}"`);
  const saved =
    mode === "merge" ? Prisma.sql`${name}."data" || EXCLUDED."data"` : Prisma.sql`EXCLUDED."data"`;
  try {
    // The column holds UTC without a zone, so the date goes in as text: a Date would be read in
    // the connection's own time zone.
    await db.$executeRaw`
      INSERT INTO ${name} ("userId", "data", "updatedAt")
      VALUES (${userId}, ${text}::jsonb, ${new Date().toISOString()}::timestamp(3))
      ON CONFLICT ("userId") DO UPDATE SET "data" = ${saved}, "updatedAt" = EXCLUDED."updatedAt"
    `;
  } catch (err) {
    if (String((err as Error).message).includes(`${table}_data_size`)) {
      throw new Error("This is too much to save. Shorten it and try again.");
    }
    throw err;
  }
}
