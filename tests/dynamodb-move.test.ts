import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { moveItems } from "../src/lib/dynamodb-move.js";

// The database is a Map that takes the copy's statement as Postgres would.
// tests/e2e/profile-cv-store.e2e.ts runs it on the real one.
interface Row {
  userId: string;
  data: unknown;
  updatedAt: Date;
}
const { rows, users, executeRaw } = vi.hoisted(() => ({
  rows: new Map<string, { userId: string; data: unknown; updatedAt: Date }>(),
  users: new Set<string>(),
  executeRaw: vi.fn(),
}));
vi.mock("../src/lib/db.js", () => {
  const findMany = ({ where }: { where: { userId: { in: string[] } } }) =>
    Promise.resolve(where.userId.in.flatMap((id) => rows.get(id) ?? []));
  return {
    db: {
      user: {
        findMany: ({ where }: { where: { id: { in: string[] } } }) =>
          Promise.resolve(where.id.in.filter((id) => users.has(id)).map((id) => ({ id }))),
      },
      userProfile: { findMany },
      userCv: { findMany },
      $executeRaw: executeRaw,
    },
  };
});

const OLD = "2026-12-01T10:00:00.000Z";
const NEW = "2026-12-20T10:00:00.000Z";
const profile = (id: string, updatedAt: string | undefined, headline: string) => ({
  PK: `PROFILE#${id}`,
  SK: "v1",
  narrative: { headline },
  ...(updatedAt && { updatedAt }),
});
const here = (id: string, updatedAt: string, headline: string) =>
  rows.set(id, { userId: id, data: { narrative: { headline } }, updatedAt: new Date(updatedAt) });
const headlineOf = (id: string) =>
  (rows.get(id)?.data as { narrative: { headline: string } } | undefined)?.narrative.headline;
const NONE = {
  copied: [],
  same: [],
  newerHere: [],
  noAccount: [],
  beforeAccounts: [],
  failed: [],
};
const run = (items: Record<string, unknown>[], dryRun = false) =>
  moveItems(items, "UserProfile", { dryRun });

beforeEach(() => {
  rows.clear();
  users.clear();
  for (const id of ["a", "b", "c"]) users.add(id);
  executeRaw.mockReset();
  executeRaw.mockImplementation((_sql: unknown, _table: unknown, ...values: unknown[]) => {
    const [userId, text, savedAt] = values as [string, string, string];
    const row: Row = { userId, data: JSON.parse(text), updatedAt: new Date(savedAt) };
    const mine = rows.get(userId);
    if (mine && mine.updatedAt >= row.updatedAt) return Promise.resolve(0);
    rows.set(userId, row);
    return Promise.resolve(1);
  });
});

describe("moving records out of DynamoDB", () => {
  it("copies a record without its keys, dated when it was saved there", async () => {
    expect(await run([profile("a", OLD, "Ada")])).toEqual({ ...NONE, copied: ["a"] });
    expect(rows.get("a")).toEqual({
      userId: "a",
      data: { narrative: { headline: "Ada" } },
      updatedAt: new Date(OLD),
    });
  });

  it("changes nothing the second time", async () => {
    await run([profile("a", OLD, "Ada")]);
    executeRaw.mockClear();
    expect(await run([profile("a", OLD, "Ada")])).toEqual({ ...NONE, same: ["a"] });
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it("never overwrites a later save, and takes one made in DynamoDB meanwhile", async () => {
    here("a", NEW, "saved in the new app");
    here("b", OLD, "from the first copy");
    const result = await run([profile("a", OLD, "old"), profile("b", NEW, "saved in between")]);
    expect(result).toEqual({ ...NONE, copied: ["b"], newerHere: ["a"] });
    expect(headlineOf("a")).toBe("saved in the new app");
    expect(headlineOf("b")).toBe("saved in between");
  });

  it("leaves a save that lands between its check and its write", async () => {
    executeRaw.mockImplementationOnce(() => {
      here("a", NEW, "just saved");
      return Promise.resolve(0);
    });
    expect(await run([profile("a", OLD, "old")])).toEqual({ ...NONE, newerHere: ["a"] });
    expect(headlineOf("a")).toBe("just saved");
  });

  it("copies a record with no date only where there is none", async () => {
    here("b", OLD, "here");
    const result = await run([profile("a", undefined, "A"), profile("b", undefined, "B")]);
    expect(result).toEqual({ ...NONE, copied: ["a"], newerHere: ["b"] });
    expect(headlineOf("b")).toBe("here");
  });

  it("writes nothing on a dry run, and says what it would do", async () => {
    here("b", NEW, "here");
    const result = await run([profile("a", OLD, "A"), profile("b", OLD, "B")], true);
    expect(result).toEqual({ ...NONE, copied: ["a"], newerHere: ["b"] });
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it("leaves out a deleted account and the copy from before there were accounts", async () => {
    const result = await run([
      profile("gone", OLD, "x"),
      { PK: "PROFILE", SK: "v1", narrative: {} },
    ]);
    expect(result).toEqual({ ...NONE, noAccount: ["gone"], beforeAccounts: ["PROFILE"] });
    expect(rows.size).toBe(0);
  });

  it("reports what it can't read rather than dropping it", async () => {
    const items = [
      { PK: "SOMETHING#a", SK: "v1" },
      { PK: "PROFILE#a", SK: "v2" },
      { PK: "PROFILE#", SK: "v1" },
      { PK: "PROFILE#b", SK: "v1", tags: new Set(["x"]) },
    ];
    expect((await run(items)).failed).toEqual([
      "SOMETHING#a",
      "PROFILE#a",
      "PROFILE#",
      "PROFILE#b",
    ]);
    // A CV key in the profile table isn't a profile.
    expect((await run([{ PK: "CV#a", SK: "v1" }])).failed).toEqual(["CV#a"]);
  });

  it("reads each record back, and fails one that isn't what it sent", async () => {
    executeRaw.mockImplementationOnce(() => {
      here("a", OLD, "damaged");
      return Promise.resolve(1);
    });
    expect(await run([profile("a", OLD, "Ada")])).toEqual({ ...NONE, failed: ["a"] });
    executeRaw.mockResolvedValueOnce(1); // says it wrote, but there is no row
    expect(await run([profile("b", OLD, "B")])).toEqual({ ...NONE, failed: ["b"] });
  });

  it("copies text Postgres would refuse once it is mended", async () => {
    expect(await run([profile("a", OLD, "A\u0000da \ud83d")])).toEqual({ ...NONE, copied: ["a"] });
    expect(headlineOf("a")).toBe("Ada \ufffd");
  });
});

describe("the deploy's copy step", () => {
  const dir = mkdtempSync(join(tmpdir(), "copy-step-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Runs the script with an `aws` that logs its arguments, and answers as told. */
  function deployCopy(answers: { task?: string; exit?: string }, args: string[] = []) {
    const log = join(dir, "calls");
    writeFileSync(log, "");
    writeFileSync(
      join(dir, "aws"),
      `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
case "$1 $2" in
  "ec2 describe-subnets") echo subnet-1 ;;
  "ec2 describe-security-groups") echo sg-1 ;;
  "ecs run-task") echo "${answers.task ?? "arn:aws:ecs:task/1"}" ;;
  "ecs describe-tasks") echo "${answers.exit ?? "0"}" ;;
esac
`,
    );
    chmodSync(join(dir, "aws"), 0o755);
    let ok = true;
    try {
      execFileSync("bash", ["deploy/copy-from-dynamodb.sh", ...args], {
        env: { PATH: `${dir}:/usr/bin:/bin`, APP_NAME: "careerops" },
        stdio: "pipe",
      });
    } catch {
      ok = false;
    }
    return { ok, calls: readFileSync(log, "utf8").trim().split("\n") };
  }
  const overridesOf = (calls: string[]) =>
    JSON.parse(/--overrides (\{.*\}) --query/.exec(calls[2]!)![1]!) as unknown;

  it("runs the copy with the migrate task's definition and waits for it", () => {
    const { ok, calls } = deployCopy({});
    expect(ok).toBe(true);
    expect(calls[2]).toContain(
      "ecs run-task --cluster careerops --task-definition careerops-migrate",
    );
    expect(calls[2]).toContain("subnets=[subnet-1],securityGroups=[sg-1]");
    expect(overridesOf(calls)).toEqual({
      containerOverrides: [{ name: "migrate", command: ["run", "db:move-from-dynamodb:prod"] }],
    });
    expect(calls[3]).toContain("ecs wait tasks-stopped");
  });

  it("can be a dry run", () => {
    const { calls } = deployCopy({}, ["--dry-run"]);
    expect(overridesOf(calls)).toEqual({
      containerOverrides: [
        { name: "migrate", command: ["run", "db:move-from-dynamodb:prod", "--", "--dry-run"] },
      ],
    });
  });

  it.each([
    ["the copy fails", { exit: "1" }],
    ["the copy is stopped before it ends", { exit: "None" }],
    ["the task doesn't start", { task: "None" }],
  ])("stops the deploy when %s", (_what, answers) => {
    expect(deployCopy(answers).ok).toBe(false);
  });

  it("comes before the new version starts and again once it has replaced the old", () => {
    const steps = readFileSync(".github/workflows/deploy.yml", "utf8");
    const at = (text: string, from = 0) => {
      const i = steps.indexOf(text, from);
      expect(i, text).toBeGreaterThan(-1);
      return i;
    };
    const migrated = at("Migration exit code");
    const first = at("run: deploy/copy-from-dynamodb.sh", migrated);
    const started = at("aws ecs update-service", first);
    const replaced = at("aws ecs wait services-stable", started);
    at("run: deploy/copy-from-dynamodb.sh", replaced);
    expect(steps.indexOf("aws ecs update-service")).toBe(started);
  });

  it("runs a command the image has", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(scripts["db:move-from-dynamodb:prod"]).toBe("node dist/cli/move-from-dynamodb.js");
  });
});
