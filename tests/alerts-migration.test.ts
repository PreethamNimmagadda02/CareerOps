import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The alerts migration is written by hand, and its backfill can't be seen in a
// schema diff. These tests read the SQL itself; nothing here needs a database.
const SQL = readFileSync("prisma/migrations/20261222000004_alerts/migration.sql", "utf8");

/** The statements, with comments and blank lines gone, one per entry. */
const STATEMENTS = SQL.split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n")
  .split(";")
  .map((s) => s.replace(/\s+/g, " ").trim())
  .filter(Boolean);

describe("the alerts migration", () => {
  it("adds the three alert columns to User and nothing else but a backfill", () => {
    expect(STATEMENTS.filter((s) => s.startsWith("ALTER TABLE"))).toEqual([
      'ALTER TABLE "User" ADD COLUMN "alertsEnabled" BOOLEAN NOT NULL DEFAULT true',
      'ALTER TABLE "User" ADD COLUMN "alertsSeenAt" TIMESTAMP(3)',
      'ALTER TABLE "User" ADD COLUMN "lastActiveAt" TIMESTAMP(3)',
    ]);
    expect(STATEMENTS.filter((s) => !s.startsWith("ALTER TABLE"))).toHaveLength(1);
  });

  it("marks existing onboarded users as having seen everything", () => {
    expect(STATEMENTS).toContain(
      'UPDATE "User" SET "alertsSeenAt" = now() WHERE "onboardedAt" IS NOT NULL',
    );
  });

  it("leaves lastActiveAt empty, so background runs wait for the next visit", () => {
    const updates = STATEMENTS.filter((s) => s.startsWith("UPDATE"));
    expect(updates).toHaveLength(1);
    expect(updates[0]).not.toContain("lastActiveAt");
  });

  it("is additive: it drops, renames and deletes nothing", () => {
    expect(STATEMENTS.join(";")).not.toMatch(/\b(DROP|RENAME|DELETE|TRUNCATE)\b/i);
  });
});
