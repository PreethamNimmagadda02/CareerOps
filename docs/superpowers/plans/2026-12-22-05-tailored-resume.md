# Truthful Tailored Résumé Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One click on a scored job drafts a résumé tailored to that job. Every line traces back to a line of the user's CV. The user reviews it line by line, approves it, and downloads a PDF from the job's row.

**Architecture:**
- `POST /api/applications/[id]/tailored-resume` creates or restarts a `TailoredResume` row (`drafting`) and queues a `tailor` job whose `Job.target` is the application id. The worker hands the target to the CLI as `CAREER_OPS_TARGET`.
- `tailor` asks the LLM for a JSON `TailoredCv`. `parseTailoredJson` → `coerceTailoredCv` → `verifyTailoredCv` turn the reply into a draft in which every line is either verified against the CV or put back to its CV line.
- The review modal shows each tailored line beside its CV line. Reverts and edits save through `PUT` (`approve: false`). "Approve and make PDF" sends `approve: true`, which queues `render-cv`.
- `render-cv` re-verifies the draft, fills `templates/cv-template.html` with `renderCvHtml`, prints it with `generatePdf({ html })`, stores it at `cv/<userId>/<applicationId>.pdf` and sets `Application.pdf = "✅"`. `GET …/pdf` streams it back after an ownership check.
- `tailor` and `render-cv` are "per-job commands". The single-flight check (`latestActiveJobForUser`) ignores them, so they never block, and are never blocked by, scan or score runs. The `TailoredResume.status` gate allows one tailor or render job per application at a time.
- The pipeline route never accepts per-job commands. Feature 4's `isUserCommand` guard stays as it is: `USER_COMMANDS` leaves out `TARGETED_COMMANDS` as it already leaves out `BACKGROUND_COMMANDS`. Per-job commands are queued only by the tailored-resume routes, with a target the user owns.

**Depends on:** Feature 4, `2026-12-22-04-in-app-alerts.md`, which lands first (see its "Coordination with Feature 5"). This plan uses Feature 4's:
- `BACKGROUND_COMMANDS`, `UserCommand`, `USER_COMMANDS`, `isUserCommand`, `startUserJob` and `refreshCandidateWhere`
- `matchNewPostingsForUser` in `src/lib/user-match.ts`, where the per-user prune now lives
- test files `tests/pipeline-commands.test.ts`, `tests/jobs.test.ts`, `tests/background-refresh.test.ts` and `tests/user-match.test.ts`, which this plan extends and never recreates

**Tech Stack:** TypeScript (ESM), Prisma 7.8 / Postgres, DynamoDB (CV and profile), S3/MinIO via `@aws-sdk/client-s3`, Playwright Chromium (worker only), OpenAI-compatible LLM through `callLLM`, Next.js 15 (App Router), React, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-build-now-design.md` (Feature 5)

## Deviations from the design

- **Lines whose `source` doesn't resolve are dropped, not "replaced with their source text".** There is no source text to put back. The exception is the summary, which falls back to the CV summary with the flag `reverted:source`.
- **`PUT` takes `approve: boolean`.** `approve: true` is the design's "save edits and approval, then queue `render-cv`". `approve: false` only saves. Each revert or edit is saved as the user makes it, so edits survive closing the review.
- **A draft started before the user last saved their CV can't be approved.** The UI asks them to "Tailor again". Experience entries are cited by index (`source: number`), so after a CV edit an index can point at a different job, and the PDF would put lines under the wrong employer. `TailoredResume.createdAt` is reset whenever tailoring (re)starts, so it means "this draft was started at". No new column.
- **Paper size follows the profile's country** (US or Canada → Letter, anything else → A4). `modes/pdf.md` uses the company's location, but job locations such as "Austin, TX" don't name a country.
- **No "exit narrative bridge"** in the summary (`modes/pdf.md` step 7, "Built and sold a business…"). It adds a claim the CV may not contain.
- **`renderCvHtml(tailored, cv, profile, template?)`** takes an optional 4th argument so tests can pass a template string. The three fixed parameters are unchanged.

## Global Constraints

- Names are fixed by the design. Use them verbatim:
  - `Job.target`
  - model `TailoredResume`, with `status` values `"drafting" | "draft" | "rendering" | "ready" | "failed"`
  - the commands `tailor` and `render-cv`
  - `TailoredCv = { summary: Line; experience: { source: number; highlights: Line[] }[]; skills: string[] }` and `Line = { text: string; source: string; flags: string[] }`
  - `verifyTailoredCv(draft, cv)` in `src/lib/tailor.ts`
  - `renderCvHtml(tailored, cv, profile)`
  - the storage key `cv/<userId>/<applicationId>.pdf`
  - the `/api/applications/[id]/tailored-resume` routes
- Migrations are additive only. This feature's migration is `prisma/migrations/20261222000005_tailored_resume/`. It must sort after Feature 4's `_alerts` migration; if `main`'s latest migration sorts after this name, use the next timestamp.
- Heavy work stays off the web tier: the LLM call and Chromium run only in the worker, as `tailor` and `render-cv` jobs. Web routes only enqueue and read.
- Nothing reaches the review screen or the PDF without passing `verifyTailoredCv`, except lines the user typed (flag `yours`).
- Copy is plain words. Job and route error copy is fixed in `TAILOR_ERRORS` (Task 3). UI copy is fixed in Task 10.
- Every query filters on `userId`.
- Constants:
  - `TAILOR_MAX_HIGHLIGHTS = 8`, `TAILOR_MAX_SKILLS = 15`, `TAILOR_LINE_MAX_CHARS = 500`
  - `COMPETENCY_COUNT = 8`, `TAILOR_POLL_MS = 3000`, `TAILOR_STUCK_MS = 600_000`
  - rate limit: 10 000 ms on the key `tailor:<userId>`
  - LLM call: `temperature: 0.2`, `maxTokens: 6000`
- Imports:
  - Root `src/` imports use `.js` suffixes. `web/` imports `src/lib` by relative path without a suffix.
  - Modules that client components import (`src/lib/tailor.ts`, `src/lib/skill-lexicon.ts`, `web/lib/tailored-resume.ts`) may import from `cv-store`, `profile-store`, `pdf` and `@prisma/client` with `import type` only.
- No new npm dependencies and no new third-party services.
- Feature 4's tests stay green at every commit. Where this plan changes a behaviour that one of them pins, it edits that assertion in place, and the step names which one.
- Before each commit, run all of these: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test`, `cd web && npm run lint && npx tsc --noEmit`.
- Never run migrations against production by hand. Pushing to `main` deploys and migrates.

## Review Focus

1. **The CV is edited between tailoring and approval.** "Approve and make PDF" is disabled with "You've changed your CV since this draft was made. Tailor again to use your latest CV.", and `render-cv` refuses a stale draft. Tests in Tasks 3 (`isDraftStale`), 8 (`runRenderCv`) and 9 (`cvChanged`).
2. **The worker dies or the CLI crashes mid-job.** The row would otherwise stay `drafting` forever and block "Try again". `GET` marks it failed with "This stopped before it finished. Try again." Test in Task 7.
3. **Double click, or two tabs pressing "Tailor my résumé".** One job is queued; the second request gets 409 and the UI reattaches. Test in Task 7 (`startTailoring` returns `"busy"`).
4. **The user types HTML, a `$&` sequence, or a very long line into an edit.** The PDF shows the text literally (escaped, no regex substitution). Lines over 500 characters are refused. Tests in Tasks 3 and 5.
5. **The posting closes after the user tailored a résumé.** The per-user prune in `matchNewPostingsForUser` must keep the row, its draft and its PDF. Manual scans and Feature 4's background refresh both run that prune. Tests in Task 7 (`pruneableApplicationsWhere`, and the `deleteMany` filter in `tests/user-match.test.ts`).
6. **Someone posts to `/api/pipeline/tailor`, `/render-cv` or `/refresh` directly.** The route's `isUserCommand` guard returns 400 `Invalid pipeline command: <name>`, so a per-job command can't be queued without a target the user owns. Tests in Tasks 2 and 8 (`isUserCommand`; Feature 4's `USER_COMMANDS` test); manual check in Task 11.

---

### Task 1: Schema and migration

**Files:**
- Modify: `prisma/schema.prisma` (models `Job`, `Application`; add `TailoredResume`)
- Create: `prisma/migrations/20261222000005_tailored_resume/migration.sql`

**Interfaces:**
- Produces:
  - `Job.target String?`
  - `Application.tailoredResume TailoredResume?`
  - model `TailoredResume`, exactly as in the design's Data model section, plus its relation field.
  ```prisma
  model TailoredResume {
    id            String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
    userId        String
    applicationId String    @unique @db.Uuid
    /// "drafting" | "draft" | "rendering" | "ready" | "failed"
    status        String
    /// TailoredCv (src/lib/tailor.ts)
    draft         Json?
    /// Plain-language reason shown to the user when status is "failed".
    error         String?
    /// Object-storage key of the rendered PDF: cv/<userId>/<applicationId>.pdf
    pdfKey        String?
    approvedAt    DateTime?
    /// When the current draft was started. Reset each time tailoring (re)starts,
    /// so a CV saved after this makes the draft stale.
    createdAt     DateTime  @default(now())
    updatedAt     DateTime  @updatedAt

    application Application @relation(fields: [applicationId], references: [id], onDelete: Cascade)
  }
  ```

- [ ] **Step 1: Edit `prisma/schema.prisma`.**
  - Add the model above.
  - Add `tailoredResume TailoredResume?` to `Application`.
  - Add `target String?` to `Job`, with the doc line `/// The Application.id a per-job command (tailor, render-cv) acts on; null for scan/score runs.`
  - Extend the `Job.command` doc comment with `| tailor | render-cv`.
- [ ] **Step 2: Write `migration.sql` by hand,** in the style of `20261221000001_add_application_location_notes`:
  ```sql
  -- Truthful tailored résumé: the application a per-job command acts on, and
  -- one tailored draft (and its PDF) per application.
  ALTER TABLE "Job" ADD COLUMN "target" TEXT;

  CREATE TABLE "TailoredResume" (
      "id" UUID NOT NULL DEFAULT gen_random_uuid(),
      "userId" TEXT NOT NULL,
      "applicationId" UUID NOT NULL,
      "status" TEXT NOT NULL,
      "draft" JSONB,
      "error" TEXT,
      "pdfKey" TEXT,
      "approvedAt" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "TailoredResume_pkey" PRIMARY KEY ("id")
  );
  CREATE UNIQUE INDEX "TailoredResume_applicationId_key" ON "TailoredResume"("applicationId");
  ALTER TABLE "TailoredResume" ADD CONSTRAINT "TailoredResume_applicationId_fkey"
      FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  ```
- [ ] **Step 3: Check that the schema matches the SQL.**
  Run: `npx prisma validate && npx prisma generate && npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --script --shadow-database-url "$SHADOW_DATABASE_URL"`
  Expected: validate passes, and the diff script is empty (`-- This is an empty migration.`). The shadow database must be a disposable local Postgres database, never production.
- [ ] **Step 4: Typecheck.** Run: `npm run typecheck && (cd web && npx tsc --noEmit)`. Expected: exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add prisma/schema.prisma prisma/migrations/20261222000005_tailored_resume
  git commit -m "feat(resume): add Job.target and the TailoredResume table"
  ```

### Task 2: Per-job commands in the queue and worker

This task builds on Feature 4's Tasks 4–6.
- **Already there:** `BACKGROUND_COMMANDS`, `USER_COMMANDS`, `isUserCommand`, `startUserJob`, the route's `isUserCommand` guard, and the four test files below.
- **Added here:** the target plumbing, and widening Feature 4's "background commands" rules to cover per-job commands.
- **Not yet:** `tailor` and `render-cv` don't join `PIPELINE_COMMANDS` here. Feature 4's tests require every entry in `PIPELINE_COMMANDS` to have a `src/cli/*.ts` file and an npm script, and those land in Task 8. Registration therefore happens in Task 8 too. Until then nothing can queue these commands, and the worker fails such a job as an unknown command.

**Files:**
- Modify:
  - `src/lib/pipeline-commands.ts`
  - `src/lib/jobs.ts`
  - `src/lib/background-refresh.ts` (`refreshCandidateWhere`)
  - `src/worker/index.ts` (`runJob`)
- Test (Feature 4's files; extend them, don't recreate them):
  - `tests/pipeline-commands.test.ts`
  - `tests/jobs.test.ts`
  - `tests/background-refresh.test.ts`
- Unchanged:
  - `web/app/api/pipeline/[command]/route.ts`. Its `isUserCommand` guard already refuses per-job commands once `USER_COMMANDS` leaves them out.
  - `web/lib/pipeline.ts`. It re-exports `USER_COMMANDS`, so the browser can't name a per-job command either.

**Interfaces:**
- Consumes:
  - `Job.target` (Task 1)
  - From Feature 4: `BACKGROUND_COMMANDS`, `BackgroundCommand`, `isBackgroundCommand`, `UserCommand`, `USER_COMMANDS`, `isUserCommand`, `latestActiveJobForUser`, `startUserJob` and `refreshCandidateWhere`
- Produces, in `src/lib/pipeline-commands.ts`:
  - `export const TARGETED_COMMANDS = ["tailor", "render-cv"] as const;`
  - `export type TargetedCommand = (typeof TARGETED_COMMANDS)[number];`
  - `export function isTargetedCommand(value: string): value is TargetedCommand`
  - `UserCommand` becomes `Exclude<PipelineCommand, BackgroundCommand | TargetedCommand>`.
  - `USER_COMMANDS` filters out **both** lists: `PIPELINE_COMMANDS.filter((c): c is UserCommand => !isBackgroundCommand(c) && !isTargetedCommand(c))`. Its value doesn't change, so Feature 4's `expect(USER_COMMANDS).toEqual([...])` test and every web type that uses `PipelineCommand` (= `UserCommand`) stay as they are.
  - `export function isUuid(value: string): boolean`. This moves `UUID_RE` here from `jobs.ts`; `isValidJobId` now delegates to it.
  - `export function readTarget(argv: readonly string[], env: NodeJS.ProcessEnv): string | null`. It returns the value of `--application <id>` or `--application=<id>`, else `env.CAREER_OPS_TARGET`, and returns null unless the value `isUuid`.
  - `export function targetProblem(job: { command: string; target: string | null }): string | null`
  - `export function childEnv(job: { userId: string; command: string; target: string | null }, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv`
- Produces, in `src/lib/jobs.ts`:
  - `enqueueJob(userId: string, command: PipelineCommand, target?: string): Promise<Job>`. It writes `target` only when one is given (`...(target ? { target } : {})`). The insert for every other job keeps the shape Feature 4's `startUserJob` test pins (`{ data: { userId, command } }`); the column defaults to null.
  - `latestActiveJobForUser(userId)` filters `command: { notIn: [...BACKGROUND_COMMANDS, ...TARGETED_COMMANDS] }`, that is, `["refresh", "tailor", "render-cv"]`. This one change covers:
    - the route's reattach (through `startUserJob`)
    - `GET /api/pipeline/active` and the onboarding page
    - `refreshUser`'s step-aside
  - `export async function latestJobForTarget(userId: string, target: string): Promise<Job | null>`
- Produces, in `src/lib/background-refresh.ts`: `refreshCandidateWhere(now).jobs` becomes `{ none: { status: { in: ["Queued", "Running"] }, command: { notIn: [...TARGETED_COMMANDS] } } }`. Without it, a tailor job that happens to be queued when the shared scan finishes costs the user that round's background refresh.

- [ ] **Step 1: Write the failing tests.**
  Add to `tests/pipeline-commands.test.ts`. Keep Feature 4's `NODE_ENV` save and restore, and its tests, as they are.
  ```ts
  const ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";
  it("keeps per-job and background commands away from the pipeline route", () => {
    expect(isTargetedCommand("tailor") && isTargetedCommand("render-cv")).toBe(true);
    expect(isTargetedCommand("scan")).toBe(false);
    expect(isUserCommand("tailor")).toBe(false);
    expect(isUserCommand("render-cv")).toBe(false);
    expect(isUserCommand("refresh")).toBe(false);
  });
  it("passes the target only to per-job commands", () => {
    const env = childEnv({ userId: "u1", command: "tailor", target: ID }, { PATH: "/bin" });
    expect(env).toMatchObject({ PATH: "/bin", CAREER_OPS_USER_ID: "u1", CAREER_OPS_TARGET: ID, FORCE_COLOR: "0", npm_config_progress: "false" });
    const scan = childEnv({ userId: "u1", command: "scan", target: null }, { CAREER_OPS_TARGET: "stale" });
    expect(scan).not.toHaveProperty("CAREER_OPS_TARGET");
  });
  it("refuses a per-job command without a valid target", () => {
    expect(targetProblem({ command: "tailor", target: null })).toBe("tailor needs the id of the job it acts on.");
    expect(targetProblem({ command: "render-cv", target: "nope" })).toBe("render-cv needs the id of the job it acts on.");
    expect(targetProblem({ command: "scan", target: null })).toBeNull();
  });
  it("reads the target from --application before CAREER_OPS_TARGET", () => {
    expect(readTarget(["--application", ID], { CAREER_OPS_TARGET: "x" })).toBe(ID);
    expect(readTarget([`--application=${ID}`], {})).toBe(ID);
    expect(readTarget([], { CAREER_OPS_TARGET: ID })).toBe(ID);
    expect(readTarget(["--application", "nope"], {})).toBeNull();
  });
  ```
  `isUserCommand("tailor")` is false here only because `tailor` isn't registered yet. The same test keeps it false after Task 8 registers it, and that is when it starts to matter.

  `tests/jobs.test.ts` uses Feature 4's mocks:
  - `db.job.{findFirst, updateMany, create}` and `db.$queryRaw`
  - `job-signal.js` and `worker-scaling.js`

  **Edit** Feature 4's test "ignores background refreshes when looking for the user's run" in place; don't add a second one:
  ```ts
  it("ignores background refreshes and per-job commands when looking for the user's run", async () => {
    await latestActiveJobForUser("u1");
    expect(db.job.findFirst).toHaveBeenCalledWith({
      where: { userId: "u1", status: { in: ["Queued", "Running"] }, command: { notIn: ["refresh", "tailor", "render-cv"] } },
      orderBy: { createdAt: "desc" },
    });
  });
  ```
  Add:
  ```ts
  const ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";
  it("stores the target with the job", async () => {
    vi.mocked(db.job.create).mockResolvedValue({ id: "j1" } as never);
    await enqueueJob("u1", "tailor" as never, ID); // registered as a PipelineCommand in Task 8
    expect(vi.mocked(db.job.create).mock.calls[0][0]).toStrictEqual({ data: { userId: "u1", command: "tailor", target: ID } });
  });
  it("adds no target key to other jobs", async () => {
    vi.mocked(db.job.create).mockResolvedValue({ id: "j2" } as never);
    await enqueueJob("u1", "scan");
    expect(vi.mocked(db.job.create).mock.calls[0][0]).toStrictEqual({ data: { userId: "u1", command: "scan" } });
  });
  it("finds the newest per-job command for one application", async () => {
    await latestJobForTarget("u1", ID);
    expect(vi.mocked(db.job.findFirst).mock.calls[0][0]).toEqual({
      where: { userId: "u1", target: ID, command: { in: ["tailor", "render-cv"] } },
      orderBy: { createdAt: "desc" },
    });
  });
  ```
  Leave Feature 4's tests that pin `startUserJob`, `cancelBackgroundJobs` and `claimNextJob` unchanged. They must still pass:
  - `startUserJob`'s insert has no `target` key.
  - Cancelling touches only `BACKGROUND_COMMANDS`, so starting a scan never cancels a tailor job.
  - Only background jobs sort last, so per-job commands are claimed in queue order alongside the user's runs.

  In `tests/background-refresh.test.ts`, **edit** Feature 4's test "skips users with a queued or running job" in place:
  ```ts
  it("skips users with a queued or running job, except a per-job one", () =>
    expect(where.jobs).toEqual({
      none: { status: { in: ["Queued", "Running"] }, command: { notIn: ["tailor", "render-cv"] } },
    }));
  ```
- [ ] **Step 2: Run them and see them fail.**
  Run: `npx vitest run tests/pipeline-commands.test.ts tests/jobs.test.ts tests/background-refresh.test.ts`
  Expected: FAIL. `isTargetedCommand` is not exported, and both `notIn` filters are narrower than the tests expect.
- [ ] **Step 3: Implement.**
  - **`pipeline-commands.ts`:** the exports listed under Interfaces.
  - **`childEnv`:** returns `{ ...base, FORCE_COLOR: "0", npm_config_progress: "false", CAREER_OPS_USER_ID: userId }`. It adds `CAREER_OPS_TARGET: target` for targeted commands and deletes that key otherwise.
  - **`jobs.ts`:** `enqueueJob`, `latestActiveJobForUser` and `latestJobForTarget` as listed under Interfaces.
  - **`background-refresh.ts`:** `refreshCandidateWhere` as listed under Interfaces.
  - **`runJob`,** after the `isPipelineCommand` check:
    - If `targetProblem(job)` returns a message, finish the job `Failed` with that message as both `error` and `log`, without spawning anything.
    - Otherwise spawn with `env: childEnv(job, process.env)`.
  - **The route:** leave it alone. Its `isUserCommand` guard, which runs before the rate limit and preflight, returns 400 `Invalid pipeline command: <name>` for `tailor`, `render-cv` and `refresh`.
- [ ] **Step 4: Check for other "run in flight" checks.**
  Run: `grep -rn '"Queued", "Running"' src web/lib web/app`
  Expected hits:
  - `countPendingJobs`. Leave it alone: the worker must stay up for a tailor job.
  - `latestActiveJobForUser` and `refreshCandidateWhere`, both done above.

  Any other per-user hit that decides whether a scan or score run is in flight, for example one added by Features 1–3, must also leave out `TARGETED_COMMANDS`.
- [ ] **Step 5: Run the tests and see them pass.**
  Run: `npx vitest run tests/pipeline-commands.test.ts tests/jobs.test.ts tests/background-refresh.test.ts && npm run typecheck && (cd web && npx tsc --noEmit)`
  Expected: PASS, exit 0. The web typecheck proves the narrower `UserCommand` changes no web type.
- [ ] **Step 6: Commit.**
  ```bash
  git add src/lib/pipeline-commands.ts src/lib/jobs.ts src/lib/background-refresh.ts src/worker/index.ts tests/pipeline-commands.test.ts tests/jobs.test.ts tests/background-refresh.test.ts
  git commit -m "feat(worker): target plumbing for per-job commands that don't block scan or score runs"
  ```

### Task 3: The truth rules (`verifyTailoredCv`)

**Files:**
- Create: `src/lib/tailor.ts`, `src/lib/skill-lexicon.ts`, `tests/fixtures/tailor.ts`
- Test: `tests/tailor.test.ts` (new)

**Interfaces:**
- Produces, in `src/lib/tailor.ts` (pure; `import type { CV } from "./cv-store.js"` only):
  - `export interface Line { text: string; source: string; flags: string[] }`
  - `export interface TailoredExperience { source: number; highlights: Line[] }`
  - `export interface TailoredCv { summary: Line; experience: TailoredExperience[]; skills: string[] }`
  - `export const TAILOR_STATUSES = ["drafting", "draft", "rendering", "ready", "failed"] as const; export type TailorStatus = (typeof TAILOR_STATUSES)[number];`
  - `export const TAILOR_MAX_HIGHLIGHTS = 8; export const TAILOR_MAX_SKILLS = 15; export const TAILOR_LINE_MAX_CHARS = 500;`
  - `export const TAILOR_ERRORS`, with exactly this copy:
    ```ts
    export const TAILOR_ERRORS = {
      noApplication: "This job is no longer in your list.",
      notScored: "Score this job first, then tailor your résumé.",
      noCv: "Add your CV on your profile page first.",
      noExperience: "Add at least one job to your CV first.",
      noJobDescription: "We couldn't read this job's description. Paste it on the job's row, then try again.",
      aiFailed: "The AI service didn't answer. Try again in a few minutes.",
      unreadable: "The AI's answer couldn't be read. Try again.",
      noDraft: "There's no approved draft to turn into a PDF.",
      noProfile: "Add your name and email on your profile page first.",
      cvChanged: "You've changed your CV since this draft was made. Tailor again to use your latest CV.",
      pdfFailed: "We couldn't make the PDF. Try again.",
      saveFailed: "We couldn't save the PDF. Try again.",
      stuck: "This stopped before it finished. Try again.",
      busy: "Your résumé for this job is already being made.",
      cantEdit: "This draft can't be changed right now.",
      startFailed: "We couldn't start this. Try again.",
      draftMismatch: "This draft changed. Reload it and try again.",
      lineTooLong: "Keep each line under 500 characters.",
      unknown: "Something went wrong. Try again.",
    } as const;
    ```
  - `export function resolveSource(cv: CV, path: string): string | null`. Only two path forms resolve:
    - `"summary"`, when `cv.summary.trim()` isn't empty;
    - `experience[i].highlights[j]`, matched by `/^experience\[(\d+)\]\.highlights\[(\d+)\]$/`.
  - `export function cvSearchText(cv: CV): string`. Every string in the CV, lower-cased and joined with `"\n"`: summary, skill categories and items, experience (company, role, location, period, highlights), projects, education, certifications and languages.
  - `export function findNewNumbers(text: string, sourceText: string): string[]`
  - `export function findUnknownTerms(text: string, cvText: string): string[]`
  - `export function coerceTailoredCv(value: unknown): TailoredCv | null`
  - `export function verifyTailoredCv(draft: TailoredCv, cv: CV): TailoredCv`
  - `export type MergeResult = { ok: true; draft: TailoredCv } | { ok: false; error: string };`
  - `export function mergeUserEdits(saved: TailoredCv, submitted: unknown, cv: CV): MergeResult`
  - `export function describeFlag(flag: string): string | null`
  - `export function isDraftStale(cvUpdatedAt: string | undefined, draftStartedAt: Date): boolean`
- Produces, in `src/lib/skill-lexicon.ts`: `KNOWN_SKILLS: ReadonlySet<string>` and `COMMON_TERMS: ReadonlySet<string>` (values in Step 3).
- Produces, in `tests/fixtures/tailor.ts` (used by Tasks 3–10): `CV_FIXTURE`, `PROFILE_FIXTURE`, `APP_ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f"`, `USER_ID = "user-1"`, `line(text: string, source: string, flags: string[] = []): Line`, and `VERIFIED` (below).
  ```ts
  export const CV_FIXTURE: CV = {
    summary: "Backend engineer with 6 years building payment systems in Python and PostgreSQL.",
    skills: [
      { category: "Languages", items: ["Python", "TypeScript", "SQL"] },
      { category: "Infrastructure", items: ["PostgreSQL", "Docker", "AWS"] },
    ],
    experience: [
      { company: "Initech", role: "Senior Software Engineer", location: "Austin, TX", period: "2021 – Present",
        highlights: [
          "Ran a team of 4 engineers rebuilding the billing service in Python",
          "Cut payment failures by 30% by adding retries and idempotency keys",
          "Made internal dashboards for the finance team",
        ] },
      { company: "Globex", role: "Software Engineer", location: "Remote", period: "2018 – 2021",
        highlights: [
          "Migrated 12 services from a monolith to Docker containers on AWS",
          "Wrote PostgreSQL queries that cut report time from 9 minutes to 40 seconds",
        ] },
    ],
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  ```
  `PROFILE_FIXTURE` is a complete `Profile`:
  - `candidate`: `full_name: "Jane Doe"`, `email: "jane@example.com"`, `linkedin: "https://www.linkedin.com/in/janedoe/"`, `portfolio_url: ""`, `location: "Austin, TX"`
  - `location.country: "United States"`
  - every other field may be empty.

  `VERIFIED` is a literal `TailoredCv` that already passes verification against `CV_FIXTURE`. Later tasks use it as "a saved draft":
  ```ts
  export const VERIFIED: TailoredCv = {
    summary: line("Backend engineer with 6 years building payment systems in Python.", "summary", ["rewritten"]),
    experience: [
      { source: 0, highlights: [
        line(CV_FIXTURE.experience[0].highlights[1], "experience[0].highlights[1]"),
        line(CV_FIXTURE.experience[0].highlights[0], "experience[0].highlights[0]"),
      ] },
      { source: 1, highlights: [line(CV_FIXTURE.experience[1].highlights[0], "experience[1].highlights[0]")] },
    ],
    skills: ["Python", "PostgreSQL", "AWS"],
  };
  ```

  Neither "Led", "Built" nor "API" appears in `CV_FIXTURE`. The tests below depend on that.

- [ ] **Step 1: Write the failing tests** in `tests/tailor.test.ts`. Two local helpers:
  - `verify(overrides: Partial<TailoredCv>)` returns `verifyTailoredCv({ ...VERIFIED, ...overrides }, CV_FIXTURE)`.
  - `verifyLine(text, source, flags = [])` builds a draft whose only highlight is `line(text, source, flags)`, in the entry its path names, verifies it, and returns that line.
  ```ts
  describe("verifyTailoredCv: numbers", () => {
    it("reverts a line with an invented number", () => {
      expect(verifyLine("Cut payment failures by 45% with retries and idempotency keys", "experience[0].highlights[1]"))
        .toEqual(line(CV_FIXTURE.experience[0].highlights[1], "experience[0].highlights[1]", ["reverted:number:45"]));
    });
    it("treats a year written into a line as an invented number", () => {
      expect(verifyLine("Since 2019, ran a team of 4 engineers rebuilding billing in Python", "experience[0].highlights[0]").flags)
        .toEqual(["reverted:number:2019"]);
    });
    it("compares numbers ignoring thousands separators", () => {
      expect(findNewNumbers("Served 10,000 users", "Served 10000 users")).toEqual([]);
      expect(findNewNumbers("Raised revenue to $1.2M", "Raised revenue to $1.5M")).toEqual(["1.2"]);
    });
  });
  describe("verifyTailoredCv: skills and tool names", () => {
    it("reverts a line naming a tool the CV doesn't have", () => {
      expect(verifyLine("Made internal Kubernetes dashboards for the finance team", "experience[0].highlights[2]").flags)
        .toEqual(["reverted:term:Kubernetes"]);
    });
    it("catches a known skill written in lower case", () => {
      expect(verifyLine("Made kafka-fed dashboards for the finance team", "experience[0].highlights[2]").flags)
        .toEqual(["reverted:term:kafka"]);
    });
    it("catches a capitalised name in the middle of a sentence", () => {
      expect(verifyLine("Made internal dashboards in Looker for the finance team", "experience[0].highlights[2]").flags)
        .toEqual(["reverted:term:Looker"]);
    });
    it("treats EC2 as a name, not a number", () => {
      expect(verifyLine("Migrated 12 services from a monolith to Docker on EC2", "experience[1].highlights[0]").flags)
        .toEqual(["reverted:term:EC2"]);
    });
    it('does not flag "Led" or "Built" at the start of a sentence', () => {
      expect(verifyLine("Built internal dashboards for the finance team", "experience[0].highlights[2]").flags).toEqual(["rewritten"]);
      expect(verifyLine("Led work on internal dashboards. Built them for the finance team", "experience[0].highlights[2]").flags)
        .toEqual(["rewritten"]);
    });
    it('does not flag "API", a generic word, even though the CV never says it', () => {
      expect(verifyLine("Ran a team of 4 engineers rebuilding the billing API in Python", "experience[0].highlights[0]").flags)
        .toEqual(["rewritten"]);
    });
    it("matches CV words regardless of case or plural", () => {
      expect(verifyLine("Migrated 12 services from a monolith to a Docker Container on AWS", "experience[1].highlights[0]").flags)
        .toEqual(["rewritten"]);
      expect(verifyLine("Wrote Postgresql queries that cut report time from 9 minutes to 40 seconds", "experience[1].highlights[1]").flags)
        .toEqual(["rewritten"]);
    });
    it("keeps only skills from the CV, in the CV's spelling", () => {
      expect(verify({ skills: ["python", "Kubernetes", "AWS", "aws", "Docker"] }).skills).toEqual(["Python", "AWS", "Docker"]);
    });
    it("falls back to the CV's skills when none survive", () => {
      expect(verify({ skills: ["Rust"] }).skills).toEqual(["Python", "TypeScript", "SQL", "PostgreSQL", "Docker", "AWS"]);
    });
  });
  describe("verifyTailoredCv: sources", () => {
    it("drops a highlight whose source doesn't resolve", () => { /* source "experience[0].highlights[9]" → absent from output */ });
    it("drops a highlight that cites another job's line", () => { /* entry 0 citing "experience[1].highlights[0]" → absent */ });
    it("drops a second line citing the same source", () => { /* two lines → one */ });
    it("puts the CV summary back when the summary cites anything but \"summary\"", () => {
      expect(verify({ summary: line("Engineer.", "experience[0].highlights[0]") }).summary)
        .toEqual(line(CV_FIXTURE.summary, "summary", ["reverted:source"]));
    });
    it("leaves the summary empty when the CV has none", () => { /* cv.summary "" → summary.text "" with flags [] */ });
  });
  describe("verifyTailoredCv: company, role and dates", () => {
    it("never carries a company, role or dates from the model", () => {
      const out = verify({ experience: [{ source: 0, company: "Google", role: "Staff Engineer", period: "2010 – Present",
        highlights: [line(CV_FIXTURE.experience[0].highlights[0], "experience[0].highlights[0]")] } as unknown as TailoredExperience] });
      expect(Object.keys(out.experience[0]).sort()).toEqual(["highlights", "source"]);
    });
    it("keeps every CV job in CV order, filling in jobs the model left out", () => {
      const out = verify({ experience: [{ source: 1, highlights: [] }, { source: 7, highlights: [] }] });
      expect(out.experience.map((e) => e.source)).toEqual([0, 1]);
      expect(out.experience[0].highlights.map((l) => l.text)).toEqual(CV_FIXTURE.experience[0].highlights);
      expect(out.experience[1].highlights).toHaveLength(2);
    });
  });
  it('leaves "your words" lines alone', () => {
    const l = line("Cut payment failures by 45%", "experience[0].highlights[1]", ["yours"]);
    expect(verifyLine(l.text, l.source, l.flags)).toEqual(l);
  });
  describe("coerceTailoredCv", () => {
    it("drops malformed lines and any flags the model sent", () => { /* {text: 3} dropped; flags ["yours"] → [] */ });
    it("returns null when the reply has no experience array", () => {
      expect(coerceTailoredCv({ summary: { text: "x" } })).toBeNull();
      expect(coerceTailoredCv("nope")).toBeNull();
    });
    it("keeps at most 8 highlights per job", () => { /* 10 in → 8 out */ });
  });
  describe("mergeUserEdits", () => {
    it('marks a changed line "yours", even with a number the CV lacks', () => { /* flags ["yours"], text kept */ });
    it("clears the flags when the user puts the CV text back", () => { /* text === CV line → flags [] */ });
    it("an empty line goes back to the CV text", () => { /* "" → CV text, flags [] */ });
    it("keeps the saved flags when the text is unchanged, whatever flags the client sends", () => { /* client flags ["yours"] ignored */ });
    it("rejects a draft whose lines don't match the saved one", () => {
      expect(mergeUserEdits(VERIFIED, { ...VERIFIED, experience: [] }, CV_FIXTURE)).toEqual({ ok: false, error: TAILOR_ERRORS.draftMismatch });
    });
    it("rejects a line longer than 500 characters", () => {
      const long = { ...VERIFIED, summary: { ...VERIFIED.summary, text: "x".repeat(501) } };
      expect(mergeUserEdits(VERIFIED, long, CV_FIXTURE)).toEqual({ ok: false, error: TAILOR_ERRORS.lineTooLong });
    });
  });
  it("describes each flag in plain words", () => {
    expect(describeFlag("rewritten")).toBe("Reworded");
    expect(describeFlag("yours")).toBe("Your words");
    expect(describeFlag("reverted:number:45")).toBe('Put back: "45" isn\'t in your original line');
    expect(describeFlag("reverted:term:Kubernetes")).toBe('Put back: "Kubernetes" isn\'t in your CV');
    expect(describeFlag("reverted:source")).toBe("Put back: the suggested line didn't match any line in your CV");
    expect(describeFlag("other")).toBeNull();
  });
  it("calls a draft stale only when the CV was saved after it started", () => {
    const started = new Date("2026-12-10T00:00:00Z");
    expect(isDraftStale("2026-12-11T00:00:00.000Z", started)).toBe(true);
    expect(isDraftStale("2026-12-09T00:00:00.000Z", started)).toBe(false);
    expect(isDraftStale(undefined, started)).toBe(false);
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/tailor.test.ts`. Expected: FAIL, because `src/lib/tailor.ts` doesn't exist.
- [ ] **Step 3: Write `src/lib/skill-lexicon.ts`** with exactly these sets:
  ```ts
  /** Tool and language names that count as a skill claim even in lower case. Words that are
   *  also ordinary English ("go", "rust", "swift", "spring", "express", "react", "rails", "chef",
   *  "puppet", "salt", "spark", "excel", "helm", "bootstrap", "r", "c") are deliberately absent:
   *  they are caught only when capitalised mid-sentence. */
  export const KNOWN_SKILLS: ReadonlySet<string> = new Set([
    "python", "java", "javascript", "typescript", "kotlin", "scala", "golang", "ruby", "php", "perl",
    "haskell", "elixir", "erlang", "clojure", "c++", "c#", "f#", "objective-c", "matlab", "fortran",
    "cobol", "solidity", "lua", "dart", "sql", "nosql", "graphql", "html", "css", "sass", "bash",
    "powershell", "django", "flask", "fastapi", "node.js", "nodejs", "next.js", "nextjs", "vue",
    "vue.js", "angular", "svelte", "jquery", "redux", "webpack", "vite", "tailwind", "laravel",
    "symfony", ".net", "asp.net", "pytorch", "tensorflow", "keras", "scikit-learn", "sklearn",
    "pandas", "numpy", "pyspark", "hadoop", "airflow", "dbt", "langchain", "kafka", "rabbitmq",
    "celery", "redis", "postgres", "postgresql", "mysql", "sqlite", "mongodb", "dynamodb",
    "cassandra", "elasticsearch", "snowflake", "bigquery", "redshift", "databricks", "kubernetes",
    "k8s", "docker", "terraform", "ansible", "jenkins", "circleci", "gitlab", "github", "bitbucket",
    "aws", "gcp", "azure", "cloudformation", "pulumi", "istio", "prometheus", "grafana", "datadog",
    "splunk", "kibana", "nginx", "linux", "git", "jira", "figma", "tableau", "looker", "powerbi",
    "salesforce", "hubspot", "openai", "llm", "llms",
  ]);
  /** Generic business and engineering words that never count as a claim. */
  export const COMMON_TERMS: ReadonlySet<string> = new Set([
    "api", "apis", "ui", "ux", "mvp", "mvps", "kpi", "kpis", "okr", "okrs", "roi", "sla", "slas",
    "qa", "b2b", "b2c", "saas", "ceo", "cto", "cfo", "coo", "vp", "pm", "pr", "prs", "hr", "it",
    "r&d", "faq", "url", "urls", "id", "ids",
  ]);
  ```
- [ ] **Step 4: Implement the term and number detectors.** Use this algorithm exactly. The signatures don't determine it, and it is the false-positive policy.
  ```ts
  const NUMBER_RE = /(?<![A-Za-z])\d+(?:[.,]\d+)*/g;                  // "EC2", "Q3", "b2b" are not numbers
  const numbersIn = (s: string) => new Set((s.match(NUMBER_RE) ?? []).map((n) => n.replace(/,/g, "")));
  // findNewNumbers: [...numbersIn(text)] not in numbersIn(sourceText), in order of appearance.

  const LEAD = /^[("'“‘[]+/;
  const TRAIL = /[)"'”’\],.;:!?]+$/;
  const SENTENCE_END = /[.!?:;]$/;

  function isTerm(word: string, sentenceStart: boolean): boolean {
    if (word.length < 2 || /^[\d$€£]/.test(word)) return false;
    const lower = word.toLowerCase();
    if (COMMON_TERMS.has(lower)) return false;
    if (KNOWN_SKILLS.has(lower)) return true;
    if (/[A-Z]/.test(word.slice(1))) return true;                     // PostgreSQL, AWS, iOS
    if (/\d/.test(word) || /[+#]/.test(word) || /[a-z]\.[a-z]{2,}/i.test(word)) return true; // EC2, C++, Node.js
    return !sentenceStart && /^[A-Z]/.test(word);                     // "Kafka" mid-sentence; not "Led" first
  }

  function cvHas(cvText: string, word: string): boolean {             // whole word, case-insensitive, ±plural "s"
    const w = word.toLowerCase();
    const forms = [w, w + "s", ...(w.length > 3 && w.endsWith("s") ? [w.slice(0, -1)] : [])];
    return forms.some((f) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(f)}($|[^a-z0-9])`).test(cvText));
  }

  // findUnknownTerms: walk text.trim().split(/\s+/). For each chunk:
  //   bare = chunk without LEAD, TRAIL and a trailing "'s"/"’s";
  //   words = KNOWN_SKILLS.has(bare.toLowerCase()) ? [bare] : bare.split(/[/\u2013\u2014-]/);
  //   word i is a sentence start when i === 0 and (it's the first chunk or the previous chunk matched SENTENCE_END);
  //   collect words where isTerm(...) && !cvHas(cvText, word). Return them de-duplicated, in order.
  ```
- [ ] **Step 5: Implement `coerceTailoredCv`.**
  - Return null unless the value is a plain object with an `experience` array.
  - `summary` becomes `{ text: text.trim(), source: string source or "summary", flags: [] }`, or `{ text: "", source: "summary", flags: [] }` when it's malformed.
  - Keep entries whose `source` is a non-negative integer. Keep highlights whose `text` and `source` are strings, at most `TAILOR_MAX_HIGHLIGHTS` per entry.
  - `skills` keeps the non-empty trimmed strings.
  - Every `flags` becomes `[]`. Every other key is ignored, so a model-supplied `company`, `role` or `period` never survives.
- [ ] **Step 6: Implement `verifyTailoredCv`.** Build every output object fresh; never spread input objects.

  `cvText = cvSearchText(cv)`, computed once. Each line is checked in this order, and the first rule that fires decides it:
  1. **Your words.** If `flags` includes `"yours"`, keep the line unchanged.
  2. **Bad source.** If `resolveSource(cv, source)` is null, or a highlight's path index isn't its entry's `source`: drop the highlight. For the summary, use `{ text: cv.summary, source: "summary", flags: ["reverted:source"] }`. The summary's source must be exactly `"summary"`. If `cv.summary` is blank, the summary is always `{ text: "", source: "summary", flags: [] }`.
  3. **Empty text.** Use the source text with `flags: []`.
  4. **New number.** If `findNewNumbers(text, sourceText)` finds any, use the source text with `flags: ["reverted:number:<first>"]`.
  5. **Unknown term.** If `findUnknownTerms(text, cvText)` finds any, use the source text with `flags: ["reverted:term:<first>"]`.
  6. **Otherwise** keep the text, with `flags: ["rewritten"]` when whitespace-normalised text differs from the source, else `[]`.

  Experience:
  - Drop entries whose `source` has no CV entry, and later duplicates of a `source`.
  - Within an entry, drop later lines that repeat a source.
  - Output one entry per CV job, in CV order. A job missing from the draft, or left with no lines, gets all its CV highlights with `flags: []`.

  Skills:
  - Map each item case-insensitively to the CV's own spelling (from `cv.skills[].items`). Drop non-matches and duplicates, then cap at `TAILOR_MAX_SKILLS`.
  - If nothing survives, use the first `TAILOR_MAX_SKILLS` CV skills in CV order.
- [ ] **Step 7: Implement `mergeUserEdits`.** The structure comes from `saved`; only `text` comes from `submitted`.
  - Return `draftMismatch` if `submitted` isn't shaped like `saved`. That means a different entry count, entry `source`s, highlight counts, or line `source`s.
  - For each line:
    - Take `text`, remove `\u0000`, and trim it.
    - Return `lineTooLong` if it is over `TAILOR_LINE_MAX_CHARS`.
    - Choose the flags:
      - `text === saved.text` → keep `saved.flags`;
      - `text === ""` → source text with `[]`;
      - `text === resolveSource(cv, source)` → `[]`;
      - otherwise `["yours"]`.
  - Skills come from `saved`. Client-sent flags are never read.
- [ ] **Step 8: Implement `describeFlag` and `isDraftStale`** with the copy and rule in the tests. `isDraftStale` is `Date.parse(cvUpdatedAt) > draftStartedAt.getTime()`, and false when `cvUpdatedAt` is missing.
- [ ] **Step 9: Run the tests and see them pass.** Run: `npx vitest run tests/tailor.test.ts`. Expected: PASS.
- [ ] **Step 10: Commit.**
  ```bash
  git add src/lib/tailor.ts src/lib/skill-lexicon.ts tests/tailor.test.ts tests/fixtures/tailor.ts
  git commit -m "feat(resume): verify every tailored line against the CV"
  ```

### Task 4: The `tailor` prompt and reply parsing

**Files:**
- Create: `src/lib/tailor-prompt.ts`
- Test: `tests/tailor-prompt.test.ts` (new)

**Interfaces:**
- Consumes: `TAILOR_ERRORS`, `TAILOR_MAX_SKILLS` (Task 3); `CV`.
- Produces:
  - `export function cvLinesForPrompt(cv: CV): string`
  - `export function extractReportSection(markdown: string, letter: string): string`. The text after the heading that matches `/^##\s*E\)/m` (for `letter = "E"`), up to the next `/^##\s/m`, trimmed. `""` when there is no such heading.
  - `export function buildTailorPrompt(opts: { cv: CV; jdText: string; sectionE: string; company: string; role: string }): string`
  - `export type ParsedReply = { ok: true; value: unknown } | { ok: false; error: string };`
  - `export function parseTailoredJson(raw: string): ParsedReply`

- [ ] **Step 1: Write the failing tests.** `const FENCE = "`".repeat(3);`
  ```ts
  it("lists every CV line with its path", () => {
    const text = cvLinesForPrompt(CV_FIXTURE);
    expect(text).toContain(`summary: ${CV_FIXTURE.summary}`);
    expect(text).toContain("experience[0]: Senior Software Engineer at Initech, 2021 – Present");
    expect(text).toContain("  experience[1].highlights[0]: Migrated 12 services from a monolith to Docker containers on AWS");
    expect(text).toContain("skills: Python, TypeScript, SQL, PostgreSQL, Docker, AWS");
  });
  it("leaves the summary line out when the CV has none", () => { /* no "summary:" line */ });
  it("pulls section E out of a report", () => {
    const md = "## D) COMPENSATION\nx\n## E) CV PERSONALIZATION (Top 5 changes)\n| 1 | Summary | … |\n## F) INTERVIEW PREP\ny";
    expect(extractReportSection(md, "E")).toBe("| 1 | Summary | … |");
    expect(extractReportSection("## A) ROLE SUMMARY\nx", "E")).toBe("");
  });
  it("puts the rules, the CV, the job and section E in the prompt", () => {
    const p = buildTailorPrompt({ cv: CV_FIXTURE, jdText: "We use Kafka.", sectionE: "Lead with billing work", company: "Acme", role: "Backend Engineer" });
    expect(p).toContain("Never add a fact that isn't in the cited line");
    expect(p).toContain("Reply with JSON only");
    expect(p).toContain("JOB: Acme — Backend Engineer\nWe use Kafka.");
    expect(p).toContain("Lead with billing work");
    expect(buildTailorPrompt({ cv: CV_FIXTURE, jdText: "x", sectionE: " ", company: "A", role: "B" })).toContain("(none)");
  });
  it("parses a plain JSON reply", () => { expect(parseTailoredJson('{"experience":[]}')).toEqual({ ok: true, value: { experience: [] } }); });
  it("parses a reply wrapped in a json code fence", () => {
    expect(parseTailoredJson(`${FENCE}json\n{"experience":[]}\n${FENCE}`)).toEqual({ ok: true, value: { experience: [] } });
  });
  it("parses a reply with a sentence before and after the JSON", () => {
    expect(parseTailoredJson('Here you go:\n{"experience":[]}\nHope this helps.').ok).toBe(true);
  });
  it("fails cleanly on a fenced reply cut off mid-object", () => {
    const cut = `${FENCE}json\n{"summary":{"text":"Backend engineer","source":"summary"},"experience":[{"source":0,"highlights":[{"text":"Ran a te`;
    expect(parseTailoredJson(cut)).toEqual({ ok: false, error: TAILOR_ERRORS.unreadable });
  });
  it("fails cleanly on an empty reply or a JSON array", () => {
    expect(parseTailoredJson("  ")).toEqual({ ok: false, error: TAILOR_ERRORS.unreadable });
    expect(parseTailoredJson("[1,2]")).toEqual({ ok: false, error: TAILOR_ERRORS.unreadable });
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/tailor-prompt.test.ts`. Expected: FAIL, because the module doesn't exist.
- [ ] **Step 3: Implement `cvLinesForPrompt`.** Output, one item per line:
  - `summary: <text>` (omitted when blank)
  - for each job: `experience[i]: <role> at <company>, <period>`, then `  experience[i].highlights[j]: <text>` for each highlight
  - `skills: <all CV skill items joined by ", ">`
- [ ] **Step 4: Implement `buildTailorPrompt`** with exactly this text:
  ```text
  You are tailoring a candidate's résumé for one job. Work only from the candidate's CV below.

  RULES
  1. Every line you write comes from exactly one CV line. Put that line's path in "source", for example "summary" or "experience[2].highlights[1]".
  2. You may choose which lines to keep, reorder them, shorten them, and reword them using the job description's words when they mean the same thing.
  3. Never add a fact that isn't in the cited line: no new numbers, percentages, dates, team sizes, tools, technologies, products, employers, titles, certifications or results.
  4. Copy every number exactly as the cited line has it. Don't round, convert or combine numbers.
  5. Name a tool, technology or skill only if it appears somewhere in the CV. If the job asks for something the CV doesn't show, leave it out, and don't hint that the candidate has it.
  6. A highlight in experience entry N must cite a line from experience[N]. Never move work to another job.
  7. Don't write company names, job titles, locations or dates for experience entries. They are added from the CV.
  8. Don't mention the company you're applying to.
  9. Write in sentence case and start each highlight with a verb. Don't use "I".
  10. Include every experience entry, in the same order as the CV. Keep up to 5 of its most relevant highlights, most relevant first.
  11. The summary is 2 or 3 sentences reworded from the CV summary, with source "summary". If the CV has no summary, use "" as its text.
  12. "skills" lists up to ${TAILOR_MAX_SKILLS} skills copied exactly from the CV's skills line, most relevant to this job first.
  13. Reply with JSON only, with no markdown fences and no comments, in exactly this shape:
  {"summary":{"text":"...","source":"summary"},"experience":[{"source":0,"highlights":[{"text":"...","source":"experience[0].highlights[0]"}]}],"skills":["..."]}

  CANDIDATE CV (each line starts with its path)
  ${cvLinesForPrompt(cv)}

  JOB: ${company} — ${role}
  ${jdText}

  SUGGESTED CHANGES FROM THE FIT CHECK (use only where the CV already supports them)
  ${sectionE.trim() || "(none)"}
  ```
- [ ] **Step 5: Implement `parseTailoredJson`:**
  1. Trim the reply. If it's empty, fail.
  2. If it starts with three backticks, drop its first line. If what's left ends with three backticks, drop them too. This handles both whole and cut-off fenced replies.
  3. Try `JSON.parse`. If that throws, try `JSON.parse` on the slice from the first `{` to the last `}`.
  4. Succeed only when the result is a non-null, non-array object. Every failure returns `{ ok: false, error: TAILOR_ERRORS.unreadable }`.

  A cut-off reply never balances, so it always fails here rather than half-parsing.
- [ ] **Step 6: Run the tests and see them pass.** Run: `npx vitest run tests/tailor-prompt.test.ts`. Expected: PASS.
- [ ] **Step 7: Commit.**
  ```bash
  git add src/lib/tailor-prompt.ts tests/tailor-prompt.test.ts
  git commit -m "feat(resume): tailoring prompt and tolerant JSON reply parsing"
  ```

### Task 5: Résumé HTML (`renderCvHtml`)

**Files:**
- Create: `src/lib/cv-render.ts`
- Modify: `src/lib/paths.ts` (add `cvTemplate: p("templates", "cv-template.html")`)
- Test: `tests/cv-render.test.ts` (new)

**Interfaces:**
- Consumes: `TailoredCv` (Task 3); `CV`; `Profile`; `import type { PdfFormat } from "./pdf.js"`.
- Produces:
  - `export const COMPETENCY_COUNT = 8;`
  - `export function paperFormat(country: string | undefined): PdfFormat`. It returns `"letter"` when the trimmed country matches `/^(us|usa|u\.s\.a?\.?|united states( of america)?|canada|ca)$/i` or is empty or undefined, else `"a4"`.
  - `export function renderCvHtml(tailored: TailoredCv, cv: CV, profile: Profile, template?: string): string`. `template` defaults to `paths.cvTemplate`, read once and cached.

- [ ] **Step 1: Write the failing tests.** `const draft = VERIFIED;` (the Task 3 fixture: both jobs, skills `["Python", "PostgreSQL", "AWS"]`).
  ```ts
  it("fills the header from the profile", () => {
    const html = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html).toContain("<h1>Jane Doe</h1>");
    expect(html).toContain('href="https://www.linkedin.com/in/janedoe/"');
    expect(html).toContain(">linkedin.com/in/janedoe<");
  });
  it("leaves out empty contact items without stray separators", () => {
    const row = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE).match(/<div class="contact-row">[\s\S]*?<\/div>/)![0];
    expect(row.match(/class="separator"/g)).toHaveLength(2);      // email | linkedin | location
  });
  it("takes company, role and dates from the CV, never the draft", () => {
    const tampered = { ...draft, experience: [{ ...draft.experience[0], company: "Google" }, draft.experience[1]] } as unknown as TailoredCv;
    const html = renderCvHtml(tampered, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html).toContain("Initech"); expect(html).toContain("Senior Software Engineer"); expect(html).toContain("2021 – Present");
    expect(html).not.toContain("Google");
  });
  it("shows user text literally: escaped, and no $ patterns", () => {
    const summary = { ...draft.summary, text: "<script>x</script> grew to $1.2M ($& more)" };
    const html = renderCvHtml({ ...draft, summary }, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt; grew to $1.2M ($&amp; more)");
    expect(html).not.toContain("<script>");
  });
  it("leaves no placeholder behind", () => { expect(renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE)).not.toMatch(/\{\{[A-Z_]+\}\}/); });
  it("omits sections the CV doesn't have and keeps the markup balanced", () => {
    const html = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE);   // fixture has no projects, education or certifications
    expect(html).not.toContain(">Projects<"); expect(html).not.toContain(">Education<"); expect(html).not.toContain(">Certifications<");
    expect(html.match(/<div\b/g)!.length).toBe(html.match(/<\/div>/g)!.length);
  });
  it("uses the first tailored skills as competencies, at most 8", () => { /* order Python, PostgreSQL, AWS */ });
  it("drops links that aren't http(s)", () => {
    const p = { ...PROFILE_FIXTURE, candidate: { ...PROFILE_FIXTURE.candidate, linkedin: "javascript:alert(1)" } };
    expect(renderCvHtml(draft, CV_FIXTURE, p)).not.toContain("javascript:");
  });
  it("sets the page width from the paper format", () => {
    expect(renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE)).toContain("max-width: 8.5in;");
    const india = { ...PROFILE_FIXTURE, location: { ...PROFILE_FIXTURE.location, country: "India" } };
    expect(renderCvHtml(draft, CV_FIXTURE, india)).toContain("max-width: 210mm;");
  });
  it("picks Letter for the US and Canada, A4 elsewhere", () => {
    expect(["United States", "USA", "Canada", "", undefined].map(paperFormat)).toEqual(["letter", "letter", "letter", "letter", "letter"]);
    expect(paperFormat("India")).toBe("a4");
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/cv-render.test.ts`. Expected: FAIL, because the module doesn't exist.
- [ ] **Step 3: Implement `renderCvHtml`.** Escape every value with `& < > " '`. Fill each placeholder with `html.split("{{KEY}}").join(value)`, never a string `replace`: `$&` and `$1` in CV text would be read as patterns.

  | Placeholder | Value |
  |---|---|
  | `LANG` | `en` |
  | `PAGE_WIDTH` | `8.5in` (letter) or `210mm` (a4), from `paperFormat(profile.location.country)` |
  | `NAME` | `profile.candidate.full_name` |
  | `SECTION_SUMMARY` / `SUMMARY_TEXT` | `Professional Summary` / `tailored.summary.text` |
  | `SECTION_COMPETENCIES` / `COMPETENCIES` | `Core Competencies` / the first `COMPETENCY_COUNT` of `tailored.skills` as `<span class="competency-tag">…</span>` |
  | `SECTION_EXPERIENCE` / `EXPERIENCE` | `Work Experience` / one block per `tailored.experience` entry; company, role, location and period come from `cv.experience[entry.source]` |
  | `SECTION_PROJECTS` / `PROJECTS` | `Projects` / `cv.projects` unchanged |
  | `SECTION_EDUCATION` / `EDUCATION` | `Education` / `cv.education` |
  | `SECTION_CERTIFICATIONS` / `CERTIFICATIONS` | `Certifications` / `cv.certifications` |
  | `SECTION_SKILLS` / `SKILLS` | `Skills` / `tailored.skills` grouped under their CV category: categories in CV order, items in tailored order, empty categories left out |

  Markup:
  - **Job:** `<div class="job"><div class="job-header"><span class="job-company">{company}</span><span class="job-period">{period}</span></div><div class="job-role">{role}<span class="job-location"> · {location}</span></div><ul><li>{text}</li>…</ul></div>`. Omit the location span when the location is empty.
  - **Project:** `project-title` (an `<a>` when the URL is safe), `project-desc`, and the highlights as `<ul>`.
  - **Education:** `edu-item > edu-header(edu-title "{degree}, {field}", edu-year {period}) + edu-org {institution} + edu-desc {details}`.
  - **Certification:** `cert-item > cert-title, cert-org, cert-year`.
  - **Skills:** `<div class="skills-grid"><div class="skill-item"><span class="skill-category">{category}:</span> {items, joined ", "}</div>…</div>`.

  Contact row: replace the first `/<div class="contact-row">[\s\S]*?<\/div>/` match with the non-empty items, joined by `<span class="separator">|</span>`:
  - `<span>{email}</span>`
  - the LinkedIn link
  - the portfolio link
  - `<span>{candidate.location}</span>`

  A link's `href` is the URL when it starts with `http://` or `https://`. A bare domain such as `linkedin.com/in/x` gets `https://` prepended. Anything else drops the item. The link text is the URL without the protocol, a leading `www.` and a trailing `/`.

  Empty sections: when a section's content is empty (no summary text, no skills, no projects, no education, no certifications), remove its whole block before filling:
  1. Find the last `<div class="section` before `{{SECTION_<NAME>}}`.
  2. From there, count `<div` opens and `</div>` closes until they balance.
  3. Cut that span.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/cv-render.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/cv-render.ts src/lib/paths.ts tests/cv-render.test.ts
  git commit -m "feat(resume): fill the CV template from a verified tailored draft"
  ```

### Task 6: PDF bytes, storage and streaming

**Files:**
- Modify: `src/lib/pdf.ts`, `src/cli/pdf.ts`, `src/lib/minio.ts` (header comment and two exports), `web/lib/storage.ts`
- Test: `tests/pdf.test.ts` (new), `tests/minio.test.ts`, `tests/storage.test.ts`

**Interfaces:**
- Produces, in `src/lib/pdf.ts`:
  - `export function rewriteFontUrls(html: string, fontsDir: string): string`. The two existing `./fonts/` regex replacements, moved out of `generatePdf`.
  - `export interface PdfResult { outputPath: string | null; pageCount: number; size: number; buffer: Buffer }`
  - `export async function generatePdf(opts: ({ inputPath: string } | { html: string }) & { outputPath?: string; format?: PdfFormat; fontsDir?: string }): Promise<PdfResult>`. It reads a file only for `inputPath` and writes only when `outputPath` is given.
- Produces, in `src/lib/minio.ts`:
  - `export function cvPdfObjectKey(userId: string, applicationId: string): string` → `` `cv/${userId}/${applicationId}.pdf` ``
  - `export async function uploadCvPdf(userId: string, applicationId: string, pdf: Buffer): Promise<string>`. It sends `PutObject` with `ContentType: "application/pdf"` and `ContentLength`, and returns the key.
- Produces, in `web/lib/storage.ts`: `export async function openCvPdf(key: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number | null } | null>`. It uses `GetObject`, then `res.Body.transformToWebStream()`, and returns null on any error or a missing body.

- [ ] **Step 1: Write the failing tests.**
  `tests/pdf.test.ts` mocks `playwright` (`chromium.launch`) and `node:fs/promises` (`readFile`, `writeFile`):
  ```ts
  it("points ./fonts/ at the fonts directory", () => {
    expect(rewriteFontUrls("src: url('./fonts/a.woff2') format", "/f")).toBe("src: url('file:///f/a.woff2') format");
  });
  it("renders an HTML string without touching the disk", async () => {
    const res = await generatePdf({ html: "<style>src: url('./fonts/a.woff2')</style>", fontsDir: "/f" });
    expect(page.setContent.mock.calls[0][0]).toContain("url('file:///f/a.woff2')");
    expect(readFile).not.toHaveBeenCalled(); expect(writeFile).not.toHaveBeenCalled();
    expect(res.outputPath).toBeNull(); expect(res.buffer.toString()).toContain("%PDF"); expect(res.pageCount).toBe(1);
  });
  it("still reads and writes files for the CLI", async () => { /* inputPath + outputPath → readFile and writeFile called once each */ });
  it("closes the browser when rendering fails", async () => {
    page.pdf.mockRejectedValueOnce(new Error("boom"));
    await expect(generatePdf({ html: "<p/>" })).rejects.toThrow("boom");
    expect(browser.close).toHaveBeenCalled();
  });
  ```
  The mocked `page.pdf` resolves `Buffer.from("%PDF-1.7 /Type /Page ")`.

  In `tests/minio.test.ts`:
  - `it("keys a tailored résumé PDF per user and job")`: `cvPdfObjectKey("user-1", "app-1")` is `"cv/user-1/app-1.pdf"`.
  - `it("uploads the PDF with its type and length")`: the command input is `{ Bucket: "careerops", Key: "cv/user-1/app-1.pdf", Body: buf, ContentType: "application/pdf", ContentLength: buf.length }` and the function returns the key.

  In `tests/storage.test.ts`:
  - `it("opens a stored PDF as a web stream")`: `s3send` resolves `{ Body: { transformToWebStream: () => stream }, ContentLength: 7 }`, and the function returns `{ stream, size: 7 }`.
  - `it("returns null when the PDF is missing")`: `s3send` rejects.
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/pdf.test.ts tests/minio.test.ts tests/storage.test.ts`. Expected: FAIL, because the new exports are missing.
- [ ] **Step 3: Implement.**
  - Keep the `try/finally` around the browser.
  - In `src/cli/pdf.ts`, log `result.outputPath ?? outputPath`. Its behaviour is otherwise unchanged.
  - Add `cv/<userId>/<applicationId>.pdf ← tailored résumé PDFs` to the key layout comment in `minio.ts`.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/pdf.test.ts tests/minio.test.ts tests/storage.test.ts && npm run typecheck`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/pdf.ts src/cli/pdf.ts src/lib/minio.ts web/lib/storage.ts tests/pdf.test.ts tests/minio.test.ts tests/storage.test.ts
  git commit -m "feat(pdf): render from an HTML string and store tailored résumés per user"
  ```

### Task 7: The `TailoredResume` store

**Files:**
- Create: `src/lib/tailored-resume-store.ts`
- Modify:
  - `src/lib/tracker.ts` (add `pruneableApplicationsWhere`)
  - `src/lib/user-match.ts`: the per-user prune in `matchNewPostingsForUser`, which Feature 4's Task 2 moved out of `src/cli/scan.ts`. Manual scans and background refreshes both run it.
- Test:
  - `tests/tailored-resume-store.test.ts` (new)
  - `tests/tracker.test.ts`
  - `tests/user-match.test.ts` (Feature 4's; extend it)
  - `tests/__snapshots__/scan-cli.characterisation.test.ts.snap` (Feature 4's; its `deleteMany` snapshot changes on purpose)

**Interfaces:**
- Consumes: `TailoredResume`, `Job.target` (Task 1); `latestJobForTarget` (Task 2); `TailoredCv`, `TailorStatus`, `TAILOR_ERRORS` (Task 3); `matchNewPostingsForUser` and its `ACTIVE_STATUSES` (Feature 4).
- Produces, in `src/lib/tailored-resume-store.ts`:
  - `export const TAILOR_STUCK_MS = 600_000;`
  - `export type OwnedApplication = { id: string; company: string; role: string; score: string; scoreNumeric: number | null; url: string | null; jdText: string | null; reportName: string };`
  - `export async function getOwnedApplication(userId: string, applicationId: string): Promise<OwnedApplication | null>`
  - `export async function getTailoredResume(userId: string, applicationId: string): Promise<TailoredResume | null>`
  - `export async function startTailoring(userId: string, applicationId: string, now?: Date): Promise<"started" | "busy">`
  - `export async function saveTailorDraft(userId: string, applicationId: string, draft: TailoredCv): Promise<boolean>`. Only moves `drafting` → `draft`.
  - `export async function saveUserDraft(userId: string, applicationId: string, draft: TailoredCv, approve: boolean, now?: Date): Promise<"saved" | "busy">`
  - `export async function markTailorFailed(userId: string, applicationId: string, error: string, from: TailorStatus): Promise<void>`
  - `export async function markTailorReady(userId: string, applicationId: string, pdfKey: string): Promise<boolean>`
  - `export function stuckMessage(row: { status: string; updatedAt: Date }, job: { status: JobStatus } | null, now: Date): string | null`
  - `export async function reconcileTailoredResume(userId: string, applicationId: string, now?: Date): Promise<TailoredResume | null>`
- Produces, in `src/lib/tracker.ts`: `export function pruneableApplicationsWhere(userId: string, keepStatuses: AppStatus[]): Prisma.ApplicationWhereInput`

- [ ] **Step 1: Write the failing tests.** Mock `../src/lib/db.js` with:
  - `tailoredResume: { create, updateMany, findFirst }`
  - `application: { findFirst, updateMany }`
  - `$transaction: vi.fn((ops) => Promise.all(ops))`

  Also mock `../src/lib/jobs.js` (`latestJobForTarget`).
  ```ts
  const P2002 = new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "7" });
  it("starts tailoring with a new drafting row", async () => {
    expect(await startTailoring(USER_ID, APP_ID, NOW)).toBe("started");
    expect(create.mock.calls[0][0]).toEqual({ data: { userId: USER_ID, applicationId: APP_ID, status: "drafting", createdAt: NOW } });
  });
  it("restarts a finished row and resets when the draft started", async () => {
    create.mockRejectedValueOnce(P2002); updateMany.mockResolvedValueOnce({ count: 1 });
    expect(await startTailoring(USER_ID, APP_ID, NOW)).toBe("started");
    expect(updateMany.mock.calls[0][0]).toEqual({
      where: { userId: USER_ID, applicationId: APP_ID, status: { in: ["draft", "ready", "failed"] } },
      data: { status: "drafting", draft: Prisma.DbNull, error: null, approvedAt: null, createdAt: NOW },
    });
  });
  it("reports busy while a draft or PDF is being made", async () => {
    create.mockRejectedValueOnce(P2002); updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await startTailoring(USER_ID, APP_ID, NOW)).toBe("busy");
  });
  it("approving moves the draft to rendering and stamps approvedAt", async () => {
    await saveUserDraft(USER_ID, APP_ID, VERIFIED, true, NOW);
    expect(updateMany.mock.calls[0][0].data).toEqual({ draft: VERIFIED, status: "rendering", error: null, approvedAt: NOW });
  });
  it("saving without approval moves a ready row back to draft", async () => {
    await saveUserDraft(USER_ID, APP_ID, VERIFIED, false, NOW);
    expect(updateMany.mock.calls[0][0].data).toEqual({ draft: VERIFIED, status: "draft", error: null });
  });
  it("marks ready and sets Application.pdf to ✅ in one transaction", async () => {
    updateMany.mockResolvedValue({ count: 1 });
    expect(await markTailorReady(USER_ID, APP_ID, "cv/user-1/x.pdf")).toBe(true);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(appUpdateMany.mock.calls[0][0]).toEqual({ where: { id: APP_ID, userId: USER_ID }, data: { pdf: "✅" } });
  });
  it("scopes every write to the user", () => { /* every where above includes userId: USER_ID */ });
  describe("stuckMessage", () => {
    it("fails a drafting row whose job failed or was canceled", () => {
      expect(stuckMessage({ status: "drafting", updatedAt: NOW }, { status: "Failed" }, NOW)).toBe(TAILOR_ERRORS.stuck);
    });
    it("leaves a row alone while its job is queued or running", () => {
      expect(stuckMessage({ status: "rendering", updatedAt: OLD }, { status: "Running" }, NOW)).toBeNull();
    });
    it("fails a row with no job after 10 minutes", () => {
      expect(stuckMessage({ status: "drafting", updatedAt: new Date(NOW.getTime() - 600_001) }, null, NOW)).toBe(TAILOR_ERRORS.stuck);
      expect(stuckMessage({ status: "drafting", updatedAt: new Date(NOW.getTime() - 60_000) }, null, NOW)).toBeNull();
    });
    it("ignores rows that aren't in progress", () => { expect(stuckMessage({ status: "ready", updatedAt: OLD }, null, NOW)).toBeNull(); });
  });
  it("reconcile marks a stuck row failed only if it is still in that state", async () => {
    findFirst.mockResolvedValueOnce({ status: "drafting", updatedAt: NOW }).mockResolvedValueOnce({ status: "failed" });
    vi.mocked(latestJobForTarget).mockResolvedValue({ status: "Failed" } as never);
    await reconcileTailoredResume(USER_ID, APP_ID, NOW);
    expect(updateMany.mock.calls[0][0]).toEqual({
      where: { userId: USER_ID, applicationId: APP_ID, status: "drafting" },
      data: { status: "failed", error: TAILOR_ERRORS.stuck },
    });
  });
  ```
  In `tests/tracker.test.ts`:
  ```ts
  it("never prunes a job that has a tailored résumé or the user's own words", () => {
    expect(pruneableApplicationsWhere("u1", [AppStatus.Applied])).toEqual({
      userId: "u1", status: { notIn: [AppStatus.Applied] }, manual: false, notes: null, jdText: null, tailoredResume: { is: null },
    });
  });
  ```
  In `tests/user-match.test.ts`, with Feature 4's mocks and corpus (one stale row; `deleteMany` → `{ count: 1 }`):
  ```ts
  it("never prunes a job with a tailored résumé when its posting closes", async () => {
    await matchNewPostingsForUser("u1");
    expect(m.deleteMany.mock.calls[0][0].where).toMatchObject({ tailoredResume: { is: null } });
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/tailored-resume-store.test.ts tests/tracker.test.ts tests/user-match.test.ts`. Expected: FAIL, because the module and export are missing and the prune `where` has no `tailoredResume` clause.
- [ ] **Step 3: Implement.**
  - **`startTailoring`.** `create` with `createdAt: now`. On `P2002` only, run the conditional `updateMany` shown in the test; any other error rethrows.
  - **Writes.** Every write is an `updateMany` whose `where` includes `userId`, `applicationId` and the expected status. That makes each transition atomic.
  - **Saving a draft.** Store it as `draft as unknown as Prisma.InputJsonValue`, as `insightColumns` does.
  - **`saveUserDraft`.** `where.status` is `{ in: ["draft", "ready", "failed"] }`.
  - **`markTailorReady`.** One `$transaction([...])`: the `TailoredResume` update `where status: "rendering"`, with `data { status: "ready", pdfKey, error: null }`, then the `Application` update. It returns whether the first update matched.
  - **`reconcileTailoredResume`.** It reads the row; if the row is `drafting` or `rendering`, it reads `latestJobForTarget`. When `stuckMessage` returns a message, it runs `markTailorFailed(…, message, row.status)` and re-reads the row.
  - **The prune.** In `matchNewPostingsForUser` (`src/lib/user-match.ts`), replace the inline `pruneWhere` object with `pruneableApplicationsWhere(userId, ACTIVE_STATUSES)`. Both the `findMany` and the re-checking `deleteMany` (`{ ...where, id: { in: staleIds } }`) use it.
- [ ] **Step 4: Run the tests and see them pass.**
  Run: `npx vitest run tests/tailored-resume-store.test.ts tests/tracker.test.ts tests/user-match.test.ts tests/scan-cli.characterisation.test.ts`
  Expected:
  - Everything passes except one snapshot: Feature 4's scan characterisation `deleteMany` snapshot.
  - That snapshot's diff adds only `"tailoredResume": { "is": null }` to the `where`. Anything else in the diff is a regression; fix it instead.

  Then update the snapshot and check the types: `npx vitest run tests/scan-cli.characterisation.test.ts -u && npm run typecheck`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/tailored-resume-store.ts src/lib/tracker.ts src/lib/user-match.ts tests/tailored-resume-store.test.ts tests/tracker.test.ts tests/user-match.test.ts tests/__snapshots__/scan-cli.characterisation.test.ts.snap
  git commit -m "feat(resume): tailored résumé state transitions, stuck-job recovery, and keep tailored jobs on prune"
  ```

### Task 8: The `tailor` and `render-cv` worker runs

**Files:**
- Create: `src/lib/tailor-run.ts`, `src/cli/tailor.ts`, `src/cli/render-cv.ts`
- Modify:
  - `package.json`:
    - scripts `"tailor": "tsx src/cli/tailor.ts"` and `"render-cv": "tsx src/cli/render-cv.ts"`
    - bin `"career-ops-tailor": "dist/cli/tailor.js"` and `"career-ops-render-cv": "dist/cli/render-cv.js"`
  - `src/lib/pipeline-commands.ts`: register the two commands. They land here, with their CLIs and npm scripts, because Feature 4's tests require every `PIPELINE_COMMANDS` entry to have both.
- Test: `tests/tailor-run.test.ts` (new), `tests/pipeline-commands.test.ts` (extend)

**Interfaces:**
- Consumes:
  - Task 2: `readTarget`, `TARGETED_COMMANDS`, and the `USER_COMMANDS` filter
  - Task 3: `coerceTailoredCv`, `verifyTailoredCv`, `isDraftStale`, `TAILOR_ERRORS`
  - Task 4: `buildTailorPrompt`, `parseTailoredJson`, `extractReportSection`
  - Task 5: `renderCvHtml`, `paperFormat`
  - Task 6: `generatePdf`, `uploadCvPdf`
  - Task 7: the store
- Produces, in `src/lib/tailor-run.ts`:
  ```ts
  export type RunOutcome = { ok: true } | { ok: false; error: string };
  export interface TailorDeps {
    loadApplication(userId: string, applicationId: string): Promise<OwnedApplication | null>;
    loadCv(userId: string): Promise<CV | null>;
    loadJobDescription(app: OwnedApplication): Promise<string | null>;
    loadReport(userId: string, reportName: string): Promise<string | null>;
    askModel(prompt: string): Promise<string>;
    saveDraft(userId: string, applicationId: string, draft: TailoredCv): Promise<boolean>;
    markFailed(userId: string, applicationId: string, error: string): Promise<void>;
    log(line: string): void;
  }
  export interface RenderDeps {
    loadTailoredResume(userId: string, applicationId: string): Promise<Pick<TailoredResume, "status" | "draft" | "createdAt"> | null>;
    loadCv(userId: string): Promise<CV | null>;
    loadProfile(userId: string): Promise<Profile | null>;
    makePdf(html: string, format: PdfFormat): Promise<Buffer>;
    uploadPdf(userId: string, applicationId: string, pdf: Buffer): Promise<string>;
    markReady(userId: string, applicationId: string, pdfKey: string): Promise<boolean>;
    markFailed(userId: string, applicationId: string, error: string): Promise<void>;
    log(line: string): void;
  }
  export async function runTailor(userId: string, applicationId: string, deps: TailorDeps): Promise<RunOutcome>;
  export async function runRenderCv(userId: string, applicationId: string, deps: RenderDeps): Promise<RunOutcome>;
  ```
- Produces, in `src/lib/pipeline-commands.ts`:
  - `PIPELINE_COMMANDS` gains `"tailor"` and `"render-cv"`, after Feature 4's `"refresh"`.
  - `TARGETED_COMMANDS` gains `satisfies readonly PipelineCommand[]`, so the compiler keeps the two lists in step.
  - `resolveCommandProcess` entries:
    - `tailor`: prod `{ cmd: "node", args: ["dist/cli/tailor.js"] }`; dev `{ cmd: "npm", args: ["run", "tailor"] }`
    - `render-cv`: prod `{ cmd: "node", args: ["dist/cli/render-cv.js"] }`; dev `{ cmd: "npm", args: ["run", "render-cv"] }`

- [ ] **Step 1: Write the failing tests.**
  - `fakeTailorDeps(overrides)` defaults:
    - `loadApplication` returns a scored app (company `"Acme"`, `reportName: "001-acme.md"`)
    - `loadCv` returns `CV_FIXTURE`
    - `loadJobDescription` returns `"We use Python."`
    - `loadReport` returns a report whose section E is `"Lead with billing work"`
    - `askModel` returns `JSON.stringify(REPLY)`
    - `saveDraft` returns `true`
    - the rest are `vi.fn()`
  - `REPLY = VERIFIED` (the Task 3 fixture, as the model would send it). `FENCE` is defined as in Task 4.
  - `fakeRenderDeps` defaults:
    - row `{ status: "rendering", draft: VERIFIED, createdAt: new Date("2026-12-10") }`
    - `makePdf` returns `Buffer.from("%PDF")`
    - `uploadPdf` returns `cvPdfObjectKey(USER_ID, APP_ID)`
    - `markReady` returns `true`
  ```ts
  it("saves a verified draft from a fenced reply", async () => {
    const deps = fakeTailorDeps({ askModel: async () => `${FENCE}json\n${JSON.stringify(REPLY)}\n${FENCE}` });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({ ok: true });
    expect(vi.mocked(deps.saveDraft).mock.calls[0][2].experience.map((e) => e.source)).toEqual([0, 1]);
    expect(deps.markFailed).not.toHaveBeenCalled();
  });
  it("passes section E of the report into the prompt", async () => { /* askModel prompt contains "Lead with billing work" */ });
  it("an invented number never reaches the saved draft", async () => {
    // REPLY line "Cut payment failures by 45%…" → saved line text is the CV line, flags ["reverted:number:45"]
  });
  it("fails cleanly with a plain error on a fenced reply cut off mid-object", async () => {
    const deps = fakeTailorDeps({ askModel: async () => `${FENCE}json\n{"summary":{"text":"Back` });
    expect(await runTailor(USER_ID, APP_ID, deps)).toEqual({ ok: false, error: TAILOR_ERRORS.unreadable });
    expect(deps.markFailed).toHaveBeenCalledWith(USER_ID, APP_ID, TAILOR_ERRORS.unreadable);
    expect(deps.saveDraft).not.toHaveBeenCalled();
  });
  it("fails with a plain error when the AI call throws", async () => { /* → aiFailed */ });
  it("fails before calling the AI when the job description can't be read", async () => { /* → noJobDescription; askModel not called */ });
  it("fails when there is no CV, or no job in it", async () => { /* → noCv; experience [] → noExperience */ });
  it("fails with the generic message when saving throws", async () => { /* saveDraft rejects → markFailed(unknown) */ });

  it("renders, stores under cv/<userId>/<applicationId>.pdf and marks ready", async () => {
    const deps = fakeRenderDeps();
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({ ok: true });
    expect(vi.mocked(deps.makePdf).mock.calls[0][1]).toBe("letter");
    expect(vi.mocked(deps.makePdf).mock.calls[0][0]).toContain("Initech");
    expect(deps.markReady).toHaveBeenCalledWith(USER_ID, APP_ID, `cv/${USER_ID}/${APP_ID}.pdf`);
  });
  it("never renders an unverified number unless the user typed it", async () => {
    // draft line "Cut payment failures by 45%…" with flags [] → html lacks "45%";
    // same text with flags ["yours"] → html contains "45%"
  });
  it("refuses a draft started before the CV changed", async () => {
    const deps = fakeRenderDeps({ loadCv: async () => ({ ...CV_FIXTURE, updatedAt: "2026-12-11T00:00:00.000Z" }) });
    expect(await runRenderCv(USER_ID, APP_ID, deps)).toEqual({ ok: false, error: TAILOR_ERRORS.cvChanged });
    expect(deps.makePdf).not.toHaveBeenCalled();
  });
  it("keeps the draft and reports a plain error when the PDF can't be made", async () => { /* makePdf rejects → markFailed(pdfFailed) */ });
  it("reports a plain error when the PDF can't be stored", async () => { /* uploadPdf rejects → markFailed(saveFailed) */ });
  it("does nothing to a row that isn't waiting for a PDF", async () => {
    // status "draft" → { ok: false, error: noDraft }; markFailed not called
  });
  ```
  Add to `tests/pipeline-commands.test.ts`, setting `NODE_ENV` the way Feature 4's tests there do:
  ```ts
  it("registers tailor and render-cv with the worker", () => {
    expect(isPipelineCommand("tailor") && isPipelineCommand("render-cv")).toBe(true);
  });
  it("runs the compiled tailor and render-cv CLIs in production", () => {
    process.env.NODE_ENV = "production";
    expect(resolveCommandProcess("tailor")).toEqual({ cmd: "node", args: ["dist/cli/tailor.js"] });
    expect(resolveCommandProcess("render-cv")).toEqual({ cmd: "node", args: ["dist/cli/render-cv.js"] });
  });
  ```
  From here on, two existing tests guard the pipeline route, unchanged. Each fails if `USER_COMMANDS` stops leaving out `TARGETED_COMMANDS`:
  - Task 2's "keeps per-job and background commands away from the pipeline route"
  - Feature 4's `expect(USER_COMMANDS).toEqual([...])`

  Feature 4's tests "points every production command at a CLI that `npm run build` compiles" and "has an npm script for every dev command" now cover `tailor` and `render-cv` too.
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/tailor-run.test.ts tests/pipeline-commands.test.ts`. Expected: FAIL, because the module doesn't exist and `tailor` isn't a pipeline command yet.
- [ ] **Step 3: Implement `runTailor`** in this order. `fail(e)` means: `await deps.markFailed(…, e)` (catching and logging its own error), then `return { ok: false, error: e }`.
  1. Load the application → `noApplication`.
  2. Load the CV → `noCv`. An empty `experience` → `noExperience`.
  3. Load the job description → `noJobDescription`.
  4. `sectionE` = `extractReportSection(report, "E")` when `reportName` is set and the report loads, else `""`.
  5. `askModel(buildTailorPrompt(...))`. If it throws → `aiFailed`.
  6. `parseTailoredJson`, then `coerceTailoredCv`. Either failing → `unreadable`. On `unreadable`, first log `AI reply (first 500 chars): …`.
  7. `verifyTailoredCv`, then log `Reworded N lines; put back M`.
  8. `saveDraft`. If it returns false (the row was moved on), log and return `{ ok: false, error: TAILOR_ERRORS.unknown }` without `markFailed`.

  Wrap steps 1–8 so any unexpected throw ends in `fail(unknown)`.
- [ ] **Step 4: Implement `runRenderCv`** in this order:
  1. Load the row. A status other than `rendering` returns `{ ok: false, error: noDraft }` and touches nothing.
  2. A missing or uncoercible `draft` → `fail(noDraft)`.
  3. Load the CV and profile → `noCv` / `noProfile`.
  4. `isDraftStale(cv.updatedAt, row.createdAt)` → `cvChanged`.
  5. `final = verifyTailoredCv(draft, cv)`. This keeps `yours` lines and re-checks everything else. Do not save it back.
  6. `makePdf(renderCvHtml(final, cv, profile), paperFormat(profile.location.country))`. A throw → `pdfFailed`.
  7. `uploadPdf`. A throw → `saveFailed`.
  8. `markReady`. If it returns false, log it and still return `{ ok: true }`: the PDF exists and the row has moved on.
- [ ] **Step 5: Write the CLIs.** Both follow `src/cli/evaluate.ts`:
  - `import "dotenv/config"`, then `loadEnv()`.
  - `userId = await resolveOwnerUserId()`, `applicationId = readTarget(process.argv.slice(2), process.env)`.
  - With no target: `log.error("❌ Needs an application id: --application <id> or CAREER_OPS_TARGET")`, then exit 1.
  - Exit 0 when the outcome is ok, else 1. Close the DB in `finally`.

  `tailor` deps:

  | Dep | Wiring |
  |---|---|
  | `loadApplication` | `getOwnedApplication` |
  | `loadCv` | `getCV` |
  | `loadJobDescription` | `app.jdText` (sliced to `MAX_JD_CHARS`). Else `getPostingJD(app.url)` when `checkJdReadable` says ok. Else launch Chromium once (lazily), `fetchJD`, and if readable `setPostingJD` (ignore its error) and return it. Else return null. Close the browser in `finally`. |
  | `loadReport` | `downloadReport` |
  | `askModel` | `callLLM({ prompt, apiKey, baseURL, model, temperature: 0.2, maxTokens: 6000 })`. The provider comes from `CAREER_OPS_PROVIDER` (default `"nvidia"`) and `CAREER_OPS_MODEL`, resolved as in `evaluate.ts`. |
  | `saveDraft` | `saveTailorDraft` |
  | `markFailed` | `(u, a, e) => markTailorFailed(u, a, e, "drafting")` |
  | `log` | `log.info` |

  `render-cv` deps:

  | Dep | Wiring |
  |---|---|
  | `loadTailoredResume` | `getTailoredResume` |
  | `loadCv` / `loadProfile` | `getCV` / `getProfile` |
  | `makePdf` | `(html, format) => generatePdf({ html, format }).then((r) => r.buffer)` |
  | `uploadPdf` | `uploadCvPdf` |
  | `markReady` | `markTailorReady` |
  | `markFailed` | `(u, a, e) => markTailorFailed(u, a, e, "rendering")` |
  | `log` | `log.info` |

  Then add the `package.json` scripts and bins, and register the commands in `src/lib/pipeline-commands.ts` as listed under Interfaces. Leave the route and `web/lib/pipeline.ts` alone.
- [ ] **Step 6: Run the tests and see them pass.**
  Run: `npx vitest run tests/tailor-run.test.ts tests/pipeline-commands.test.ts tests/jobs.test.ts && npm run typecheck && (cd web && npx tsc --noEmit) && npm run build`
  Expected:
  - PASS.
  - `dist/cli/tailor.js` and `dist/cli/render-cv.js` exist.
  - The web typecheck passes: `UserCommand` and the web `PipelineCommand` still list only the five user commands.
- [ ] **Step 7: Commit.**
  ```bash
  git add src/lib/tailor-run.ts src/cli/tailor.ts src/cli/render-cv.ts src/lib/pipeline-commands.ts package.json tests/tailor-run.test.ts tests/pipeline-commands.test.ts
  git commit -m "feat(resume): tailor and render-cv worker runs that fail with plain errors"
  ```

### Task 9: The tailored-resume API

**Files:**
- Create:
  - `web/lib/tailored-resume.ts` (pure; type-only Prisma imports)
  - `web/app/api/applications/[id]/tailored-resume/route.ts` (GET, POST, PUT)
  - `web/app/api/applications/[id]/tailored-resume/pdf/route.ts` (GET)
- Test: `tests/tailored-resume-view.test.ts` (new)

**Interfaces:**
- Consumes:
  - Task 2: `isUuid`, `enqueueJob` (with `"tailor"` and `"render-cv"`, registered in Task 8)
  - Task 3: `resolveSource`, `coerceTailoredCv`, `mergeUserEdits`, `isDraftStale`, `TAILOR_ERRORS`, `TailoredCv`, `TailorStatus`
  - Task 6: `cvPdfObjectKey`, `openCvPdf`
  - Task 7: the store
  - also `getCV`, `rateLimitCooldown`, `requireUserId`, `slugify`
- Produces, in `web/lib/tailored-resume.ts`:
  ```ts
  export type TailorViewStatus = TailorStatus | "none";
  export interface TailoredResumeView {
    status: TailorViewStatus;
    error: string | null;
    draft: TailoredCv | null;
    /** CV text for every `source` path in the draft. */
    originals: Record<string, string>;
    /** Header for each draft entry, copied from the CV. */
    jobs: Array<{ source: number; company: string; role: string; period: string }>;
    hasPdf: boolean;
    cvChanged: boolean;
  }
  export function buildTailoredView(
    row: Pick<TailoredResume, "status" | "draft" | "error" | "pdfKey" | "createdAt"> | null,
    cv: CV | null,
  ): TailoredResumeView;
  export function tailorPreconditions(app: { score: string; scoreNumeric: number | null }, cv: CV | null): string | null;
  export function cvPdfFilename(company: string): string; // "resume-acme-corp.pdf"; "resume.pdf" when the slug is empty
  ```

- [ ] **Step 1: Write the failing tests.** `row(overrides)` returns `{ status: "draft", draft: VERIFIED, error: null, pdfKey: null, createdAt: new Date("2026-12-10"), ...overrides }`.
  ```ts
  it("shows status none when nothing has been tailored", () => {
    expect(buildTailoredView(null, CV_FIXTURE)).toEqual({ status: "none", error: null, draft: null, originals: {}, jobs: [], hasPdf: false, cvChanged: false });
  });
  it("lists the CV text for each source and each job's header from the CV", () => {
    const v = buildTailoredView(row({ draft: VERIFIED }), CV_FIXTURE);
    expect(v.originals["experience[0].highlights[1]"]).toBe(CV_FIXTURE.experience[0].highlights[1]);
    expect(v.jobs[0]).toEqual({ source: 0, company: "Initech", role: "Senior Software Engineer", period: "2021 – Present" });
  });
  it("says the CV changed when it was saved after the draft started", () => {
    expect(buildTailoredView(row({ createdAt: new Date("2026-11-30") }), CV_FIXTURE).cvChanged).toBe(true);
    expect(buildTailoredView(row({ createdAt: new Date("2026-12-02") }), CV_FIXTURE).cvChanged).toBe(false);
  });
  it("has a PDF once a key is stored", () => { expect(buildTailoredView(row({ pdfKey: "cv/u/a.pdf" }), CV_FIXTURE).hasPdf).toBe(true); });
  it("only tailors scored jobs for users with a CV that has a job in it", () => {
    expect(tailorPreconditions({ score: "N/A", scoreNumeric: null }, CV_FIXTURE)).toBe(TAILOR_ERRORS.notScored);
    expect(tailorPreconditions({ score: "4.2/5", scoreNumeric: null }, null)).toBe(TAILOR_ERRORS.noCv);
    expect(tailorPreconditions({ score: "N/A", scoreNumeric: 4.2 }, { ...CV_FIXTURE, experience: [] })).toBe(TAILOR_ERRORS.noExperience);
    expect(tailorPreconditions({ score: "4.2/5", scoreNumeric: 4.2 }, CV_FIXTURE)).toBeNull();
  });
  it("names the download after the company", () => {
    expect(cvPdfFilename("Acme Corp")).toBe("resume-acme-corp.pdf");
    expect(cvPdfFilename("")).toBe("resume.pdf");
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/tailored-resume-view.test.ts`. Expected: FAIL, because the module doesn't exist.
- [ ] **Step 3: Implement `web/lib/tailored-resume.ts`.**
  - "Scored" means `scoreNumeric !== null` or `score` matches `/^\d+(\.\d+)?\/5$/`.
  - `cvChanged = isDraftStale(cv?.updatedAt, row.createdAt)`.
  - The draft goes through `coerceTailoredCv`.
- [ ] **Step 4: Write the routes.** Each handler follows `web/app/api/reports/[num]/route.ts`:
  - `requireUserId()`, then 401 `{ error: "Unauthorized" }` when there's no user.
  - `const { id } = await params` (a Promise in Next 15), then 404 when `!isUuid(id)` or `getOwnedApplication(userId, id)` is null.
  - Every error body is `{ error: string }`. Every success body is a `TailoredResumeView` from `buildTailoredView(row, cv)`.

  | Method | Order of checks | Success |
  |---|---|---|
  | `POST …/tailored-resume` | rate limit `tailor:${userId}` 10 000 ms → 429 with `Retry-After`; `tailorPreconditions(app, await getCV(userId))` → 422; `startTailoring` busy → 409 `busy`; `enqueueJob(userId, "tailor", id)` throws → `markTailorFailed(…, startFailed, "drafting")`, then 500 `startFailed` | 202 |
  | `GET …/tailored-resume` | `reconcileTailoredResume(userId, id)` | 200 |
  | `PUT …/tailored-resume` | body `{ draft: unknown, approve?: unknown }` with `approve = body.approve === true`; no row, no draft, or status not in `draft`/`ready`/`failed` → 409 `cantEdit`; no CV → 422 `noCv`; `mergeUserEdits(...)` not ok → 400 with its error; if approving, `isDraftStale` → 409 `cvChanged` and rate limit → 429; `saveUserDraft` busy → 409 `cantEdit`; if approving, `enqueueJob(userId, "render-cv", id)`, and if that throws → `markTailorFailed(…, startFailed, "rendering")`, then 500 | 200 |
  | `GET …/tailored-resume/pdf` | the row's `pdfKey` must equal `cvPdfObjectKey(userId, id)`, else 404 `{ error: "No PDF yet" }`; `openCvPdf(key)` null → 404 the same | `new Response(stream, { headers: { "Content-Type": "application/pdf", "Content-Disposition": \`attachment; filename="${cvPdfFilename(app.company)}"\`, "Cache-Control": "private, no-store", ...(size ? { "Content-Length": String(size) } : {}) } })` |

  Wrap each handler in `try/catch`, returning 500 `{ error: TAILOR_ERRORS.unknown }`. `export const runtime = "nodejs"; export const dynamic = "force-dynamic";`
- [ ] **Step 5: Run the tests and typecheck.** Run: `npx vitest run tests/tailored-resume-view.test.ts && (cd web && npm run lint && npx tsc --noEmit)`. Expected: PASS, exit 0.
- [ ] **Step 6: Commit.**
  ```bash
  git add web/lib/tailored-resume.ts "web/app/api/applications/[id]/tailored-resume" tests/tailored-resume-view.test.ts
  git commit -m "feat(resume): tailored-resume API with ownership checks and PDF download"
  ```

### Task 10: The review UI

**Files:**
- Create: `web/components/tailored-resume-modal.tsx`, `web/components/tailored-line.tsx`
- Modify:
  - `web/lib/tailored-resume.ts` (UI helpers)
  - `web/lib/types.ts` (`Application`)
  - `web/lib/tracker.ts` (`readApplications`)
  - `web/components/dashboard.tsx` (detail row button, row download icon, modal)
- Test: `tests/tailored-resume-view.test.ts`

**Interfaces:**
- Consumes: `TailoredResumeView` (Task 9); `describeFlag`, `Line`, `TailoredCv` (Task 3); `Modal`, `Button`, `Spinner`, `useToast`.
- Produces, in `web/lib/tailored-resume.ts`:
  - `export const TAILOR_POLL_MS = 3000;`
  - `export type LineAt = { kind: "summary" } | { kind: "highlight"; entry: number; index: number };`. `entry` is the index in `draft.experience`, not a CV index.
  - `export function setLineText(draft: TailoredCv, at: LineAt, text: string): TailoredCv` (immutable)
  - `export function shouldPoll(status: TailorViewStatus): boolean`. True only for `drafting` and `rendering`.
  - `export function tailorButtonLabel(status: string | null): string`
- Produces, in `web/lib/types.ts`: `Application.tailorStatus: string | null` and `Application.tailoredPdf: boolean`. `tailoredPdf` is `pdfKey !== null`. The row's download icon uses it, not the legacy `hasPdf`, which old CLI rows also set.
- Produces, as components:
  - `TailoredResumeModal({ applicationId, title, onClose }: { applicationId: string | null; title?: string; onClose: (changed: boolean) => void })`
  - `TailoredLine({ original, line, disabled, onSave }: { original: string; line: Line; disabled: boolean; onSave: (text: string) => Promise<void> })`

- [ ] **Step 1: Write the failing tests:**
  ```ts
  it("replaces one line's text without touching the rest", () => {
    const next = setLineText(VERIFIED, { kind: "highlight", entry: 1, index: 0 }, "New text");
    expect(next.experience[1].highlights[0].text).toBe("New text");
    expect(VERIFIED.experience[1].highlights[0].text).not.toBe("New text");
    expect(setLineText(VERIFIED, { kind: "summary" }, "S").summary.text).toBe("S");
  });
  it("polls only while a draft or PDF is being made", () => {
    expect(["drafting", "rendering", "draft", "ready", "failed", "none"].map((s) => shouldPoll(s as TailorViewStatus)))
      .toEqual([true, true, false, false, false, false]);
  });
  it("labels the button by state", () => {
    expect(tailorButtonLabel(null)).toBe("Tailor my résumé");
    expect(tailorButtonLabel("drafting")).toBe("Tailoring your résumé…");
    expect(tailorButtonLabel("rendering")).toBe("Making your PDF…");
    expect(["draft", "ready", "failed"].map(tailorButtonLabel)).toEqual(Array(3).fill("Review tailored résumé"));
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/tailored-resume-view.test.ts`. Expected: FAIL, because the helpers are missing.
- [ ] **Step 3: Implement the helpers,** then the list fields: `readApplications` adds `include: { tailoredResume: { select: { status: true, pdfKey: true } } }` and maps `tailorStatus` and `tailoredPdf`.
- [ ] **Step 4: Build `TailoredLine`.**
  - **Layout:** two columns on `md` and up, stacked below. Left: the label "Your CV" over `original`, muted. Right: the label "Tailored" over `line.text`, with one badge per flag that `describeFlag` names. Badge colours: "Reworded" neutral, "Your words" blue, "Put back: …" amber.
  - **"Revert":** shown only when `line.text !== original`; calls `onSave(original)`.
  - **"Edit":** opens an inline `<textarea maxLength={500}>` with "Save" and "Cancel"; Save calls `onSave(text)`.
  - **While saving:** both buttons are disabled.
- [ ] **Step 5: Build `TailoredResumeModal`** on the existing `Modal` (`className="max-w-5xl"`, subtitle "Tailored résumé").
  - **Fetching:** fetch `GET` when `applicationId` is set. While `shouldPoll(view.status)`, re-fetch every `TAILOR_POLL_MS` with `setTimeout`. Skip a tick when `document.visibilityState === "hidden"`. Stop when the modal closes.
  - **Saving lines:** a line save sends `PUT { draft: setLineText(view.draft, at, text), approve: false }` and replaces `view` with the response.
  - **"Approve and make PDF":** sends `PUT { draft: view.draft, approve: true }`.
  - **"Tailor again":** `window.confirm("This replaces the current draft, including your edits. Continue?")`, then `POST`.
  - **Errors:** a failed request shows `toast.error("Couldn't save", data.error)`.
  - **Closing:** call `onClose(changed)`. `changed` is true after any successful POST or PUT, or once the status is seen as `ready`.

  | Status | Body | Footer |
  |---|---|---|
  | `drafting` | Spinner. "Tailoring your résumé…" and "We're picking and rewording lines from your CV to fit this job. It usually takes about a minute. You can close this window; it keeps going." | — |
  | `draft` | "Check each line. The right side goes in your PDF; the left side is the line from your CV it came from." Then the list. | "Approve and make PDF", "Tailor again", and "Download last PDF" if `hasPdf` |
  | `rendering` | The list, read-only, with a spinner and "Making your PDF…" | — |
  | `ready` | "Your PDF is ready." Then the list (still editable). | "Download PDF" (`<a href="/api/applications/{id}/tailored-resume/pdf">`), "Tailor again" |
  | `failed` | `view.error` in red. Then the list if `draft`. | with a draft: "Approve and make PDF"; without: "Try again" (POST) |
  | `none` | "We'll pick and reword lines from your CV to fit this job. Nothing new gets added." | "Tailor my résumé" (POST) |

  The list has three parts:
  1. **"Summary":** one `TailoredLine`.
  2. **One block per job:** the header "{role} · {company} · {period}" from `view.jobs`, the caption "From your CV", then its lines.
  3. **"Skills":** the skills as chips, with the caption "Only skills already in your CV."

  When `view.cvChanged`, show the banner "You've changed your CV since this draft was made. Tailor again to use your latest CV." and disable "Approve and make PDF".
- [ ] **Step 6: Wire it into `dashboard.tsx`.**
  - **State:** `openTailor: { num: string; title: string } | null`.
  - **Handler:** add `onTailor: (app: Application) => void` to `RowHandlers`. When `app.tailorStatus === null`, `POST` first, with the button disabled while the request is in flight. A 409 means a job is already running: open the modal anyway, which shows its progress. On any other non-OK response, `toast.error("Couldn't start tailoring", data.error)` and stop. Then open the modal.
  - **Detail row:** under `<ApplicationInsights>`, when `app.score !== null`, an outline small `Button` labelled `tailorButtonLabel(app.tailorStatus)`.
  - **Row actions:** when `app.tailoredPdf`, a `Download` icon link to `/api/applications/${app.num}/tailored-resume/pdf` with `title="Download tailored résumé (PDF)"`, styled like the job-posting link.
  - **Modal:** render `<TailoredResumeModal>` beside `<ReportModal>`. Its `onClose` clears the state, and when `changed` is true also calls `load({ background: true })` and `refreshMetrics()`, so the download icon and the "With PDF" count update.
- [ ] **Step 7: Run the tests and checks.** Run: `npx vitest run tests/tailored-resume-view.test.ts && (cd web && npm run lint && npx tsc --noEmit)`. Expected: PASS, exit 0.
- [ ] **Step 8: Commit.**
  ```bash
  git add web/components/tailored-resume-modal.tsx web/components/tailored-line.tsx web/components/dashboard.tsx web/lib/tailored-resume.ts web/lib/types.ts web/lib/tracker.ts tests/tailored-resume-view.test.ts
  git commit -m "feat(resume): line-by-line review with revert, edit and approve-to-PDF"
  ```

### Task 11: Check the "done when" list end to end

**Files:** none, unless a check fails.

- [ ] **Step 1: Run every check.** Run: `npm run format:check && npm run lint && npm run typecheck && npm run test && (cd web && npm run lint && npx tsc --noEmit)`. Expected: exit 0.
- [ ] **Step 2: Render a PDF locally without an AI call.** Use the isolated test database and a test user with a CV and profile, as in the local end-to-end notes; never the real database.
  1. Insert a `TailoredResume` row for one of that user's applications, with `status = 'rendering'`, `createdAt = now()` and `draft` set to a verified draft.
  2. Run `CAREER_OPS_USER_ID=<user> CAREER_OPS_TARGET=<app> npm run render-cv`.

  Expected:
  - exit 0
  - an object at `cv/<user>/<app>.pdf` in local MinIO
  - the row is `ready` with that `pdfKey`
  - `Application.pdf = '✅'`
  - `GET /api/metrics` shows `withPdf` one higher
- [ ] **Step 3: Click through the UI** as the test user, signed in with a minted session cookie.
  1. Open a scored job; "Tailor my résumé" shows on the detail row.
  2. With the user's OK for one real AI call, press it and wait for the draft. Otherwise seed a `draft` row as in Step 2 and open the review.
  3. Revert one line and edit another; the edited line shows "Your words".
  4. Press "Approve and make PDF"; the review reaches "Your PDF is ready."
  5. Download the PDF; it opens. The row shows the download icon.
  6. Start a scan while a tailor job is queued; the scan starts normally.
  7. Post to the pipeline route directly with the same cookie: `curl -s -w ' %{http_code}\n' -X POST -b "$COOKIE" http://localhost:3000/api/pipeline/<name>`, once each for `tailor`, `render-cv` and `refresh`. Each prints `{"error":"Invalid pipeline command: <name>"} 400`, and no job row is added.
- [ ] **Step 4: Commit any fixes** with a message that names what broke. If nothing changed, there is nothing to commit.

---

## Self-review

- **Spec coverage:**

  | Design item | Task |
  |---|---|
  | "Tailor my résumé" on any scored job | 9, 10 |
  | review screen beside originals, rewritten lines marked, unverifiable lines put back with a reason | 3, 10 |
  | revert, edit and "your words" | 3, 10 |
  | "Approve and make PDF", downloadable from the job's row | 8–10 |
  | `tailor` inputs (CV, job description, section E) | 4, 8 |
  | the `TailoredCv` shape; select, reorder, reword but add no facts | 3, 4 |
  | every `verifyTailoredCv` rule | 3 |
  | `render-cv`, `renderCvHtml`, `generatePdf` with HTML, the key, `Application.pdf = "✅"` | 5, 6, 8 |
  | the four routes | 9 |
  | no blocking of scan and score runs; one tailor job per job | 2, 7 |
  | per-job commands stay out of the pipeline route (Feature 4's guard kept) | 2, 8, 11 |
  | the "done when" list | 8, 11 |
  | the PDF-coverage metric counts the PDF (`withPdf` counts `pdf` containing ✅; no change to `metrics-db.ts`) | 7, 11 |

- **Step scan:** every code step names its file, signature and fixed values. Bodies are given only where the tests don't determine them: the term and number detectors (Task 3), the reply parser (Task 4), section removal and the contact row (Task 5), and the run order (Task 8). Modal styling is left to the existing dashboard components; it changes no behaviour.
- **Types:** `TailoredCv`, `Line`, `TailorStatus`, `TAILOR_ERRORS`, `OwnedApplication`, `TailoredResumeView` and `RunOutcome` are each defined once and used with the same names in later tasks. `enqueueJob(userId, command, target?)` and `latestJobForTarget(userId, target)` match between Tasks 2, 7 and 9. `TARGETED_COMMANDS` is defined in Task 2 and tied to `PipelineCommand` with `satisfies` in Task 8, once both commands are registered. `UserCommand = Exclude<PipelineCommand, BackgroundCommand | TargetedCommand>` keeps the web's `PipelineCommand` alias at the five user commands. The shared fixtures (`CV_FIXTURE`, `PROFILE_FIXTURE`, `VERIFIED`, `line`, `USER_ID`, `APP_ID`) are defined once, in Task 3.
- **Fit with Feature 4,** which lands first. Checked against `2026-12-22-04-in-app-alerts.md`, Tasks 1–6 and its "Coordination with Feature 5":
  - **Its test files are extended, never created.** Task 2 extends `tests/pipeline-commands.test.ts`, `tests/jobs.test.ts` and `tests/background-refresh.test.ts`; Task 7 extends `tests/user-match.test.ts`; Task 8 extends `tests/pipeline-commands.test.ts` again.
  - **Feature 4 assertions this plan changes on purpose:**
    - the `latestActiveJobForUser` filter (`notIn` becomes `["refresh", "tailor", "render-cv"]`)
    - `refreshCandidateWhere().jobs` (gains `command: { notIn: ["tailor", "render-cv"] }`)
    - the scan characterisation `deleteMany` snapshot (gains `tailoredResume: { is: null }`)
  - **Feature 4 assertions this plan must not break:**
    - `USER_COMMANDS` toEqual the five user commands. Kept, because the filter leaves out both lists.
    - `startUserJob`'s insert has no `target` key. Kept, because `enqueueJob` adds `target` only when given.
    - Cancelling and claim order touch `BACKGROUND_COMMANDS` only.
    - Every `PIPELINE_COMMANDS` entry has a CLI and an npm script. Kept, because registration waits for Task 8.
  - **The route keeps Feature 4's `isUserCommand` guard.** No task edits `web/app/api/pipeline/[command]/route.ts` or `web/lib/pipeline.ts`.
  - **The prune lives in `matchNewPostingsForUser` (`src/lib/user-match.ts`).** Task 7 edits it there, and no task touches `src/cli/scan.ts`.
- **Review Focus:** each of the six items has a named test in its owning task (Tasks 2, 3, 5, 7, 8 and 9), plus Task 11's manual route check for item 6.
- **Proportion:** this plan is long for one feature because the request fixes exact copy: the prompt, the error strings, the lexicon, and a named test for each truth rule. Function bodies are limited to the algorithms listed under "Step scan".
