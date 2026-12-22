/**
 * In-app alerts against real Postgres. The unit tests check the shape of the
 * queries; this runs them against real rows: who gets a background refresh,
 * what counts as a new match, the hourly `lastActiveAt` bump, and which job
 * the worker claims first.
 *
 * Run it only against an isolated database, with no worker pointed at it.
 * `enqueueBackgroundRefresh` reads every user and `claimNextJob` claims any
 * queued job, so on a shared database it would queue refreshes for real users,
 * and a worker would score them with real AI calls. So the suite skips unless
 * the database's name ends in `_test`; `beforeAll` removes the Redis and ECS
 * settings before anything is queued, and refuses to run if any user outside
 * this file could be queued.
 *
 * The tests share state and run in order: "clears everything once marked seen"
 * sets U's `alertsSeenAt`, which the test after it relies on, and the claim
 * test runs last because it drops the jobs the earlier tests made.
 */
import { randomUUID } from "node:crypto";

import { AppStatus, type JobStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { markAlertsSeen, newMatchesForUser, touchLastActive } from "../../src/lib/alerts.js";
import {
  enqueueBackgroundRefresh,
  refreshCandidateWhere,
} from "../../src/lib/background-refresh.js";
import { db } from "../../src/lib/db.js";
import { claimNextJob } from "../../src/lib/jobs.js";
import { getActivePostings } from "../../src/lib/postings.js";

const NOW = new Date("2026-12-22T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const URL_PREFIX = "https://e2e-alerts.test/";
const COMPANY = "e2e-alerts Co";
const ROLE = "Backend Engineer";

const before = (ms: number) => new Date(NOW.getTime() - ms);
const after = (ms: number) => new Date(NOW.getTime() + ms);

const testUserIds: string[] = [];
/** Refresh jobs the enqueue made for users outside this file. The guard should keep it empty. */
const strayJobIds: string[] = [];

async function makeUser(fields: {
  onboardedAt: Date | null;
  lastActiveAt: Date | null;
  alertsEnabled?: boolean;
}) {
  const user = await db.user.create({
    data: {
      email: `e2e-alerts-${randomUUID()}@test.local`,
      name: "e2e-alerts",
      createdAt: before(30 * DAY),
      onboardedAt: fields.onboardedAt,
      lastActiveAt: fields.lastActiveAt,
      alertsEnabled: fields.alertsEnabled ?? true,
      alertsSeenAt: null,
    },
  });
  testUserIds.push(user.id);
  return user;
}

interface MatchFields {
  createdAt: Date;
  /** Defaults to `createdAt`. */
  evaluatedAt?: Date | null;
  recommendation?: string;
  status?: AppStatus;
  eligibilityStatus?: string | null;
  manual?: boolean;
  /** The posting's trust level. Defaults to "high". */
  trustLevel?: string | null;
  /** Whether the posting is still open. Defaults to true. */
  active?: boolean;
  /** False: no posting in the shared corpus has this job's link. */
  inCorpus?: boolean;
}

/** A scored job on its own posting. With only `createdAt` given, it is a new strong match. */
async function makeMatch(userId: string, fields: MatchFields) {
  const url = `${URL_PREFIX}${randomUUID()}`;
  if (fields.inCorpus !== false) {
    await db.posting.create({
      data: {
        url,
        company: COMPANY,
        title: ROLE,
        source: "e2e",
        active: fields.active ?? true,
        trustLevel: fields.trustLevel === undefined ? "high" : fields.trustLevel,
        createdAt: before(DAY),
        firstSeenAt: before(DAY),
        lastSeenAt: before(DAY),
      },
    });
  }
  const row = await db.application.create({
    data: {
      userId,
      url,
      date: "2026-12-22",
      company: COMPANY,
      role: ROLE,
      score: "4.5/5",
      scoreNumeric: 4.5,
      status: fields.status ?? AppStatus.Evaluated,
      pdf: "",
      reportName: "",
      recommendation: fields.recommendation ?? "APPLY_NOW",
      eligibilityStatus: fields.eligibilityStatus === undefined ? "ok" : fields.eligibilityStatus,
      manual: fields.manual ?? false,
      createdAt: fields.createdAt,
      evaluatedAt: fields.evaluatedAt === undefined ? fields.createdAt : fields.evaluatedAt,
    },
  });
  return { id: row.id, url, createdAt: row.createdAt };
}

function makeJob(userId: string, command: string, status: JobStatus, createdAt: Date) {
  return db.job.create({ data: { userId, command, status, createdAt } });
}

type User = Awaited<ReturnType<typeof makeUser>>;
type Match = Awaited<ReturnType<typeof makeMatch>>;

let ok: User;
let notOnboarded: User;
/** The user whose matches the alert tests read. */
let U: User;
/** A user with more new matches than the strip shows. */
let V: User;
let A1: Match;
let A2: Match;
let A3: Match;
let A12: Match;
let A13: Match;

/** The database name in a connection URL; null when there is none or it can't be read. */
function databaseName(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return decodeURIComponent(new URL(url).pathname.slice(1)) || null;
  } catch {
    return null;
  }
}

// Only a database whose name ends in `_test` counts as isolated. The other e2e
// files run against the dev database in .env, so this file skips rather than
// failing the whole `npm run test:e2e`.
const DB_NAME = databaseName(process.env.DATABASE_URL);
const ISOLATED = DB_NAME?.endsWith("_test") ?? false;
if (!ISOLATED) {
  console.warn(
    "[alerts.e2e] skipped: it queues and claims jobs, so it runs only against a database " +
      `whose name ends in "_test" (DATABASE_URL names ${DB_NAME === null ? "none" : `"${DB_NAME}"`}).`,
  );
}

/**
 * Set, these make the enqueue publish to Redis and ask ECS to start a worker.
 * job-signal.ts and worker-scaling.ts read them when called, not at import, so
 * removing them in `beforeAll` is early enough, even after dotenv loaded .env.
 */
const WORKER_ENV = ["REDIS_URL", "ECS_CLUSTER_NAME", "WORKER_SERVICE_NAME"] as const;
const savedWorkerEnv = new Map<string, string>();

describe.skipIf(!ISOLATED)("in-app alerts (live Postgres)", () => {
  beforeAll(async () => {
    for (const name of WORKER_ENV) {
      const value = process.env[name];
      if (value !== undefined) savedWorkerEnv.set(name, value);
      delete process.env[name];
    }

    const outsiders = await db.user.count({ where: refreshCandidateWhere(NOW) });
    if (outsiders > 0) {
      throw new Error(
        `${outsiders} user(s) already in this database would get a background refresh. ` +
          "Run this file only against an isolated test database.",
      );
    }

    // Every user except `ok` breaks exactly one rule and meets the other three.
    const onboarded = before(30 * DAY);
    ok = await makeUser({ onboardedAt: onboarded, lastActiveAt: before(14 * DAY) });
    notOnboarded = await makeUser({ onboardedAt: null, lastActiveAt: before(HOUR) });
    await makeUser({ onboardedAt: onboarded, lastActiveAt: before(HOUR), alertsEnabled: false });
    await makeUser({ onboardedAt: onboarded, lastActiveAt: before(14 * DAY + 1) }); // idle
    await makeUser({ onboardedAt: onboarded, lastActiveAt: null }); // never active
    const queued = await makeUser({ onboardedAt: onboarded, lastActiveAt: before(HOUR) });
    await makeJob(queued.id, "scan", "Queued", before(5 * MINUTE));
    const running = await makeUser({ onboardedAt: onboarded, lastActiveAt: before(HOUR) });
    await makeJob(running.id, "evaluate", "Running", before(5 * MINUTE));

    // lastActiveAt null, so the enqueue leaves them out and the hourly bump writes at once.
    U = await makeUser({ onboardedAt: before(10 * DAY), lastActiveAt: null });
    V = await makeUser({ onboardedAt: before(10 * DAY), lastActiveAt: null });

    // A strong match that would count if the user had onboarded.
    await makeMatch(notOnboarded.id, { createdAt: before(HOUR) });

    // Counted, newest found first.
    A1 = await makeMatch(U.id, {
      createdAt: before(1 * HOUR),
      trustLevel: "high",
      eligibilityStatus: "ok",
    });
    A2 = await makeMatch(U.id, {
      createdAt: before(2 * HOUR),
      recommendation: "APPLY_WITH_TWEAKS",
      trustLevel: null,
      eligibilityStatus: null,
    });
    A12 = await makeMatch(U.id, { createdAt: before(3 * HOUR), eligibilityStatus: "check" });
    A13 = await makeMatch(U.id, { createdAt: before(4 * HOUR), trustLevel: "medium" });

    // Ignored. Each was found after A1, so one counted by mistake would also come first.
    const recent = before(30 * MINUTE);
    A3 = await makeMatch(U.id, { createdAt: recent, trustLevel: "low" });
    await makeMatch(U.id, { createdAt: recent, active: false }); // A4
    await makeMatch(U.id, { createdAt: recent, recommendation: "MONITOR" }); // A5
    await makeMatch(U.id, { createdAt: recent, eligibilityStatus: "blocked" }); // A6
    await makeMatch(U.id, { createdAt: recent, status: AppStatus.Applied }); // A7
    await makeMatch(U.id, { createdAt: before(10 * DAY + MINUTE) }); // A8: scored before onboarding
    await makeMatch(U.id, { createdAt: recent, manual: true }); // A9
    await makeMatch(U.id, { createdAt: recent, inCorpus: false }); // A10
    await makeMatch(U.id, { createdAt: recent, evaluatedAt: null }); // A14: never scored
  });

  afterAll(async () => {
    await db.job.deleteMany({
      where: { OR: [{ userId: { in: testUserIds } }, { id: { in: strayJobIds } }] },
    });
    // Their applications cascade.
    await db.user.deleteMany({ where: { id: { in: testUserIds } } });
    await db.posting.deleteMany({ where: { url: { startsWith: URL_PREFIX } } });
    await db.$disconnect();
    for (const [name, value] of savedWorkerEnv) process.env[name] = value;
  });

  it("queues a refresh only for the user who meets every rule", async () => {
    const earlier = await db.job.findMany({ where: { command: "refresh" }, select: { id: true } });
    await enqueueBackgroundRefresh(NOW);
    const strays = await db.job.findMany({
      where: {
        command: "refresh",
        id: { notIn: earlier.map((j) => j.id) },
        userId: { notIn: testUserIds },
      },
      select: { id: true },
    });
    strayJobIds.push(...strays.map((j) => j.id));

    const refreshed = await db.job.findMany({
      where: { userId: { in: testUserIds }, command: "refresh" },
    });
    expect(refreshed.map((j) => j.userId)).toEqual([ok.id]);

    // The claim test below needs an empty queue.
    await db.job.deleteMany({ where: { id: { in: strayJobIds } } });
  });

  it("finds new strong matches by every rule, newest first", async () => {
    const result = await newMatchesForUser(U.id, 10);
    expect(result).toMatchObject({
      count: 4,
      items: [{ id: A1.id }, { id: A2.id }, { id: A12.id }, { id: A13.id }],
    });
    expect(result.items[0]).toEqual({
      id: A1.id,
      company: COMPANY,
      role: ROLE,
      url: A1.url,
      score: 4.5,
      recommendation: "APPLY_NOW",
      foundAt: A1.createdAt,
    });
  });

  it("matches unrated and medium-trust postings but not low-trust ones", async () => {
    // A1 high, A2 unrated, A13 medium, A3 low: all active.
    const ours = [A1.url, A2.url, A13.url, A3.url];
    const urlsOf = (postings: { url: string }[]) =>
      postings
        .map((p) => p.url)
        .filter((url) => ours.includes(url))
        .sort();

    expect(urlsOf(await getActivePostings({ excludeLowTrust: true }))).toEqual(
      [A1.url, A2.url, A13.url].sort(),
    );
    expect(urlsOf(await getActivePostings())).toEqual([...ours].sort());
  });

  it("limits items, not the count", async () => {
    const result = await newMatchesForUser(U.id, 1);
    expect(result.count).toBe(4);
    expect(result.items.map((i) => i.id)).toEqual([A1.id]);
  });

  it("shows the strip's 10 when the limit isn't a number", async () => {
    for (let i = 1; i <= 12; i++) await makeMatch(V.id, { createdAt: before(i * MINUTE) });

    const result = await newMatchesForUser(V.id, Number.NaN);
    expect(result.count).toBe(12);
    expect(result.items).toHaveLength(10);
  });

  it("clears everything once marked seen", async () => {
    await markAlertsSeen(U.id, NOW);
    expect(await newMatchesForUser(U.id, 10)).toEqual({ count: 0, items: [] });
  });

  it("a job matched before Mark all as seen but scored after it still alerts", async () => {
    // U's alertsSeenAt is NOW (previous test). Made here, not in beforeAll, or it
    // would join the counts above.
    const A11 = await makeMatch(U.id, { createdAt: before(3 * HOUR), evaluatedAt: after(MINUTE) });
    expect(await newMatchesForUser(U.id, 10)).toMatchObject({ count: 1, items: [{ id: A11.id }] });
  });

  it("gives a user who never onboarded no alerts", async () => {
    expect((await newMatchesForUser(notOnboarded.id, 10)).count).toBe(0);
  });

  it("bumps lastActiveAt at most once an hour", async () => {
    expect(await touchLastActive(U.id, NOW)).toBe(true);
    expect(await touchLastActive(U.id, after(59 * MINUTE))).toBe(false);
    expect(await touchLastActive(U.id, after(61 * MINUTE))).toBe(true);
    const { lastActiveAt } = await db.user.findUniqueOrThrow({
      where: { id: U.id },
      select: { lastActiveAt: true },
    });
    expect(lastActiveAt).toEqual(after(61 * MINUTE));
  });

  it("claims a user's run before an older background refresh", async () => {
    await db.job.deleteMany({ where: { userId: { in: testUserIds } } }); // drop earlier tests' jobs
    expect(await db.job.count({ where: { status: "Queued" } })).toBe(0); // isolated DB only
    await makeJob(U.id, "refresh", "Queued", before(MINUTE));
    await makeJob(ok.id, "scan", "Queued", NOW);
    expect(await claimNextJob()).toMatchObject({ userId: ok.id, command: "scan" });
  });
});
