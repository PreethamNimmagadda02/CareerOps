# In-app Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After each shared scan, new jobs that fit a user and are graded APPLY NOW or APPLY WITH TWEAKS appear inside CareerOps, in a "New for you" strip and a header badge, without the user pressing anything.

**Architecture:** The per-user matching and scoring logic moves out of the `scan` and `evaluate` CLIs into two library functions, `matchNewPostingsForUser` and `evaluatePending`. Characterisation tests pin both CLIs before anything moves. A new worker command, `refresh`, runs both for one user, leaves out low-trust postings and caps scoring at 20 a day. At the end of the shared scan, `enqueueBackgroundRefresh` queues one `refresh` for each active, opted-in user and starts the worker. The web tier only reads: `newMatchesForUser` sits behind `GET /api/alerts`, which the browser polls every 5 minutes while the tab is visible.

**Tech Stack:** TypeScript (ESM; `.js` import suffixes in `src/`), Prisma 7.8 + Postgres with hand-written SQL migrations, Vitest, Next.js 15 App Router in `web/`, ECS worker scale-to-zero, Terraform.

**Spec:** `docs/superpowers/specs/2026-12-22-build-now-design.md`: "Rules every feature follows", "Data model" and "Feature 4 — In-app alerts".

## Deviations from the design

1. **The production scanner can't start the worker today.** The design says the shared scan "then calls the existing `ensureWorkerRunning()`". The scanner's ECS task definition (`deploy/terraform/eventbridge.tf:54`) passes only `local.common_env`. That leaves `ECS_CLUSTER_NAME` and `WORKER_SERVICE_NAME` unset, so `ensureWorkerRunning()` does nothing there. Queued refreshes would wait until a user happened to start the worker. Task 6 adds `local.worker_scaling_env` to the scanner. The scanner already runs as `aws_iam_role.ecs_task`, which holds `ecs:UpdateService` on the worker, so no IAM change is needed. CI doesn't run Terraform, so a person has to run `terraform apply` (see Task 10, Step 6).
2. **`evaluatePending(userId, { limit })` takes more options.** The CLI's flags (`--job`, `--dry-run`, `--recheck`, `--concurrency`, `--provider`, `--model`) have to reach the shared function. Background runs also pass `newestFirst` and `skipUnreadable`. Without them, the 20-a-day budget would go to the oldest unscored rows (stale postings, many of them closed) before the jobs the scan just found, and to pages that can't be read and fail every time. The name stays, and `limit` keeps the design's meaning.
3. **Jobs the user added by hand never count as "new".** The strip shows jobs CareerOps found, so `Application.manual = true` rows are left out. The design's list doesn't mention them.
4. **Existing users start with nothing new.** The `_alerts` migration sets `alertsSeenAt = now()` for every onboarded user. Without it, `coalesce(alertsSeenAt, onboardedAt)` would mark every strong match scored since onboarding as "new" on their first visit after the deploy. `lastActiveAt` is **not** backfilled, so background runs for an existing user begin only after their next dashboard visit, which errs on the side of lower AI cost.
5. **Background runs give way to the user** (the design doesn't cover this). See "Background runs and the user's own runs" below.

## Decisions this plan makes

- **Background runs and the user's own runs.** A `refresh` job belongs to the user, but the app treats it as invisible:
  - The dashboard never shows it as "a run is in progress". `latestActiveJobForUser` ignores background commands, so `GET /api/pipeline/active`, the reattach in `pipeline-provider.tsx`, the onboarding page and the single-flight check never see a refresh.
  - When the user starts a run, the single-flight rule still reattaches them to their *own* queued or running job. If they have none, `startUserJob` cancels their queued or running refresh and then queues their run. A running refresh is stopped at the worker's next heartbeat (about 2 s). Their command does the same work or more, so nothing is lost; the next shared scan queues a fresh refresh.
  - `claimNextJob` claims user-started jobs before background ones. A user's click never waits behind a queue of other users' refreshes. At most it waits for a worker slot to free up, if every slot is busy with a refresh that has already started (each takes a few minutes).
  - Results reach the user through the alert poll. When the count goes up, the dashboard reloads its table in the background.
  - So the user never sees a background run, and their own refresh never holds them up for more than one worker heartbeat.
- **The daily cap counts every row scored in the last 24 hours, by any run** (`Application.evaluatedAt >= now − 24 h`), as the design's formula says. Background scoring therefore never adds to a day on which the user scored many jobs by hand. Background scores stay at or below 20 in any rolling 24 hours, because the rows background runs score are a subset of all scored rows. Failed AI calls don't set `evaluatedAt`, so they don't use up the budget.
- **A job is "new" when it *became* a good match after the user last looked**, so the rule reads `Application.evaluatedAt`, the moment it was graded. A job matched before "Mark all as seen" but graded afterwards (for example, held back by the daily cap) still alerts.
- **"Found N hours ago" still means `Application.createdAt`**, the moment the job was matched for this user. The strip is sorted by that column, newest first, so the ages read in order. A job graded late can therefore show an older age than the jobs around it, which is true.
- **`GET /api/alerts` returns `count` = every new match and `items` = the newest 10.** The badge shows `count`; above 99 it shows "99+".
- **The badge is hidden when the count is 0**, and also during onboarding.
- **`refresh` steps aside at run time** when automatic matching has been switched off, or when the user has a run of their own going. A queued job may wait a while before a worker picks it up.
- **A test scan (`--limit`) and `--no-refresh` don't queue refreshes.**
- **Accepted race:** a user who starts a run in the few milliseconds between `enqueueBackgroundRefresh`'s select and its insert can end up with both jobs. The refresh then steps aside when it starts (Task 5). The existing single-flight check already accepts the same kind of race.

## Coordination with Feature 5

`2026-12-22-05-tailored-resume.md` lands after this plan. It was written as if `tests/pipeline-commands.test.ts` and `tests/jobs.test.ts` don't exist yet, and as if `latestActiveJobForUser` filtered only its own commands. When it is carried out, it must:

- add its tests to those two files rather than create them;
- make the filter `notIn: [...BACKGROUND_COMMANDS, ...TARGETED_COMMANDS]`, so refreshes stay hidden;
- leave `refresh` out of the commands the route accepts. Its planned guard, `!isPipelineCommand(command) || isTargetedCommand(command)`, would let `POST /api/pipeline/refresh` through again. Keep `isUserCommand`. `USER_COMMANDS` is derived by filtering `PIPELINE_COMMANDS`, and once Feature 5's per-job commands exist it filters out **both** `BACKGROUND_COMMANDS` and `TARGETED_COMMANDS`. Task 4's `USER_COMMANDS` test catches it if this is missed.

Feature 5's plan is being updated to extend this plan's `tests/pipeline-commands.test.ts` and `tests/jobs.test.ts` and to widen the `notIn` filter. This plan doesn't add the per-job commands or plan for them.

## Global Constraints

- Migrations are additive only. This feature's one migration is `prisma/migrations/20261222000004_alerts/`. It sorts after Feature 3's `20261222000003_eligibility` and before Feature 5's `20261222000005_tailored_resume`.
- Fixed names: `User.alertsEnabled` (default `true`), `User.alertsSeenAt`, `User.lastActiveAt`; the `refresh` command; `enqueueBackgroundRefresh(now)`; `matchNewPostingsForUser(userId, { skipLowTrust })` in `src/lib/user-match.ts`; `evaluatePending(userId, { limit })` in `src/lib/evaluate-run.ts`; `BACKGROUND_SCORE_DAILY_CAP = 20`; `newMatchesForUser(userId, limit)` in `src/lib/alerts.ts`; `GET /api/alerts`; `POST /api/alerts/seen`.
- Background scoring limit = `max(0, BACKGROUND_SCORE_DAILY_CAP − rows evaluated in the last 24 h)`.
- A refresh is queued per user who is onboarded, has `alertsEnabled`, has `lastActiveAt` within the last **14 days**, and has no queued or running job. The scan then calls `ensureWorkerRunning()`.
- `lastActiveAt` is updated when the dashboard loads `GET /api/applications`, at most once an hour.
- A match is "new" when all of these hold: `evaluatedAt > coalesce(alertsSeenAt, onboardedAt)`; `recommendation IN (APPLY_NOW, APPLY_WITH_TWEAKS)`; `status = Evaluated`; `eligibilityStatus` is not `blocked`; the posting's `trustLevel` is not `low`; the posting is still active.
- The strip shows up to 10 jobs, each with its grade, company, role and age ("found 5 hours ago"). "Mark all as seen" clears it. The badge polls every 5 minutes while the tab is visible. The profile switch reads "Find and score new matches for me automatically" and is on by default.
- Heavy work stays off the web tier: the web tier only enqueues and reads.
- Copy uses plain words. Dates are shown as "12 Dec" or "3 days ago". No email or push; no new third-party services.
- Every task ends green on `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test`, and `cd web && npm run lint && npx tsc --noEmit`.
- `src/` imports use `.js` suffixes. Tests import `../src/lib/x.js` and `../web/lib/x.ts`. Web code imports `src/lib` by relative path with no suffix.
- The `scan` and `evaluate` CLIs keep their flags, output and exit codes. Never run vitest with `-u` on the Task 1 snapshot files.
- Anti-goal: background scoring must not run up AI costs for users who no longer visit.

## Review Focus

1. **Postings and rows nobody has rated yet.** A posting whose `trustLevel` is NULL, or a row whose `eligibilityStatus` is NULL (scored before Feature 3), must count as "not low" and "not blocked". Prisma's `{ not: "low" }` and SQL's `<> 'low'` both silently drop NULLs. Tests: Task 2, `getActivePostings` keeps `trustLevel: null`; Task 7, the SQL uses `IS DISTINCT FROM`; Task 10, live rows with NULLs appear.
2. **A user who opens the app while their refresh is queued or running** should see no "run in progress", and their click should start their own run at once instead of reattaching to the refresh or queuing behind other users' refreshes. Tests: Task 5.
3. **Deploy day.** Existing users must not get a strip full of months-old matches. Users who haven't visited since the deploy must get no background runs. Tests: Task 4 migration check; Task 10, a user with no `lastActiveAt` isn't queued.
4. **A refresh that waited in the queue while the user switched automatic matching off,** or started their own run, must do nothing when it finally starts. Tests: Task 4 (switched off) and Task 5 (own run).
5. **The 20-a-day budget going to the wrong rows.** Background scoring must take the newest unscored rows and skip pages it already couldn't read. Otherwise an old backlog, or one login-walled page, uses the budget on every run, and the jobs the scan just found wait days to be scored and to alert. Tests: Task 3 (`newestFirst`, `skipUnreadable`) and Task 4 (`refreshUser` passes both).

## File map

| File | Responsibility |
|---|---|
| `tests/helpers/run-cli.ts` | Runs a CLI module in-process and captures its output and exit code |
| `src/lib/user-match.ts` | `matchNewPostingsForUser`: match the corpus for one user, insert the shortlist, prune |
| `src/lib/evaluate-run.ts` | `evaluatePending`: score one user's pending rows |
| `src/lib/background-refresh.ts` | Daily cap, `refreshUser`, `enqueueBackgroundRefresh` |
| `src/cli/refresh.ts` | Worker entry for the `refresh` command |
| `src/lib/alerts.ts` | `newMatchesForUser`, `markAlertsSeen`, `touchLastActive`, `setAlertsEnabled` |
| `src/lib/pipeline-commands.ts` | `refresh` command; user commands vs background commands |
| `src/lib/jobs.ts` | Background jobs give way to the user's runs |
| `web/app/api/alerts/route.ts`, `web/app/api/alerts/seen/route.ts` | Alert API |
| `web/lib/alerts-view.ts` | Pure display and polling rules |
| `web/components/alerts-provider.tsx` | Polls alerts; shared by the header and the dashboard |
| `web/components/new-for-you.tsx` | The strip |
| `web/components/alerts-switch.tsx` | The profile switch |
| `tests/e2e/alerts.e2e.ts` | The SQL checked against a live, isolated database |

`src/lib/owner.ts`, `src/worker/index.ts`, `src/lib/worker-scaling.ts`, `web/lib/onboarding.ts`, the `Dockerfile` and `tests/worker-scaling.test.ts` / `tests/onboarding-chain.test.ts` don't change:

- The worker already sets `CAREER_OPS_USER_ID` and runs any `PipelineCommand`.
- "Onboarded" means `User.onboardedAt IS NOT NULL`, the same marker `hasCompletedOnboarding` reads.
- The Docker build compiles all of `src/**/*.ts` into `dist/`.
- Both test files must still pass.

---

### Task 1: Pin the `scan` and `evaluate` CLIs with characterisation tests

**Files:**
- Create: `tests/helpers/run-cli.ts`
- Create: `tests/scan-cli.characterisation.test.ts`
- Create: `tests/evaluate-cli.characterisation.test.ts`
- Create (written by the first run): `tests/__snapshots__/scan-cli.characterisation.test.ts.snap`, `tests/__snapshots__/evaluate-cli.characterisation.test.ts.snap`

**Interfaces:**
- Produces: `runCli(load: () => Promise<unknown>, argv: string[], closeDb: Mock): Promise<{ exitCode: number; lines: string[] }>`. Tasks 2, 3, 4 and 6 reuse it.

These tests describe the CLIs as they are on `main`, with Features 1–3 merged. They pass before any refactor and must keep passing, with no snapshot written or updated, through Tasks 2 and 3.

- [ ] **Step 1: Write the harness in `tests/helpers/run-cli.ts`**

Each CLI runs `main()` when imported and ends with `main().then(closeDb).catch(err => { log.error("❌ Fatal: …"); process.exit(1) })`. The harness has to stop `main` at its own `process.exit` the way a real exit would, but must let the top-level handler's exit return. Otherwise that exit becomes an unhandled rejection.

```ts
export class ExitSignal extends Error {
  constructor(readonly code: number) {
    super(`process.exit(${code})`);
  }
}

export async function runCli(load: () => Promise<unknown>, argv: string[], closeDb: Mock) {
  const lines: string[] = [];
  let exitCode: number | undefined;
  let finish!: () => void;
  const finished = new Promise<void>((r) => (finish = r));
  const write = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    for (const l of String(chunk).split("\n").slice(0, -1))
      lines.push(l.replace(/^\[\d\d:\d\d:\d\d\] /, "")); // drop log.step's timestamp
    return true;
  });
  const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCode ??= code ?? 0;
    // The top-level handler logs "❌ Fatal: …" just before its own exit: let that one return.
    if (lines.at(-1)?.startsWith("❌ Fatal:")) {
      finish();
      return undefined as never;
    }
    throw new ExitSignal(code ?? 0); // an exit inside main(): stop main like a real exit
  }) as typeof process.exit);
  closeDb.mockImplementation(async () => finish());
  const savedArgv = process.argv;
  process.argv = ["node", "cli", ...argv];
  vi.resetModules();
  try {
    await load();
    await finished;
  } finally {
    process.argv = savedArgv;
    write.mockRestore();
    exit.mockRestore();
  }
  return {
    exitCode: exitCode ?? 0,
    lines: lines.filter((l) => !l.startsWith("❌ Fatal: process.exit(")),
  };
}
```

Rules for both test files:
- Create every mock function inside `vi.hoisted(...)`, so that `vi.resetModules()` re-imports the CLI against the same instances.
- Mock every module the CLI imports that does I/O; leave pure modules real.
- Fix the clock with `vi.setSystemTime(new Date("2026-12-22T12:00:00Z"))`.
- `load` is `() => import("../src/cli/scan.ts")` (or `evaluate.ts`).

- [ ] **Step 2: Write `tests/scan-cli.characterisation.test.ts`**

Mocks:
- `../src/lib/db.js`: `db.application.{createMany, findMany, deleteMany}`, `db.posting.findMany` and `closeDb`. Route `application.findMany` by its `select`.
- `../src/lib/owner.js` → `"u1"`.
- `../src/lib/profile-store.js`, `../src/lib/profile-validation.js`, `../src/lib/postings.js` and `../src/lib/url-validator.js`.
- `../src/lib/matching.js` with plain fakes:
  - a title is engineering unless it contains "Sales";
  - a location is eligible unless it is "Mars";
  - a job is high-signal unless its title contains "Intern";
  - `normalizeMatchingPrefs` returns its input.

The corpus has 6 postings: a "Sales" title, a "Mars" location, a duplicate URL, an "Intern" title, and two that pass, one of which is already tracked. Pruning sees one stale row and one row whose posting is still active.

```ts
it("matches, adds and prunes with --compact", async () => {
  const run = await runCli(load, ["--compact", "--concurrency", "12"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(m.createMany.mock.calls).toMatchSnapshot();
  expect(m.deleteMany.mock.calls).toMatchSnapshot();
  expect(run.lines).toMatchSnapshot();
});
it("only prunes untouched rows: no notes, no pasted description, not added by hand", async () => {
  await runCli(load, ["--compact"], m.closeDb);
  expect(m.deleteMany.mock.calls[0][0].where).toMatchObject({
    userId: "u1", manual: false, notes: null, jdText: null, id: { in: ["stale-row"] },
  });
});
it("exits 1 and writes nothing when matching preferences are missing", async () => {
  // validateMatchingReadiness → { ok: false, missing: ["Add at least one job title"] }
  const run = await runCli(load, ["--compact"], m.closeDb);
  expect(run.exitCode).toBe(1);
  expect(m.createMany).not.toHaveBeenCalled();
  expect(m.deleteMany).not.toHaveBeenCalled();
  expect(run.lines).toMatchSnapshot();
});
it("browser-checks only untracked shortlisted jobs with --fallback", async () => {
  // validateJobUrls resolves [] (the untracked job is gone)
  await runCli(load, ["--compact", "--fallback", "--browser-concurrency", "5"], m.closeDb);
  expect(m.validateJobUrls).toHaveBeenCalledWith([expect.objectContaining({ url: UNTRACKED_URL })], 5);
  expect(m.createMany.mock.calls[0][0].data.map((r: { url: string }) => r.url)).not.toContain(UNTRACKED_URL);
});
it("warns when the corpus is empty", async () => {
  // postingCorpusStatus → { active: 0, lastSeenAt: null }; getActivePostings → []
  const run = await runCli(load, ["--compact"], m.closeDb);
  expect(m.createMany).not.toHaveBeenCalled();
  expect(run.lines).toMatchSnapshot();
});
```

- [ ] **Step 3: Write `tests/evaluate-cli.characterisation.test.ts`**

Mocks:
- `dotenv/config` → `{}`, so the developer's `.env` can't leak in.
- `playwright` → `chromium.launch` resolving `{ close: vi.fn() }`.
- `../src/lib/env.js`, `../src/lib/owner.js` → `"u1"`, `../src/lib/profile-store.js`, `../src/lib/cv-store.js`, `../src/lib/profile-validation.js` and `../src/lib/candidate-loader.js`.
- `../src/lib/llm.js`: mock `callLLM`; keep the real `resolveProvider` via `importOriginal`.
- `../src/lib/jd.js`: mock `fetchJD`; keep the rest real.
- `../src/lib/postings.js` and `../src/lib/tracker.js`.
- `../src/lib/db.js`: `closeDb` only.

Environment: set `NVIDIA_API_KEY = "test-key"` and delete `CAREER_OPS_PROVIDER` and `CAREER_OPS_MODEL`.

Always pass `--concurrency 1`, so the log order is fixed.

`callLLM` resolves a canned report that `parseEvaluation` reads as `4.2` and `APPLY_NOW`, and that Feature 3's eligibility section parses.

Rows, in `getApplications` order:
- `done`: scored, with a report;
- `cached`: its posting JD is cached;
- `pasted`: `jdText` set;
- `wall`: cache miss, and `fetchJD` returns a sign-in page.

```ts
it("scores pending rows up to --limit and skips complete ones", async () => {
  const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(m.updateTracker.mock.calls).toMatchSnapshot();
  expect(m.writeReport.mock.calls).toMatchSnapshot();
  expect(m.markJdUnreadable).toHaveBeenCalledWith("wall", "u1", expect.any(String));
  expect(run.lines).toMatchSnapshot();
});
it("stops at --limit", async () => {
  await runCli(load, ["--limit", "1", "--concurrency", "1"], m.closeDb);
  expect(m.callLLM).toHaveBeenCalledTimes(1);
  expect(m.updateTracker.mock.calls[0][0]).toBe("cached");
});
it("re-scores complete rows with --recheck", async () => {
  await runCli(load, ["--limit", "5", "--recheck", "--concurrency", "1"], m.closeDb);
  expect(m.updateTracker.mock.calls.map((c) => c[0])).toContain("done");
});
it("makes no AI calls with --dry-run", async () => {
  const run = await runCli(load, ["--limit", "5", "--dry-run", "--concurrency", "1"], m.closeDb);
  expect(m.callLLM).not.toHaveBeenCalled();
  expect(run.lines).toMatchSnapshot();
});
it("exits 1 when --job names no pending row", async () => {
  const run = await runCli(load, ["--job", "nope", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(1);
  expect(run.lines).toContain("❌ Row #nope not found or already has a score/report.");
});
it("exits 0 with nothing to do and never opens a browser", async () => {
  // every row complete
  const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(run.lines).toContain("✅ No pending N/A jobs to evaluate. All done!");
  expect(m.launch).not.toHaveBeenCalled();
});
it("exits 1 when the profile is incomplete", async () => {
  const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(1);
  expect(run.lines).toMatchSnapshot();
});
it("fails the run when every AI call fails", async () => {
  // callLLM rejects; `wall` is unreadable, so 2 attempts fail
  const run = await runCli(load, ["--limit", "5", "--concurrency", "1"], m.closeDb);
  expect(run.exitCode).toBe(1);
  expect(run.lines.at(-1)).toBe("❌ Fatal: No jobs could be checked — all 2 attempt(s) failed.");
});
```

- [ ] **Step 4: Run them against the unchanged CLIs**

Run: `npx vitest run tests/scan-cli.characterisation.test.ts tests/evaluate-cli.characterisation.test.ts`
Expected: PASS, and the first run writes the two `.snap` files. Open the snapshots. They must show real CLI output, such as `📊 Progress: 6/6 postings scanned` and `📊 Progress: 1/2 roles evaluated`, and no mock noise.

- [ ] **Step 5: Run them again**

Expected: PASS with no snapshots written.

- [ ] **Step 6: Commit**

```bash
git add tests/helpers/run-cli.ts tests/scan-cli.characterisation.test.ts tests/evaluate-cli.characterisation.test.ts tests/__snapshots__
git commit -m "test: pin the scan and evaluate CLIs before extracting them"
```

---

### Task 2: Extract `matchNewPostingsForUser`

**Files:**
- Create: `src/lib/user-match.ts`
- Modify: `src/cli/scan.ts` (the body of `main`, lines 50–232, moves out)
- Modify: `src/lib/postings.ts:75-88` (`getActivePostings`)
- Test: `tests/user-match.test.ts`, `tests/postings.test.ts` (both new)

**Interfaces:**
- Consumes: `runCli` (Task 1).
- Produces:

```ts
export interface MatchOptions {
  /** Leave out postings whose trustLevel is "low" (background runs). Default false. */
  skipLowTrust?: boolean;
  /** --fallback: browser-check untracked shortlisted jobs before adding them. Default false. */
  browserValidate?: boolean;
  /** --browser-concurrency. Default 3. */
  browserConcurrency?: number;
}
export type MatchResult =
  | { status: "not_ready"; missing: string[] }
  | { status: "ok"; shortlist: RelevantJob[]; added: number; pruned: number };
export function matchNewPostingsForUser(userId: string, opts?: MatchOptions): Promise<MatchResult>;
// src/lib/postings.ts
export function getActivePostings(opts?: { excludeLowTrust?: boolean }): Promise<Job[]>;
```

- [ ] **Step 1: Move the code**

Move lines 52–232 of `main()` into `matchNewPostingsForUser` with every log line unchanged. Only these things change:
- The readiness branch logs the same lines, then returns `{ status: "not_ready", missing }` instead of calling `process.exit(1)`.
- `browserValidate` and `browserConcurrency` come from `opts`.
- `added` is `addedCount`, or 0 when the shortlist is empty; `pruned` is the prune `count`, or 0.

`scan.ts` keeps all its flags (`--compact`, `--verbose`, `--fallback`, `--browser-concurrency`; `--concurrency` is still accepted and ignored). Its `main()` becomes:
1. resolve the owner;
2. call `matchNewPostingsForUser(userId, { browserValidate: args.has("--fallback"), browserConcurrency: args.number("--browser-concurrency", 3) })`;
3. if the result is `not_ready`, call `process.exit(1)`;
4. if `compact`, call `printCompact(result.shortlist, verbose)`.

`printCompact` stays in the CLI.

- [ ] **Step 2: Run the characterisation test**

Run: `npx vitest run tests/scan-cli.characterisation.test.ts`
Expected: PASS, with no snapshots written or updated. If a snapshot differs, the move changed behaviour: fix the code, never the snapshot.

- [ ] **Step 3: Write the failing tests**

`tests/postings.test.ts` (mock `../src/lib/db.js` with `db.posting.findMany` resolving `[]`):

```ts
it("lists every active posting by default", async () => {
  await getActivePostings();
  expect(vi.mocked(db.posting.findMany).mock.calls[0][0]?.where).toEqual({ active: true });
});
it("leaves out low-trust postings but keeps ones not rated yet", async () => {
  await getActivePostings({ excludeLowTrust: true });
  expect(vi.mocked(db.posting.findMany).mock.calls[0][0]?.where).toEqual({
    active: true,
    OR: [{ trustLevel: null }, { trustLevel: { not: "low" } }],
  });
});
```

`tests/user-match.test.ts` (the same mocks as Task 1's scan test, with `getActivePostings` mocked):

```ts
it("asks for trusted postings only when skipLowTrust is set", async () => {
  await matchNewPostingsForUser("u1", { skipLowTrust: true });
  expect(m.getActivePostings).toHaveBeenCalledWith({ excludeLowTrust: true });
});
it("keeps low-trust postings for a manual scan", async () => {
  await matchNewPostingsForUser("u1");
  expect(m.getActivePostings).toHaveBeenCalledWith({ excludeLowTrust: false });
});
it("returns not_ready instead of exiting", async () => {
  // validateMatchingReadiness → { ok: false, missing: ["Add at least one job title"] }
  const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  expect(await matchNewPostingsForUser("u1")).toEqual({
    status: "not_ready", missing: ["Add at least one job title"],
  });
  expect(exit).not.toHaveBeenCalled();
  expect(m.createMany).not.toHaveBeenCalled();
});
it("reports how many rows it added and pruned", async () => {
  // createMany → { count: 2 }, deleteMany → { count: 1 }
  expect(await matchNewPostingsForUser("u1")).toMatchObject({ status: "ok", added: 2, pruned: 1 });
});
```

- [ ] **Step 4: Run them to make sure they fail**

Run: `npx vitest run tests/user-match.test.ts tests/postings.test.ts`
Expected: FAIL. `getActivePostings` ignores its argument, and it's called with no argument.

- [ ] **Step 5: Implement the option**

`getActivePostings` adds the `OR` clause when `excludeLowTrust` is set, and keeps whatever `select` Feature 2 left there. `matchNewPostingsForUser` always passes `{ excludeLowTrust: opts.skipLowTrust ?? false }`.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run tests/user-match.test.ts tests/postings.test.ts tests/scan-cli.characterisation.test.ts && npm run typecheck`
Expected: PASS, with no snapshots written, and no type errors.

- [ ] **Step 7: Commit**

```bash
git add src/lib/user-match.ts src/cli/scan.ts src/lib/postings.ts tests/user-match.test.ts tests/postings.test.ts
git commit -m "refactor(scan): move per-user matching into matchNewPostingsForUser"
```

---

### Task 3: Extract `evaluatePending`

**Files:**
- Create: `src/lib/evaluate-run.ts`
- Modify: `src/cli/evaluate.ts` (lines 73–300 move out; lines 45–71 stay)
- Modify: `src/types.ts` (`ApplicationRow` gains `jdError?: string | null`), `src/lib/tracker.ts:15-27` (`getApplications` maps `jdError`)
- Test: `tests/evaluate-run.test.ts`

**Interfaces:**
- Consumes: `runCli` (Task 1).
- Produces:

```ts
export interface EvaluateOptions {
  limit: number;
  onlyRow?: string | null;   // --job
  dryRun?: boolean;          // --dry-run
  recheck?: boolean;         // --recheck
  concurrency?: number;      // --concurrency; default 8
  provider?: string;         // --provider; default process.env.CAREER_OPS_PROVIDER || "nvidia"
  model?: string | null;     // --model; default process.env.CAREER_OPS_MODEL, else the provider's default
  newestFirst?: boolean;     // take the newest pending rows first; default false
  skipUnreadable?: boolean;  // skip rows with jdError and no pasted jdText; default false
}
export type EvaluateResult =
  | { status: "not_ready"; missing: string[] }
  | { status: "row_not_found"; row: string }
  | { status: "nothing_to_do" }
  | { status: "done"; evaluated: number; skipped: number; unreadable: number; errors: number };
export function evaluatePending(userId: string, opts: EvaluateOptions): Promise<EvaluateResult>;
```

It still throws `Error("No jobs could be checked — all N attempt(s) failed.")` exactly as today.

- [ ] **Step 1: Move the code**

The CLI keeps lines 46–71 (arg parsing, `loadEnv()`, provider resolution, the API-key warning and the five header lines), so its output keeps its order. After that, it:
1. resolves the owner;
2. calls `evaluatePending(userId, { limit, onlyRow, dryRun, recheck, concurrency, provider: providerArg, model: modelArg })`;
3. on `not_ready` or `row_not_found`, calls `process.exit(1)`;
4. on `nothing_to_do` or `done`, returns.

Everything from the readiness check (line 78) to the "all failed" throw (line 300) moves into `evaluatePending`, with every log line unchanged. `evaluatePending` resolves the provider, model and API key from `opts` itself, the same way, without logging. The `process.exit(0)` for "nothing pending" becomes `return { status: "nothing_to_do" }`. The exit code is still 0; `closeDb` now runs first. If Feature 3 put eligibility parsing between `parseEvaluation` and `updateTracker`, it moves with the rest.

- [ ] **Step 2: Run the characterisation test**

Run: `npx vitest run tests/evaluate-cli.characterisation.test.ts`
Expected: PASS, with no snapshots written or updated.

- [ ] **Step 3: Write the failing tests in `tests/evaluate-run.test.ts`**

Use the same mocks as Task 1's evaluate test. `updatedIds()` returns the first argument of each `updateTracker` call.

```ts
it("takes the newest pending rows first when asked", async () => {
  // getApplications → [old, mid, newest] (createdAt ascending, as today), all unscored and cached
  await evaluatePending("u1", { limit: 2, newestFirst: true, concurrency: 1 });
  expect(updatedIds()).toEqual(["newest", "mid"]);
});
it("keeps oldest-first by default", async () => {
  await evaluatePending("u1", { limit: 2, concurrency: 1 });
  expect(updatedIds()).toEqual(["old", "mid"]);
});
it("skips rows whose page couldn't be read when asked", async () => {
  // wall: { jdError: "sign-in page", jdText: null }; wallPasted: { jdError: "sign-in page", jdText: JD }
  await evaluatePending("u1", { limit: 5, skipUnreadable: true, concurrency: 1 });
  expect(m.getPostingJD).not.toHaveBeenCalledWith(WALL_URL);
  expect(m.fetchJD).not.toHaveBeenCalled();
  expect(updatedIds()).toContain("wallPasted");
});
it("still tries unreadable rows by default", async () => {
  await evaluatePending("u1", { limit: 5, concurrency: 1 });
  expect(m.getPostingJD).toHaveBeenCalledWith(WALL_URL);
});
it("returns not_ready instead of exiting", async () => {
  // validateCandidateReadiness → { ok: false, missing: ["Upload your CV"] }
  expect(await evaluatePending("u1", { limit: 5 })).toEqual({
    status: "not_ready", missing: ["Upload your CV"],
  });
});
it("returns nothing_to_do when every row is scored", async () => {
  expect(await evaluatePending("u1", { limit: 5 })).toEqual({ status: "nothing_to_do" });
});
it("returns its counts", async () => {
  expect(await evaluatePending("u1", { limit: 5, concurrency: 1 })).toEqual({
    status: "done", evaluated: 2, skipped: 0, unreadable: 1, errors: 0,
  });
});
```

- [ ] **Step 4: Run them to make sure they fail**

Run: `npx vitest run tests/evaluate-run.test.ts`
Expected: FAIL on `newestFirst` and `skipUnreadable`. They aren't implemented yet, and `getApplications` doesn't map `jdError`.

- [ ] **Step 5: Implement**

- `getApplications` maps `jdError: app.jdError`.
- In `evaluatePending`, right after the "already have a report and score" log: when `skipUnreadable` is set, drop rows with `jdError` set and no `jdText`. If any were dropped, log `` `⏭️  Skipping ${n} job(s) whose page couldn't be read — paste the description to score them.` ``
- When `newestFirst` is set, reverse the targets before the `--job` filter and `slice(0, limit)`.

- [ ] **Step 6: Run the tests**

Run: `npx vitest run tests/evaluate-run.test.ts tests/evaluate-cli.characterisation.test.ts tests/tracker.test.ts && npm run typecheck`
Expected: PASS, with no snapshots written.

- [ ] **Step 7: Commit**

```bash
git add src/lib/evaluate-run.ts src/cli/evaluate.ts src/types.ts src/lib/tracker.ts tests/evaluate-run.test.ts
git commit -m "refactor(evaluate): move scoring into evaluatePending"
```

---

### Task 4: The `refresh` command and the daily cap

**Files:**
- Modify: `prisma/schema.prisma` (`model User`)
- Create: `prisma/migrations/20261222000004_alerts/migration.sql`
- Modify: `src/lib/pipeline-commands.ts`
- Modify: `web/lib/pipeline.ts`, `web/app/api/pipeline/[command]/route.ts:2,24`
- Create: `src/lib/background-refresh.ts`, `src/cli/refresh.ts`
- Modify: `package.json` (`scripts`, `bin`)
- Test: `tests/pipeline-commands.test.ts`, `tests/background-refresh.test.ts`, `tests/refresh-cli.test.ts` (all new)

**Interfaces:**
- Consumes: `matchNewPostingsForUser` (Task 2), `evaluatePending` (Task 3), `runCli` (Task 1).
- Produces:

```ts
// src/lib/pipeline-commands.ts
export const PIPELINE_COMMANDS = ["scan", "scan:fallback", "evaluate", "evaluate:all", "evaluate:dry", "refresh"] as const;
export const BACKGROUND_COMMANDS = ["refresh"] as const;
export type BackgroundCommand = (typeof BACKGROUND_COMMANDS)[number];
export type UserCommand = Exclude<PipelineCommand, BackgroundCommand>;
export const USER_COMMANDS: readonly UserCommand[];
export function isUserCommand(value: string): value is UserCommand;
export function isBackgroundCommand(value: string): value is BackgroundCommand;
// src/lib/background-refresh.ts
export const BACKGROUND_SCORE_DAILY_CAP = 20;
export const DAY_MS = 86_400_000;
export function backgroundScoreLimit(evaluatedLast24h: number): number;
export function countEvaluatedSince(userId: string, since: Date): Promise<number>;
export interface RefreshResult {
  status: "alerts_off" | "done";
  added: number;
  scoreLimit: number;
  evaluated: number;
}
export function refreshUser(userId: string, now: Date, opts?: { concurrency?: number }): Promise<RefreshResult>;
```

- [ ] **Step 1: Add the columns and the migration**

In `model User`, after `onboardedAt`:

```prisma
  /// In-app alerts. The profile switch "Find and score new matches for me
  /// automatically": background matching and scoring for this user.
  alertsEnabled Boolean   @default(true)
  /// "Mark all as seen". Matches created after this are new.
  alertsSeenAt  DateTime?
  /// Last dashboard load, bumped at most hourly. Background runs stop 14 days after it.
  lastActiveAt  DateTime?
```

`migration.sql`:

```sql
-- In-app alerts: the automatic-matching switch, what the user has already
-- seen, and when they last used the dashboard.
ALTER TABLE "User" ADD COLUMN "alertsEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "User" ADD COLUMN "alertsSeenAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "lastActiveAt" TIMESTAMP(3);

-- Existing users start with nothing "new". Without this, every strong match
-- since they onboarded would fill the strip on their first visit after deploy.
-- lastActiveAt stays null: background runs begin after their next visit.
UPDATE "User" SET "alertsSeenAt" = now() WHERE "onboardedAt" IS NOT NULL;
```

- [ ] **Step 2: Check the migration against the schema without a database**

```bash
git show HEAD:prisma/schema.prisma > "$TMPDIR/schema-before.prisma"
npx prisma migrate diff --from-schema "$TMPDIR/schema-before.prisma" --to-schema prisma/schema.prisma --script
npx prisma generate
```

Expected: the diff prints exactly the three `ALTER TABLE "User" ADD COLUMN …` statements in `migration.sql`. The backfill `UPDATE` is written by hand, so the diff doesn't show it.

- [ ] **Step 3: Write the failing tests**

`tests/pipeline-commands.test.ts` (save `NODE_ENV` in `beforeEach` and restore it in `afterEach`):

```ts
it("lets the worker run refresh but never a user", () => {
  expect(isPipelineCommand("refresh")).toBe(true);
  expect(isUserCommand("refresh")).toBe(false);
  expect(isBackgroundCommand("refresh")).toBe(true);
  expect(USER_COMMANDS).toEqual(["scan", "scan:fallback", "evaluate", "evaluate:all", "evaluate:dry"]);
});
it("runs the compiled refresh CLI in production", () => {
  process.env.NODE_ENV = "production";
  expect(resolveCommandProcess("refresh")).toEqual({
    cmd: "node", args: ["dist/cli/refresh.js", "--concurrency", "12"],
  });
});
it("runs the refresh npm script in dev", () => {
  process.env.NODE_ENV = "development";
  expect(resolveCommandProcess("refresh")).toEqual({ cmd: "npm", args: ["run", "refresh"] });
});
it("points every production command at a CLI that `npm run build` compiles", () => {
  process.env.NODE_ENV = "production";
  for (const c of PIPELINE_COMMANDS) {
    const script = resolveCommandProcess(c).args[0]; // dist/cli/x.js
    expect(existsSync(script.replace(/^dist\//, "src/").replace(/\.js$/, ".ts")), c).toBe(true);
  }
});
it("has an npm script for every dev command", () => {
  process.env.NODE_ENV = "development";
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  for (const c of PIPELINE_COMMANDS) expect(scripts[resolveCommandProcess(c).args[1]], c).toBeDefined();
});
```

`tests/background-refresh.test.ts`:
- Mock `../src/lib/db.js` with `db.user.findUnique` and `db.application.count`.
- Mock `../src/lib/user-match.js`, resolving `{ status: "ok", shortlist: [], added: 3, pruned: 0 }`.
- Mock `../src/lib/evaluate-run.js`, resolving `{ status: "done", evaluated: 4, skipped: 0, unreadable: 0, errors: 0 }`.
- Capture `process.stderr.write`.

```ts
const NOW = new Date("2026-12-22T12:00:00Z");

describe("backgroundScoreLimit", () => {
  it("allows 20 a day, minus what was scored in the last 24 hours", () => {
    expect(BACKGROUND_SCORE_DAILY_CAP).toBe(20);
    expect(backgroundScoreLimit(0)).toBe(20);
    expect(backgroundScoreLimit(7)).toBe(13);
    expect(backgroundScoreLimit(19)).toBe(1);
    expect(backgroundScoreLimit(20)).toBe(0);
    expect(backgroundScoreLimit(35)).toBe(0);
  });
});
it("counts one user's rows scored since a time", async () => {
  await countEvaluatedSince("u1", NOW);
  expect(db.application.count).toHaveBeenCalledWith({ where: { userId: "u1", evaluatedAt: { gte: NOW } } });
});
describe("refreshUser", () => {
  it("matches without low-trust postings, then scores what's left of the day's 20", async () => {
    // findUnique → { alertsEnabled: true }; count → 7
    const result = await refreshUser("u1", NOW, { concurrency: 12 });
    expect(matchNewPostingsForUser).toHaveBeenCalledWith("u1", { skipLowTrust: true });
    expect(db.application.count).toHaveBeenCalledWith({
      where: { userId: "u1", evaluatedAt: { gte: new Date("2026-12-21T12:00:00Z") } },
    });
    expect(evaluatePending).toHaveBeenCalledWith("u1", {
      limit: 13, newestFirst: true, skipUnreadable: true, concurrency: 12,
    });
    expect(result).toEqual({ status: "done", added: 3, scoreLimit: 13, evaluated: 4 });
  });
  it("scores nothing once 20 were scored in the last 24 hours", async () => {
    // count → 20
    const result = await refreshUser("u1", NOW);
    expect(evaluatePending).not.toHaveBeenCalled();
    expect(result.scoreLimit).toBe(0);
    expect(output()).toContain("Daily scoring limit reached");
  });
  it("does nothing when automatic matching was switched off after the job was queued", async () => {
    // findUnique → { alertsEnabled: false }
    expect((await refreshUser("u1", NOW)).status).toBe("alerts_off");
    expect(matchNewPostingsForUser).not.toHaveBeenCalled();
    expect(evaluatePending).not.toHaveBeenCalled();
  });
  it("still scores when matching preferences are missing", async () => {
    // matchNewPostingsForUser → { status: "not_ready", missing: ["…"] }
    await refreshUser("u1", NOW);
    expect(evaluatePending).toHaveBeenCalled();
  });
});
```

`tests/refresh-cli.test.ts`. It uses `runCli` and mocks `dotenv/config`, `../src/lib/env.js`, `../src/lib/owner.js` (→ `"u1"`), `../src/lib/background-refresh.js` and `../src/lib/db.js` (`closeDb`).

```ts
it("refreshes the job's owner with --concurrency", async () => {
  const run = await runCli(() => import("../src/cli/refresh.ts"), ["--concurrency", "12"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(m.refreshUser).toHaveBeenCalledWith("u1", expect.any(Date), { concurrency: 12 });
});
```

- [ ] **Step 4: Run them to make sure they fail**

Run: `npx vitest run tests/pipeline-commands.test.ts tests/background-refresh.test.ts tests/refresh-cli.test.ts`
Expected: FAIL. `refresh`, `isUserCommand` and `src/lib/background-refresh.ts` don't exist yet.

- [ ] **Step 5: Add the command**

In `src/lib/pipeline-commands.ts`:
- Add `refresh` to `PIPELINE_COMMANDS`.
- Add the `refresh` entry to the `resolveCommandProcess` map: prod `node dist/cli/refresh.js --concurrency 12`; dev `npm run refresh`.
- Add `BACKGROUND_COMMANDS`, `USER_COMMANDS`, `isUserCommand` and `isBackgroundCommand`. `USER_COMMANDS` is derived by filtering `PIPELINE_COMMANDS`: here it filters out `BACKGROUND_COMMANDS`, and once Feature 5's per-job commands exist it filters out those too (Feature 5 widens the filter; see "Coordination with Feature 5").

`web/lib/pipeline.ts` re-exports `USER_COMMANDS as PIPELINE_COMMANDS`, `isUserCommand as isPipelineCommand` and `type UserCommand as PipelineCommand`. Every web import keeps compiling, and browser code can't name `refresh`.

The route imports `isUserCommand` instead of `isPipelineCommand`. `POST /api/pipeline/refresh` then returns 400 `Invalid pipeline command: refresh`.

- [ ] **Step 6: Implement `src/lib/background-refresh.ts` and `src/cli/refresh.ts`**

`backgroundScoreLimit(n)` returns `Math.max(0, BACKGROUND_SCORE_DAILY_CAP - n)`.

`refreshUser(userId, now, opts)`:
1. Log `🔔 Background refresh for new matches`.
2. Read `user.alertsEnabled`. If it's false, or the user is missing, log `🔕 Automatic matching is off for this account — nothing to do.` and return `{ status: "alerts_off", added: 0, scoreLimit: 0, evaluated: 0 }`.
3. Call `matchNewPostingsForUser(userId, { skipLowTrust: true })`. `added` comes from an `ok` result, else 0.
4. Set `used = countEvaluatedSince(userId, new Date(now.getTime() - DAY_MS))` and `scoreLimit = backgroundScoreLimit(used)`. If `scoreLimit` is 0, log `` `⏸️  Daily scoring limit reached (${used} scored in the last 24 hours) — the rest wait for a later run.` `` and return.
5. Otherwise log `` `🎯 Scoring up to ${scoreLimit} new job(s) (daily limit ${BACKGROUND_SCORE_DAILY_CAP}).` `` and call `evaluatePending(userId, { limit: scoreLimit, newestFirst: true, skipUnreadable: true, concurrency: opts.concurrency })`. `evaluated` comes from a `done` result, else 0.

`src/cli/refresh.ts` has the same shape as the other CLIs:
- a `#!/usr/bin/env node` line, then `import "dotenv/config"`;
- a header comment with `Usage: career-ops-refresh [--concurrency N]`;
- `main()` does `loadEnv()`, then `resolveOwnerUserId()`, then `refreshUser(userId, new Date(), { concurrency: args.number("--concurrency", 8) })`;
- it ends with the usual `.then(closeDb).catch(...)`.

- [ ] **Step 7: Add the script and the bin entry**

In `package.json`:
- after `"evaluate:dry"`, add `"refresh": "tsx src/cli/refresh.ts --concurrency 8"`;
- in `bin`, add `"career-ops-refresh": "dist/cli/refresh.js"`.

The `Dockerfile` needs no change. Its build stage runs `npm run build`, which runs `tsc` over `src/**/*.ts`, and the runtime stage copies all of `dist`.

- [ ] **Step 8: Run the tests, the typecheck and the build**

Run: `npx vitest run tests/pipeline-commands.test.ts tests/background-refresh.test.ts tests/refresh-cli.test.ts && npm run typecheck && npm run build && test -f dist/cli/refresh.js && echo built && (cd web && npx tsc --noEmit)`
Expected: PASS, then `built`, with no type errors.

- [ ] **Step 9: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/20261222000004_alerts src/lib/pipeline-commands.ts web/lib/pipeline.ts "web/app/api/pipeline/[command]/route.ts" src/lib/background-refresh.ts src/cli/refresh.ts package.json tests/pipeline-commands.test.ts tests/background-refresh.test.ts tests/refresh-cli.test.ts
git commit -m "feat(alerts): add the refresh command with a 20-a-day scoring cap"
```

---

### Task 5: Background runs give way to the user's own runs

**Files:**
- Modify: `src/lib/jobs.ts` (`claimNextJob`, `latestActiveJobForUser`; add `cancelBackgroundJobs` and `startUserJob`)
- Modify: `web/app/api/pipeline/[command]/route.ts:46-57`
- Modify: `src/lib/background-refresh.ts` (`refreshUser` steps aside)
- Test: `tests/jobs.test.ts` (new), `tests/background-refresh.test.ts`

**Interfaces:**
- Consumes: `BACKGROUND_COMMANDS` and `UserCommand` (Task 4).
- Produces:

```ts
export function latestActiveJobForUser(userId: string): Promise<Job | null>; // now ignores background commands
export function cancelBackgroundJobs(userId: string): Promise<number>;
export function startUserJob(userId: string, command: UserCommand): Promise<{ job: Job; reused: boolean }>;
// RefreshResult.status gains "stepped_aside"
```

See "Background runs and the user's own runs" at the top of this plan for the reasoning.

- [ ] **Step 1: Write the failing tests**

`tests/jobs.test.ts`. Mock `../src/lib/db.js` with `db.job.{findFirst, updateMany, create}` and `db.$queryRaw`; mock `../src/lib/job-signal.js` and `../src/lib/worker-scaling.js`.

```ts
it("ignores background refreshes when looking for the user's run", async () => {
  await latestActiveJobForUser("u1");
  expect(db.job.findFirst).toHaveBeenCalledWith({
    where: { userId: "u1", status: { in: ["Queued", "Running"] }, command: { notIn: ["refresh"] } },
    orderBy: { createdAt: "desc" },
  });
});
it("reattaches the user to their own run", async () => {
  // findFirst → { id: "j1", command: "scan", status: "Running" }
  expect(await startUserJob("u1", "scan")).toMatchObject({ job: { id: "j1" }, reused: true });
  expect(db.job.updateMany).not.toHaveBeenCalled();
  expect(db.job.create).not.toHaveBeenCalled();
});
it("cancels the user's background refresh before queuing their run", async () => {
  // findFirst → null
  await startUserJob("u1", "evaluate:all");
  expect(db.job.updateMany).toHaveBeenNthCalledWith(1, {
    where: { userId: "u1", command: { in: ["refresh"] }, status: "Queued" },
    data: { status: "Canceled", finishedAt: expect.any(Date) },
  });
  expect(db.job.updateMany).toHaveBeenNthCalledWith(2, {
    where: { userId: "u1", command: { in: ["refresh"] }, status: "Running" },
    data: { cancelRequested: true },
  });
  expect(db.job.create).toHaveBeenCalledWith({ data: { userId: "u1", command: "evaluate:all" } });
  expect(vi.mocked(db.job.updateMany).mock.invocationCallOrder[1])
    .toBeLessThan(vi.mocked(db.job.create).mock.invocationCallOrder[0]);
});
it("claims user-started jobs before background refreshes", async () => {
  // $queryRaw → []
  await claimNextJob();
  const [strings, ...values] = vi.mocked(db.$queryRaw).mock.calls[0] as [TemplateStringsArray, ...unknown[]];
  expect(strings.join("?")).toMatch(/ORDER BY \(command = ANY\(\?::text\[\]\)\) ASC, "createdAt" ASC/);
  expect(values).toContainEqual(["refresh"]);
});
```

Add to `tests/background-refresh.test.ts`. Mock `../src/lib/jobs.js`, with `latestActiveJobForUser` resolving `null` in `beforeEach` so the Task 4 tests keep passing:

```ts
it("steps aside when the user has their own run going", async () => {
  // alertsEnabled true; latestActiveJobForUser → { id: "j9", command: "scan" }
  expect((await refreshUser("u1", NOW)).status).toBe("stepped_aside");
  expect(matchNewPostingsForUser).not.toHaveBeenCalled();
  expect(evaluatePending).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `npx vitest run tests/jobs.test.ts tests/background-refresh.test.ts`
Expected: FAIL. `startUserJob` is undefined, and neither the `notIn` filter nor the ordering exists yet.

- [ ] **Step 3: Implement**

- `latestActiveJobForUser` adds `command: { notIn: [...BACKGROUND_COMMANDS] }`.
- `cancelBackgroundJobs` makes the two `updateMany` calls above and returns the sum of their counts.
- `startUserJob` reuses the user's active job if there is one. Otherwise it calls `cancelBackgroundJobs`, then `enqueueJob`.
- In `claimNextJob`'s inner select, the order becomes `ORDER BY (command = ANY(${[...BACKGROUND_COMMANDS]}::text[])) ASC, "createdAt" ASC`.
- In `refreshUser`, right after the `alertsEnabled` check: if `latestActiveJobForUser(userId)` returns a job, log `⏭️  A run the user started is in progress — skipping this background refresh.` and return `{ status: "stepped_aside", added: 0, scoreLimit: 0, evaluated: 0 }`.
- The route replaces lines 46–57 with `const { job } = await startUserJob(userId, command);`, followed by the same 202 response. Update the comment above it to say the route reattaches to the user's own run and gives way only over background refreshes.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run tests/jobs.test.ts tests/background-refresh.test.ts tests/worker-scaling.test.ts && npm run typecheck && (cd web && npx tsc --noEmit)`
Expected: PASS, with no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/jobs.ts src/lib/background-refresh.ts "web/app/api/pipeline/[command]/route.ts" tests/jobs.test.ts tests/background-refresh.test.ts
git commit -m "feat(alerts): background refreshes give way to the user's own runs"
```

---

### Task 6: Queue a refresh for active users after the shared scan

**Files:**
- Modify: `src/lib/background-refresh.ts` (add `ACTIVE_WINDOW_DAYS`, `refreshCandidateWhere` and `enqueueBackgroundRefresh`)
- Modify: `src/cli/scan-portals.ts`
- Modify: `deploy/terraform/eventbridge.tf:54`
- Modify: `docker-compose.yml:182-185` (comment only)
- Test: `tests/background-refresh.test.ts`, `tests/scan-portals-cli.test.ts` (new)

**Interfaces:**
- Consumes: `runCli` (Task 1), `refresh` (Task 4).
- Produces:

```ts
export const ACTIVE_WINDOW_DAYS = 14;
export function refreshCandidateWhere(now: Date): Prisma.UserWhereInput;
export function enqueueBackgroundRefresh(now: Date): Promise<{ queued: number }>;
```

- [ ] **Step 1: Write the failing tests**

Add to `tests/background-refresh.test.ts`. Extend the db mock with `db.user.findMany` and `db.job.createMany`; mock `../src/lib/job-signal.js` (`notifyJobQueued`) and `../src/lib/worker-scaling.js` (`ensureWorkerRunning`).

```ts
describe("refreshCandidateWhere: one test per rule", () => {
  const where = refreshCandidateWhere(NOW);
  it("picks only onboarded users", () => expect(where.onboardedAt).toEqual({ not: null }));
  it("picks only users with automatic matching on", () => expect(where.alertsEnabled).toBe(true));
  it("picks only users active in the last 14 days", () =>
    expect(where.lastActiveAt).toEqual({ gte: new Date("2026-12-08T12:00:00Z") }));
  it("skips users with a queued or running job", () =>
    expect(where.jobs).toEqual({ none: { status: { in: ["Queued", "Running"] } } }));
});
describe("enqueueBackgroundRefresh", () => {
  it("queues one refresh per picked user in a single insert, then starts the worker once", async () => {
    // findMany → [{ id: "u1" }, { id: "u2" }]; createMany → { count: 2 }
    expect(await enqueueBackgroundRefresh(NOW)).toEqual({ queued: 2 });
    expect(db.user.findMany).toHaveBeenCalledWith({ where: refreshCandidateWhere(NOW), select: { id: true } });
    expect(db.job.createMany).toHaveBeenCalledWith({
      data: [{ userId: "u1", command: "refresh" }, { userId: "u2", command: "refresh" }],
    });
    expect(notifyJobQueued).toHaveBeenCalledTimes(1);
    expect(ensureWorkerRunning).toHaveBeenCalledTimes(1);
  });
  it("queues nothing and starts no worker when nobody qualifies", async () => {
    // findMany → []
    expect(await enqueueBackgroundRefresh(NOW)).toEqual({ queued: 0 });
    expect(db.job.createMany).not.toHaveBeenCalled();
    expect(ensureWorkerRunning).not.toHaveBeenCalled();
  });
  it("throws without starting a worker when the insert fails", async () => {
    // createMany rejects new Error("db down")
    await expect(enqueueBackgroundRefresh(NOW)).rejects.toThrow("db down");
    expect(ensureWorkerRunning).not.toHaveBeenCalled();
  });
});
```

`tests/scan-portals-cli.test.ts` uses `runCli`. It mocks `../src/lib/global-scan.js` (`runGlobalScan` resolves a `GlobalScanStats` fixture), `../src/lib/background-refresh.js` and `../src/lib/db.js` (`closeDb`).

```ts
it("queues background refreshes after the scan", async () => {
  // enqueueBackgroundRefresh → { queued: 2 }
  const run = await runCli(load, ["--fallback"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(m.enqueueBackgroundRefresh).toHaveBeenCalledWith(expect.any(Date));
  expect(run.lines).toContain("🔔 Queued a background refresh for 2 user(s).");
});
it("still exits cleanly when queuing fails", async () => {
  // enqueueBackgroundRefresh rejects new Error("db down")
  const run = await runCli(load, ["--fallback"], m.closeDb);
  expect(run.exitCode).toBe(0);
  expect(m.closeDb).toHaveBeenCalled();
  expect(run.lines).toContain("⚠️  Couldn't queue background refreshes: db down — the next scan will try again.");
});
it("doesn't queue after a capped test scan", async () => {
  await runCli(load, ["--limit", "5"], m.closeDb);
  expect(m.enqueueBackgroundRefresh).not.toHaveBeenCalled();
});
it("doesn't queue with --no-refresh", async () => {
  await runCli(load, ["--no-refresh"], m.closeDb);
  expect(m.enqueueBackgroundRefresh).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `npx vitest run tests/background-refresh.test.ts tests/scan-portals-cli.test.ts`
Expected: FAIL. `refreshCandidateWhere` and `enqueueBackgroundRefresh` don't exist, and scan-portals queues nothing.

- [ ] **Step 3: Implement**

`refreshCandidateWhere(now)` returns exactly the four clauses the tests name. The cutoff is `new Date(now.getTime() - ACTIVE_WINDOW_DAYS * DAY_MS)`.

`enqueueBackgroundRefresh(now)`:
1. `findMany` the candidates.
2. If there are none, return `{ queued: 0 }`.
3. Run one `createMany`. It is a single INSERT, so it adds every row or none; there is no half-queued state to clean up.
4. `await notifyJobQueued()`, then `await ensureWorkerRunning()`. Neither throws.
5. Return `{ queued: count }`.

In `scan-portals.ts`:
- Feature 2 runs the trust pass inside `runGlobalScan`, so trust levels are current once it returns. After `runGlobalScan` returns and before the stats line, call `enqueueBackgroundRefresh(new Date())` inside `try`/`catch`, unless `args.has("--limit")` or `args.has("--no-refresh")`.
- On success, log `🔔 Queued a background refresh for ${queued} user(s).`. On failure, log `⚠️  Couldn't queue background refreshes: ${message} — the next scan will try again.` and carry on, so the scan exits 0.
- Add `[--no-refresh]` to the usage comment.

- [ ] **Step 4: Let the production scanner start the worker**

In `deploy/terraform/eventbridge.tf:54`, change `environment = local.common_env` to `environment = concat(local.common_env, local.worker_scaling_env)`. In `docker-compose.yml`, extend the `scan-scheduler` comment with: "then queues a background `refresh` for each active user; the `worker` service runs them". Compose needs no env changes:
- the worker already has DynamoDB, MinIO, the mounted `.env` with the AI keys, and `CAREER_OPS_USER_ID` per job;
- without ECS variables, `ensureWorkerRunning()` does nothing, and the always-on worker picks the jobs up by polling.

If Terraform is installed: `terraform -chdir=deploy/terraform fmt -check`. Expected: no output.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run tests/background-refresh.test.ts tests/scan-portals-cli.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/background-refresh.ts src/cli/scan-portals.ts deploy/terraform/eventbridge.tf docker-compose.yml tests/background-refresh.test.ts tests/scan-portals-cli.test.ts
git commit -m "feat(alerts): queue a refresh for active users after the shared scan"
```

---

### Task 7: The alert query, its API, and `lastActiveAt`

**Files:**
- Create: `src/lib/alerts.ts`
- Create: `web/app/api/alerts/route.ts`, `web/app/api/alerts/seen/route.ts`
- Modify: `web/app/api/applications/route.ts:38-56` (`GET`)
- Test: `tests/alerts.test.ts` (new)

**Interfaces:**
- Produces:

```ts
export const ALERT_STRIP_LIMIT = 10;
export const LAST_ACTIVE_BUMP_MS = 3_600_000;
export interface AlertItem {
  id: string; company: string; role: string; url: string;
  score: number | null; recommendation: "APPLY_NOW" | "APPLY_WITH_TWEAKS"; foundAt: Date;
}
export interface NewMatches { count: number; items: AlertItem[] }
export function newMatchesForUser(userId: string, limit: number): Promise<NewMatches>;
export function markAlertsSeen(userId: string, now: Date): Promise<void>;
export function touchLastActive(userId: string, now: Date): Promise<boolean>;
```

- [ ] **Step 1: Write the failing tests in `tests/alerts.test.ts`**

Mock `../src/lib/db.js` with `$queryRaw` and `user.updateMany`.

```ts
const NOW = new Date("2026-12-22T12:00:00Z");
const sql = () => (vi.mocked(db.$queryRaw).mock.calls[0][0] as TemplateStringsArray).join("?");

it("returns the newest items and the full count", async () => {
  // $queryRaw → [{ id: "a1", company: "Acme", role: "SWE", url: "u", score: 4.4,
  //   recommendation: "APPLY_NOW", foundAt: NOW, total: 14n }]
  expect(await newMatchesForUser("u1", 10)).toEqual({
    count: 14,
    items: [{ id: "a1", company: "Acme", role: "SWE", url: "u", score: 4.4, recommendation: "APPLY_NOW", foundAt: NOW }],
  });
});
it("returns zero when nothing is new", async () => {
  expect(await newMatchesForUser("u1", 10)).toEqual({ count: 0, items: [] });
});
it("checks every rule of 'new', counting unrated postings and rows as not low and not blocked", async () => {
  await newMatchesForUser("u1", 10);
  for (const part of [
    'JOIN "Posting" p ON p.url = a.url',
    'a."evaluatedAt" > COALESCE(u."alertsSeenAt", u."onboardedAt")',
    "a.recommendation IN ('APPLY_NOW', 'APPLY_WITH_TWEAKS')",
    "a.status = 'Evaluated'",
    'a."eligibilityStatus" IS DISTINCT FROM \'blocked\'',
    "NOT a.manual",
    "p.active",
    'p."trustLevel" IS DISTINCT FROM \'low\'',
  ]) expect(sql()).toContain(part);
});
it("keeps the page between 1 and 50", async () => {
  await newMatchesForUser("u1", 500);
  expect(vi.mocked(db.$queryRaw).mock.calls[0]).toContain(50);
});
it("bumps lastActiveAt only when it is unset or over an hour old", async () => {
  // updateMany → { count: 1 }
  expect(await touchLastActive("u1", NOW)).toBe(true);
  expect(db.user.updateMany).toHaveBeenCalledWith({
    where: { id: "u1", OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: new Date("2026-12-22T11:00:00Z") } }] },
    data: { lastActiveAt: NOW },
  });
});
it("marks everything seen as of now", async () => {
  await markAlertsSeen("u1", NOW);
  expect(db.user.updateMany).toHaveBeenCalledWith({ where: { id: "u1" }, data: { alertsSeenAt: NOW } });
});
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `npx vitest run tests/alerts.test.ts`
Expected: FAIL, because `src/lib/alerts.ts` doesn't exist.

- [ ] **Step 3: Implement `src/lib/alerts.ts`**

`newMatchesForUser` clamps `take = Math.min(50, Math.max(1, Math.floor(limit)))` and runs this query. It maps `total` (a bigint) with `Number`, and maps `score` and `foundAt` as returned.

```ts
db.$queryRaw<Row[]>`
  SELECT a.id, a.company, a.role, a.url,
         a."scoreNumeric" AS score, a.recommendation, a."createdAt" AS "foundAt",
         count(*) OVER () AS total
  FROM "Application" a
  JOIN "User" u ON u.id = a."userId"
  JOIN "Posting" p ON p.url = a.url
  WHERE a."userId" = ${userId}
    AND a."evaluatedAt" > COALESCE(u."alertsSeenAt", u."onboardedAt")
    AND a.recommendation IN ('APPLY_NOW', 'APPLY_WITH_TWEAKS')
    AND a.status = 'Evaluated'::"AppStatus"
    AND a."eligibilityStatus" IS DISTINCT FROM 'blocked'
    AND NOT a.manual
    AND p.active
    AND p."trustLevel" IS DISTINCT FROM 'low'
  ORDER BY a."createdAt" DESC, a.id DESC
  LIMIT ${take}`
```

Notes on the query:
- "New" is decided by `evaluatedAt` (when the job became a good match); the age shown and the sort order use `createdAt` (when it was found). See "Decisions this plan makes".
- `COALESCE` is NULL for a user who never onboarded, so they get no rows. A row with a NULL `evaluatedAt` is never new.
- The window count is taken before `LIMIT`, so `count` is the full total.
- `markAlertsSeen` and `touchLastActive` use `updateMany`, so a missing user never throws. `touchLastActive` returns `count > 0`.

- [ ] **Step 4: Add the routes and the activity bump**

Both new routes copy `web/app/api/applications/route.ts`:
- `export const runtime = "nodejs"` and `export const dynamic = "force-dynamic"`;
- `requireUserId()`, returning 401 `{ error: "Unauthorized" }` without a session;
- `try`/`catch`, returning 500 `{ error }` on failure.

`GET /api/alerts` returns `NextResponse.json({ count, items })` from `newMatchesForUser(userId, ALERT_STRIP_LIMIT)`. It imports from `../../../../src/lib/alerts`.

`POST /api/alerts/seen` calls `markAlertsSeen(userId, new Date())` and returns `{ ok: true }`. It imports from `../../../../../src/lib/alerts`.

In `GET /api/applications`, replace the single await with `const [{ applications, nextCursor }] = await Promise.all([readApplications(...), touchLastActive(userId, new Date()).catch(() => false)])`. The bump adds no latency and can never fail the read.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run tests/alerts.test.ts && npm run typecheck && (cd web && npm run lint && npx tsc --noEmit)`
Expected: PASS, with no lint or type errors.

- [ ] **Step 6: Commit**

```bash
git add src/lib/alerts.ts web/app/api/alerts web/app/api/applications/route.ts tests/alerts.test.ts
git commit -m "feat(alerts): new-match query, alerts API, and lastActiveAt"
```

---

### Task 8: The profile switch

**Files:**
- Modify: `src/lib/alerts.ts` (add `setAlertsEnabled`)
- Modify: `web/app/api/profile/route.ts` (both `user` selects; `PATCH` body)
- Create: `web/components/alerts-switch.tsx`
- Modify: `web/components/profile-view.tsx` (`UserData`, `SectionKey`, `SECTION_LABEL`, and the "Preferences" tab at line 1029)
- Test: `tests/alerts.test.ts`

**Interfaces:**
- Produces: `setAlertsEnabled(userId: string, enabled: boolean): Promise<void>`, and `AlertsSwitch({ enabled, saving, onChange }: { enabled: boolean; saving: boolean; onChange: (next: boolean) => void })`.

- [ ] **Step 1: Write the failing test**

```ts
it("switches automatic matching for one user", async () => {
  await setAlertsEnabled("u1", false);
  expect(db.user.updateMany).toHaveBeenCalledWith({ where: { id: "u1" }, data: { alertsEnabled: false } });
});
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npx vitest run tests/alerts.test.ts -t "switches automatic matching"`
Expected: FAIL, because `setAlertsEnabled` is not exported.

- [ ] **Step 3: Implement**

- `setAlertsEnabled` is an `updateMany`.
- `/api/profile`:
  - pull the two identical `select` objects into one `USER_SELECT` and add `alertsEnabled: true`;
  - the `PATCH` body type gains `alertsEnabled?: unknown`, and `if (typeof body.alertsEnabled === "boolean") await setAlertsEnabled(userId, body.alertsEnabled)`;
  - other types are ignored, as the route already ignores bad `name` and `profile` shapes.
- `profile-view.tsx`:
  - `UserData` gains `alertsEnabled: boolean`;
  - `SectionKey` gains `"alerts"`, with the `SECTION_LABEL` "Automatic matching";
  - at the top of the `section-work` tab, render `<AlertsSwitch enabled={user?.alertsEnabled ?? true} saving={isSaving("alerts")} onChange={(next) => save("alerts", { alertsEnabled: next })} />`.
  - The existing `save` helper refreshes `user` from the response and shows "Saved".
- `AlertsSwitch` is a bordered card holding a `<button role="switch" aria-checked={enabled}>` that is at least 44 px tall and disabled while saving.
  - Title: "Find and score new matches for me automatically".
  - Help text: "When new jobs are posted, CareerOps adds the ones that fit you and scores up to 20 a day. It pauses if you haven't opened CareerOps for 14 days."

- [ ] **Step 4: Run the tests and checks**

Run: `npx vitest run tests/alerts.test.ts && (cd web && npm run lint && npx tsc --noEmit)`
Expected: PASS, with no errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/alerts.ts web/app/api/profile/route.ts web/components/alerts-switch.tsx web/components/profile-view.tsx tests/alerts.test.ts
git commit -m "feat(alerts): profile switch for automatic matching"
```

---

### Task 9: The "New for you" strip and the header badge

**Files:**
- Create: `web/lib/alerts-view.ts`, `web/components/alerts-provider.tsx`, `web/components/new-for-you.tsx`
- Modify: `web/lib/types.ts`, `web/app/(app)/layout.tsx`, `web/components/site-header.tsx`, `web/components/dashboard.tsx`
- Test: `tests/alerts-view.test.ts` (new)

**Interfaces:**
- Consumes: `GET /api/alerts` and `POST /api/alerts/seen` (Task 7).
- Produces:

```ts
// web/lib/types.ts
export interface AlertItemView {
  id: string; company: string; role: string; url: string;
  score: number | null; recommendation: string; foundAt: string; // ISO
}
export interface AlertsResponse { count: number; items: AlertItemView[] }
// web/lib/alerts-view.ts
export const ALERTS_POLL_MS = 300_000;
export const ALERTS_TICK_MS = 30_000;
export function foundAgo(foundAt: Date, now: Date): string;
export function badgeText(count: number): string | null;
export function nextPollAction(visibility: DocumentVisibilityState, lastFetchedAt: number | null, now: number): "fetch" | "wait";
export function stripSummary(count: number, shown: number): string;
// web/components/alerts-provider.tsx
export function AlertsProvider({ children }: { children: React.ReactNode }): React.JSX.Element;
export function useAlerts(): { count: number; items: AlertItemView[]; marking: boolean; refresh: () => Promise<void>; markAllSeen: () => Promise<void> };
```

- [ ] **Step 1: Write the failing tests in `tests/alerts-view.test.ts`**

```ts
const NOW = new Date("2026-12-22T12:00:00Z");
const ago = (ms: number) => foundAgo(new Date(NOW.getTime() - ms), NOW);

it("says how long ago a match was found, in plain words", () => {
  expect(ago(30_000)).toBe("found just now");
  expect(ago(-60_000)).toBe("found just now"); // clock skew
  expect(ago(60_000)).toBe("found 1 minute ago");
  expect(ago(59 * 60_000 + 59_000)).toBe("found 59 minutes ago");
  expect(ago(3_600_000)).toBe("found 1 hour ago");
  expect(ago(5 * 3_600_000 + 59 * 60_000)).toBe("found 5 hours ago");
  expect(ago(86_400_000)).toBe("found 1 day ago");
  expect(ago(3 * 86_400_000)).toBe("found 3 days ago");
});
it("hides the badge at zero and caps it at 99+", () => {
  expect(badgeText(0)).toBeNull();
  expect(badgeText(1)).toBe("1");
  expect(badgeText(99)).toBe("99");
  expect(badgeText(100)).toBe("99+");
});
it("polls every 5 minutes, only while the tab is visible", () => {
  const t = NOW.getTime();
  expect(ALERTS_POLL_MS).toBe(300_000);
  expect(nextPollAction("hidden", null, t)).toBe("wait");
  expect(nextPollAction("visible", null, t)).toBe("fetch");
  expect(nextPollAction("visible", t - 299_999, t)).toBe("wait");
  expect(nextPollAction("visible", t - 300_000, t)).toBe("fetch");
  expect(nextPollAction("hidden", t - 900_000, t)).toBe("wait");
});
it("sums up the strip", () => {
  expect(stripSummary(1, 1)).toBe("1 new match since your last visit");
  expect(stripSummary(3, 3)).toBe("3 new matches since your last visit");
  expect(stripSummary(14, 10)).toBe("14 new matches since your last visit · showing the newest 10");
});
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `npx vitest run tests/alerts-view.test.ts`
Expected: FAIL, because `web/lib/alerts-view.ts` doesn't exist.

- [ ] **Step 3: Implement `web/lib/alerts-view.ts`**

`foundAgo` uses floor division. Its thresholds are under 1 minute, under 1 hour and under 24 hours, with a singular for 1 and "just now" for negative gaps.

- [ ] **Step 4: Build `AlertsProvider`**

- Mount it in `web/app/(app)/layout.tsx`, around `<SiteHeader />` and `<main>`, so the login page never polls.
- Keep `lastFetchedRef` (a number or null).
- On mount, on an `ALERTS_TICK_MS` interval, and on `visibilitychange`, call `refresh()` when `nextPollAction(document.visibilityState, lastFetchedRef.current, Date.now())` returns `"fetch"`.
- `refresh()` stamps `lastFetchedRef` before it fetches, so a failing server isn't hammered. It then `GET`s `/api/alerts` with `cache: "no-store"`:
  - 200: store `count` and `items`;
  - 401: count 0 and no items;
  - anything else: keep what's shown.
- `markAllSeen()` `POST`s `/api/alerts/seen`. If that succeeds, set count 0 and items to `[]`. If not, call `toast.error("Couldn't clear the list", "Please try again.")`.

- [ ] **Step 5: Add the badge**

In `site-header.tsx`, before `<ThemeToggle />`, render the badge when `!onboarding && badgeText(count)`. It is a `Link` to `/#new-for-you` with:
- `aria-label={`${count} new ${count === 1 ? "match" : "matches"}`}`;
- a lucide `Bell` icon and a small pill showing `badgeText(count)`;
- a size of `h-9 w-9`, matching `ThemeToggle`.

- [ ] **Step 6: Add the strip**

`NewForYou` returns `null` when there are no items. Otherwise it renders a `Card` with `id="new-for-you"` containing:
- the heading "New for you";
- `stripSummary(count, items.length)`;
- an outline "Mark all as seen" button, showing a `Spinner` while `marking`;
- a list with one row per item, holding:
  - the grade, as `RecommendationBadge` with `ScoreBadge` beside it;
  - the company (medium weight) and the role (truncated);
  - `foundAgo(new Date(item.foundAt), new Date())` in muted small text;
  - an `ExternalLink` icon link to `item.url` with `target="_blank"`, `rel="noopener noreferrer"` and `aria-label={`Open the ${item.role} posting at ${item.company}`}`.

In `dashboard.tsx`:
- Render `<NewForYou />` straight after the page-heading block.
- Get `const { count: alertCount, refresh: refreshAlerts } = useAlerts()`.
- `launchRun`'s `onDone` becomes `() => { void load(); void refreshAlerts(); }`.
- Add an effect that keeps the previous `alertCount` in a ref. When the count goes up and `!running`, it calls `void load({ background: true })`, so jobs that background runs scored appear in the table.

- [ ] **Step 7: Run the tests and checks**

Run: `npx vitest run tests/alerts-view.test.ts && (cd web && npm run lint && npx tsc --noEmit)`
Expected: PASS, with no errors.

- [ ] **Step 8: Commit**

```bash
git add web/lib/alerts-view.ts web/lib/types.ts web/components/alerts-provider.tsx web/components/new-for-you.tsx "web/app/(app)/layout.tsx" web/components/site-header.tsx web/components/dashboard.tsx tests/alerts-view.test.ts
git commit -m "feat(alerts): New for you strip and header badge"
```

---

### Task 10: Check the SQL against a live, isolated database, then run the full gate

**Files:**
- Create: `tests/e2e/alerts.e2e.ts`

**Interfaces:**
- Consumes: `enqueueBackgroundRefresh` (Task 6); `newMatchesForUser`, `markAlertsSeen` and `touchLastActive` (Task 7); `claimNextJob` (Task 5).

The unit tests check the shape of the queries. This task runs them against real rows.

**Never point it at the `careerops` database, and never run a worker against the test database.** A worker there would spend real AI calls on every queued user.

- [ ] **Step 1: Write `tests/e2e/alerts.e2e.ts`**

Follow `tests/e2e/postgres-tracker.e2e.ts`:
- create users with `e2e-alerts-<uuid>@test.local` emails and postings with `https://e2e-alerts.test/<uuid>` URLs;
- in `afterAll`, delete the test users (rows cascade), the test postings, and every `Job` belonging to a test user.

Fix `NOW = new Date("2026-12-22T12:00:00Z")` and set every `createdAt`, `evaluatedAt`, `onboardedAt` and `lastActiveAt` explicitly.

```ts
it("queues a refresh only for the user who meets every rule", async () => {
  // ok:           onboarded, alerts on, lastActiveAt = NOW − 14 days exactly
  // notOnboarded: onboardedAt null
  // alertsOff:    alertsEnabled false
  // idle:         lastActiveAt = NOW − 14 days − 1 ms
  // neverActive:  lastActiveAt null
  // queued:       has a Queued "scan" job;  running: has a Running "evaluate" job
  // Every user except `ok` breaks exactly one rule and meets the other three.
  await enqueueBackgroundRefresh(NOW);
  const refreshed = await db.job.findMany({ where: { userId: { in: testUserIds }, command: "refresh" } });
  expect(refreshed.map((j) => j.userId)).toEqual([ok.id]);
});
it("finds new strong matches by every rule, newest first", async () => {
  // user U: onboardedAt = NOW − 10 days, alertsSeenAt null. Each row has its own posting.
  // Unless stated, every row has createdAt = evaluatedAt.
  // counts:  A1 APPLY_NOW, trust "high", eligibility "ok", createdAt and evaluatedAt NOW − 1 h
  //          A2 APPLY_WITH_TWEAKS, trust NULL, eligibility NULL, createdAt and evaluatedAt NOW − 2 h
  // ignored: A3 trust "low" · A4 posting inactive · A5 MONITOR · A6 eligibility "blocked"
  //          A7 status Applied · A8 evaluatedAt before onboardedAt · A9 manual · A10 no posting in corpus
  expect(await newMatchesForUser(U.id, 10)).toMatchObject({ count: 2, items: [{ id: A1.id }, { id: A2.id }] });
});
it("limits items, not the count", async () => {
  const r = await newMatchesForUser(U.id, 1);
  expect(r.count).toBe(2);
  expect(r.items.map((i) => i.id)).toEqual([A1.id]);
});
it("clears everything once marked seen", async () => {
  await markAlertsSeen(U.id, NOW);
  expect(await newMatchesForUser(U.id, 10)).toEqual({ count: 0, items: [] });
});
it("a job matched before Mark all as seen but scored after it still alerts", async () => {
  // U's alertsSeenAt is NOW (previous test). Create A11 inside this test with db.posting.create
  // and db.application.create, not in beforeAll, or it would join the counts above.
  // A11: APPLY_NOW, Evaluated, not manual, its own active posting with trust "high";
  //      createdAt NOW − 3 h (before alertsSeenAt), evaluatedAt NOW + 1 min (after it).
  expect(await newMatchesForUser(U.id, 10)).toMatchObject({ count: 1, items: [{ id: A11.id }] });
});
it("gives a user who never onboarded no alerts", async () => {
  expect((await newMatchesForUser(notOnboarded.id, 10)).count).toBe(0);
});
it("bumps lastActiveAt at most once an hour", async () => {
  expect(await touchLastActive(U.id, NOW)).toBe(true);
  expect(await touchLastActive(U.id, new Date(NOW.getTime() + 59 * 60_000))).toBe(false);
  expect(await touchLastActive(U.id, new Date(NOW.getTime() + 61 * 60_000))).toBe(true);
});
it("claims a user's run before an older background refresh", async () => {
  await db.job.deleteMany({ where: { userId: { in: testUserIds } } }); // drop earlier tests' jobs
  expect(await db.job.count({ where: { status: "Queued" } })).toBe(0); // isolated DB only
  // refresh for U created NOW − 1 min; scan for ok created NOW
  expect(await claimNextJob()).toMatchObject({ userId: ok.id, command: "scan" });
});
```

- [ ] **Step 2: Prepare the isolated database**

```bash
set -a; source .env; set +a
export DATABASE_URL="${DATABASE_URL/\/careerops?/\/careerops_jobseeker_test?}"
echo "$DATABASE_URL" | grep -q careerops_jobseeker_test || { echo "NOT the test DB — stop"; exit 1; }
docker exec postgres psql -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE careerops_jobseeker_test" || true
npx prisma migrate deploy
```

Expected: the migrations apply, including `20261222000004_alerts`. If the database already exists, the `CREATE DATABASE` error is fine. The e2e setup also needs `docker compose up -d` (MinIO and DynamoDB).

- [ ] **Step 3: Run the live tests**

Run, in the same shell: `npm run test:e2e -- tests/e2e/alerts.e2e.ts`
Expected: PASS.

- [ ] **Step 4: Run the full gate**

Run: `npm run format:check && npm run lint && npm run typecheck && npm run test && npm run build && test -f dist/cli/refresh.js && (cd web && npm run lint && npx tsc --noEmit)`
Expected: every command passes. `npm run test` writes no snapshots.

- [ ] **Step 5: Commit**

```bash
git add tests/e2e/alerts.e2e.ts
git commit -m "test(alerts): check the alert and refresh queries against a live database"
```

- [ ] **Step 6: Hand over the Terraform change (for a person, not the implementer)**

CI deploys images but doesn't run Terraform. Report that someone must run `terraform -chdir=deploy/terraform plan`; the plan should show only the scanner task definition gaining `ECS_CLUSTER_NAME` and `WORKER_SERVICE_NAME`. They then run `apply`. Until that happens, production queues refreshes, but they wait until the worker next starts for some other reason.

---

## Self-review

- **Spec coverage:**

  | Spec item | Task |
  |---|---|
  | Trigger after `runGlobalScan` | 6 |
  | The four selection rules | 6 (unit) and 10 (live) |
  | `ensureWorkerRunning()` | 6 (+ Terraform, Deviation 1) |
  | `refresh` runs both steps per user | 4 |
  | `matchNewPostingsForUser(…, { skipLowTrust: true })` | 2 and 4 |
  | `evaluatePending(…, { limit })` with the cap formula | 3 and 4 |
  | `BACKGROUND_SCORE_DAILY_CAP = 20` | 4 |
  | The "new" rules, keyed on `evaluatedAt` | 7 (shape) and 10 (live, including "a job matched before Mark all as seen but scored after it still alerts") |
  | `newMatchesForUser` in `src/lib/alerts.ts` | 7 |
  | `lastActiveAt` at most hourly on `GET /api/applications` | 7 and 10 |
  | `GET /api/alerts` `{ count, items }`, `POST /api/alerts/seen` | 7 |
  | Badge polls every 5 minutes while visible | 9 |
  | Strip: up to 10 items, grade, company, role, age, "Mark all as seen" | 9 |
  | Profile switch, on by default | 4 (default `true`) and 8 |
  | "Done when": active users' matches appear | 6, 9 and 10 |
  | "Done when": inactive and opted-out users get no runs | 6 and 10, plus the Task 4 run-time check |
  | "Done when": the cap holds | 4 |
  | "Done when": "Mark all as seen" clears the strip | 7, 9 and 10 |

- **Names:**
  - `MatchOptions`/`MatchResult`, `EvaluateOptions`/`EvaluateResult`, `RefreshResult` (`"stepped_aside"` added in Task 5), `UserCommand`, `BACKGROUND_COMMANDS`, `AlertItem` (server) and `AlertItemView` (client) are used the same way in every task.
  - The web's `PipelineCommand` is `UserCommand` under its old name (Task 4).
- **Review Focus:** every line has its test in the owning task: 1 → Tasks 2, 7 and 10; 2 → Task 5; 3 → Tasks 4 and 10; 4 → Tasks 4 and 5; 5 → Tasks 3 and 4.
- **Resolved: "new" is keyed on `evaluatedAt`.** A job counts as new when it became a good match after the user last looked, so a job matched before "Mark all as seen" but graded afterwards (for example, held back by the daily cap) still appears. The trade-off is accepted: an operator's `--recheck` run sets a fresh `evaluatedAt`, so it can re-announce an old job that is still open, eligible and graded A or B. That is rare, only an operator can trigger it, and the alert is still true.
