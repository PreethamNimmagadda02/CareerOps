# Score First, Reports After Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the first job scores about 10 seconds after the click and score about 300 jobs in under 5 minutes, by asking the AI for a short answer per job and writing the long report afterwards.

**Architecture:** A scoring run sends a short prompt, 40 at once, through a small queue that handles refusals and calls that never finish, and saves each score with the description it came from. Two new worker commands write reports: `report` for the job a user opened, and `reports` in the background for the best jobs. The dashboard asks every 2 seconds for newly scored rows and keeps the list still while it is in use.

**Tech Stack:** TypeScript (Node 20, ESM), Next.js 15 and React 19 in `web/`, Prisma and Postgres, the OpenAI client 6 against NVIDIA, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-score-first-design.md`

## Global Constraints

- Branch `perf/instant-scores`. Don't push, open a pull request, merge or deploy without the owner's word.
- Task 2 is a gate. If the short answers don't pass it, stop there and give the owner the numbers.
- No new dependencies. One database migration, in Task 4.
- The formula in `src/lib/scoring.ts` doesn't change, and neither does the AI model or anything in the scan.
- Values from the spec: 40 answers at once; 30 seconds per answer, three tries; 5 seconds' wait after a refusal that names none; give up after 2 minutes without one answer; reports 12 at once, 50 per `reports` run and 10 per refresh; 50 jobs scored per refresh; three reports per user queued or running; idle worker looks every 500 ms; list asks every 2 seconds and numbers every 10; worker woken at most once a minute.
- Pages are still read at most 12 at once. The worker has one processor, so this doesn't follow the 40.
- Copy, exactly: "Writing your full report. This usually takes under a minute." / "You can close this window: it will be here when you come back." / "We couldn't write this report." / "Try again" / "Three reports are already being written. Try again in a moment." / "Show 12 new scores in order".
- Logs hold ids, counts and times only: never a CV, a description or what the AI wrote.
- `src/lib` imports use `.js` endings; `web/lib` imports of `src/lib` have none.
- AI calls made while building use made-up candidates only, and stop unless `resolveEvaluateProvider()` gives an address on `nvidia.com`.
- Tests: `npx vitest run <file>`; the whole suite in shards, `npx vitest run --shard=1/3` (2/3, 3/3) at the same time. Never a bare `npm run test:e2e`: live tests need a throwaway database in `DATABASE_URL`.
- Each task ends with its tests, `npm run typecheck`, `(cd web && npx tsc --noEmit)`, `npx eslint .`, `npm run format:check`, then a commit ending `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Never stage `.vscode/mcp.json`.

## Review Focus

1. **The AI service's daily quota is spent** and it says "come back tomorrow": the run fails at once with a clear count, instead of 300 jobs each waiting out their tries. (Task 3)
2. **The browser can't start, or crashes, while other jobs are being scored:** their scores stay, and the unread jobs count as errors to try again, not as "paste the description". (Task 5)
3. **A job is scored again while its report is being written:** the report about the old score isn't saved. (Task 6)
4. **The user edits their profile or applies between the score and the report:** the report shows the score on the row, not one worked out anew. (Task 6)
5. **On a phone, the finger lifts after a scroll:** rows stay put until the user taps outside the list. (Task 9)

## File map

| File                                                                                               | Change                                                      |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `src/lib/prompt.ts`                                                                                | Two prompts from shared parts; `buildPrompt` goes in Task 4 |
| `src/lib/llm.ts`, `src/lib/ask-many.ts` (new)                                                      | One-try calls with a time limit; the queue of 40            |
| `prisma/schema.prisma`, `prisma/migrations/20261231000000_scored_text/`                            | `Application.scoredText`                                    |
| `src/lib/tracker.ts`                                                                               | `saveScore`, `saveReport` replace `updateTracker`           |
| `src/lib/evaluate-run.ts`, `src/lib/job-description.ts`                                            | Short answers, order of a run, browser only when needed     |
| `src/lib/report-run.ts`, `src/lib/report-text.ts`, `src/cli/report.ts`, `src/cli/reports.ts` (new) | Writing reports                                             |
| `src/lib/pipeline-commands.ts`, `src/lib/jobs.ts`, `src/worker/index.ts`                           | Two commands, one slot kept free, faster pick-up            |
| `src/lib/background-refresh.ts`, `web/components/alerts-switch.tsx`                                | 50 per refresh, 10 reports                                  |
| `web/lib/report-view.ts`, `web/app/api/applications/[id]/report/route.ts` (new)                    | One job's report, by application id                         |
| `web/lib/follow-report.ts` (new), `web/components/report-modal.tsx`                                | The window that waits for a report                          |
| `web/lib/live-scores.ts`, `web/lib/use-in-list.ts` (new), `web/components/dashboard.tsx`           | New scores as they are saved; the list that holds still     |
| `web/lib/tracker.ts`, `web/app/api/applications/route.ts`, `web/lib/page-data.ts`                  | `scoredSince` and `asOf`                                    |
| `web/lib/wake-worker.ts` (new)                                                                     | Starting the worker on a visit                              |
| `web/lib/reports.ts`, `web/app/api/reports/[num]/route.ts`                                         | Removed                                                     |

---

### Task 1: The two prompts

**Files:**

- Modify: `src/lib/prompt.ts`
- Test: `tests/prompt.test.ts`

**Interfaces:**

- Produces:
  - `interface JobPrompt` — today's `buildPrompt` options, named
  - `buildScorePrompt(job: JobPrompt): string`
  - `interface GivenScore { inputs: ScoreInputs; result: JobScore; facts: EligibilityFacts | null }`
  - `buildReportPrompt(job: JobPrompt, given: GivenScore): string`
- `buildPrompt(job: JobPrompt)` stays, word for word the same, until Task 4: Task 2 measures against it.

- [ ]

- [ ] **Step 1: Write the failing tests**

```ts
const JOB = {
  cv: "CV TEXT",
  profileYml: "PROFILE TEXT",
  jdText: "JD TEXT",
  company: "Acme",
  role: "Engineer",
  jobLocation: "Pune",
  candidateCountry: "IN",
  candidateCurrency: "INR",
  candidateYears: 6.4,
};
const headings = (prompt: string) =>
  prompt.match(/^## [A-F]\) .+|^## (?:ELIGIBILITY|SCORE BREAKDOWN)$/gm);

describe("buildScorePrompt", () => {
  const prompt = buildScorePrompt(JOB);
  it("asks for the parts a score is read from, and no others", () =>
    expect(headings(prompt)).toEqual([
      "## A) ROLE SUMMARY",
      "## B) CV MATCH",
      "## D) COMPENSATION",
      "## ELIGIBILITY",
      "## SCORE BREAKDOWN",
    ]));
  it("gives the same candidate, job and rating rules as the full report", () => {
    const full = buildPrompt(JOB);
    const from = (text: string, mark: string) => text.slice(text.indexOf(mark));
    expect(prompt.slice(0, prompt.indexOf("## A)"))).toBe(full.slice(0, full.indexOf("## A)")));
    expect(from(prompt, "- Level Match, the scope")).toBe(from(full, "- Level Match, the scope"));
    expect(from(prompt, "## ELIGIBILITY").split("## SCORE")[0]).toBe(
      from(full, "## ELIGIBILITY").split("## SCORE")[0],
    );
  });
});

describe("buildReportPrompt", () => {
  const inputs = {
    skills: { score: 4, reason: "Go and Postgres" },
    level: { score: 5 },
    role: null,
    location: null,
    yearsAsked: 5,
    pay: { low: 3e6, high: 4e6, currency: "INR", posted: false },
    why: "Strong on APIs; no Rust.",
  };
  const result = scoreJob(inputs, STANDING); // as in tests/scoring.test.ts
  const prompt = buildReportPrompt(JOB, { inputs, result, facts: null });
  it("asks for A to F only, and not for a rating", () => {
    expect(headings(prompt)?.map((h) => h[3])).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(prompt).toContain("Don't rate the job again");
  });
  it("tells it what was found when the job was scored", () => {
    for (const text of [
      "Skills Match: 4/5 — Go and Postgres",
      "Strong on APIs; no Rust.",
      result.recommendation!.replaceAll("_", " "),
      "INR",
    ])
      expect(prompt).toContain(text);
  });
});
```

- [ ]

- [ ] **Step 2: Run `npx vitest run tests/prompt.test.ts`.** Expected: FAIL, `buildScorePrompt` is not exported.

- [ ]

- [ ] **Step 3: Implement both.** Split today's text into constants used by all three builders: the opening (candidate and job), sections A to F, the ELIGIBILITY rules, the SCORE BREAKDOWN rules. "Skills Match, from the table in section B" becomes "from section B" in the short prompt only. The short prompt's own sections are:

```text
## A) ROLE SUMMARY
| Field | Value |
|---|---|
| Kind of work | the job's own field in two to four words, such as "Brand design", "Backend engineering" or "Financial control" |
| Remote | remote, hybrid or on-site, in under ten words |
| TL;DR | one sentence |

## B) CV MATCH
The posting's required skills, at most eight, on one line each and nothing else on the line:
<skill>: Strong | Partial | Gap
**Gaps**: at most three hard blockers, each in under ten words.

## D) COMPENSATION
<today's PAY: instruction, unchanged>
```

The report prompt puts a "## WHAT WAS FOUND WHEN THE JOB WAS SCORED" block after the job: each rating with its reason, the verdict and why, the yearly pay when known, and `describeEligibilityFacts(facts)`. It ends: "These are settled. Don't rate the job again, and don't contradict them."

- [ ]

- [ ] **Step 4: Prove the parsers read it.** Add to `tests/prompt.test.ts` a sample short answer in this form; `parseEvaluation` gives its kind of work, summary, remote and gaps, `parseEligibility` six facts, `readScoreInputs` four ratings, the pay and `why`. The same answer cut off before `## SCORE BREAKDOWN`, and `""`, both give `scoreJob(...).score === null`.

- [ ]

- [ ] **Step 5: Run the tests.** Expected: PASS, the existing `buildPrompt` tests unchanged.

- [ ] **Step 6: Commit** `feat(score): a short prompt for the score and one for the report`.

---

### Task 2: Check the scores (gate)

**Files:**

- Create, outside the repository: `score-check.mts` in the session's scratch folder, from `bench2.mts` there
- Modify: `src/lib/prompt.ts` (`buildScorePrompt` only), the design's "Checking the scores" section

**Interfaces:**

- Consumes: `buildPrompt`, `buildScorePrompt`.
- Produces: the final wording of `buildScorePrompt`; the calls a minute the service kept up, and whether it refused any, for Task 3.

- [ ]

- [ ] **Step 1: Write the script.** Four made-up people with a CV, profile, places and target pay each: a backend engineer in Bengaluru, a nurse in Manchester, a financial controller in Berlin, a brand designer in São Paulo. For each, 100 open postings with a stored description from the local database: 60 with a title in their field and 40 from neighbouring fields, picked by `md5(url)`, at most two per employer. Everything goes through the real `parseEligibility`, `readScoreInputs`, `standingOn` and `scoreJob`. Results are appended to a file per call, so a stopped run goes on where it was and new wording repeats only the short answers.

- [ ]

- [ ] **Step 2: Write two full reports per pair** with `buildPrompt`, 40 at once, in the background (800 calls). Note refusals, `retry-after` and calls a minute.

- [ ]

- [ ] **Step 3: Ask for the short answers** for the first 50 pairs of each person, and print per person and in total: average difference, same verdict, average change of each rating, facts that differ, and the pairs where both reports say apply and the short answer says "Skip".

- [ ]

- [ ] **Step 4: Tune on those 200 pairs,** at most five rounds, one change of wording at a time. The known lean is a skills rating 0.24 to 0.33 too low.

- [ ]

- [ ] **Step 5: Confirm once on the other 200 pairs.** Pass, with F the share of pairs where the two reports agree on the verdict and S the average share where the short answer agrees with each of them:
  - S is at least F minus 5 points;
  - the average score differs from the reports' by at most 0.1;
  - no pair has two reports saying "Apply now" or "Apply with tweaks" and a short answer saying "Skip".

- [ ]

- [ ] **Step 6: If any of the three fails, stop.** Give the owner the table and wait. Otherwise write the results into the design, run `npx vitest run tests/prompt.test.ts` and commit `feat(score): tune the short prompt against full reports`.

---

### Task 3: Many calls at once

**Files:**

- Create: `src/lib/ask-many.ts`, `tests/ask-many.test.ts`
- Modify: `src/lib/llm.ts`
- Test: `tests/llm-retry.test.ts`

**Interfaces:**

- Produces:
  - `callLLM` option `onceWithinMs?: number`: one try, and the whole answer must be here by then. Without it nothing changes.
  - `refusal(err: unknown): { waitMs: number | null } | null` — status 429 only
  - `worthAnotherTry(err: unknown): boolean` — a timeout, a dropped connection, 408, 409, 5xx
  - `class NoAnswers extends Error`
  - `askMany(opts: AskManyOptions): Ask`, where `type Ask = (prompt: string, usable: (answer: string) => boolean) => Promise<string>` and `AskManyOptions = { send: (prompt: string) => Promise<string>; atOnce: number; tries?: number; refusedWaitMs?: number; giveUpMs?: number; perMinute?: number }`, defaults 3, 5_000, 120_000 and none

- [ ]

- [ ] **Step 1: Write the failing tests** with fake timers and a scripted `send`. Test names and what each asserts:

| Test                                                                  | Asserts                                                                                                             |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| never has more than `atOnce` calls going                              | highest count is 40 for 100 prompts                                                                                 |
| asks again after a timeout, three tries in all                        | `send` called 3 times, then rejects with that error                                                                 |
| asks again when the answer isn't usable                               | `""` then a good answer resolves; three bad ones reject                                                             |
| doesn't repeat a request that can't succeed                           | a 401 rejects after one call                                                                                        |
| waits as told after a refusal, and goes on with half as many          | `waitMs: 20_000`: no call for 20 s, then at most 20 at once                                                         |
| waits 5 seconds when the refusal doesn't say                          | next call at 5,000 ms                                                                                               |
| halves once for refusals of calls sent together                       | 40 refusals at once leave 20, not 1                                                                                 |
| a refusal costs no try                                                | four refusals, then an answer: resolves                                                                             |
| gives up after 2 minutes without one answer                           | every open ask rejects with `NoAnswers`; an answer meanwhile restarts the 2 minutes                                 |
| **fails at once when told to wait longer than that** (Review Focus 1) | `waitMs: 86_400_000`: all 300 asks reject with `NoAnswers`, no further calls; an ask made later rejects at once too |

- [ ]

- [ ] **Step 2: Add to `tests/llm-retry.test.ts`,** against its local server: with `onceWithinMs: 100` a server that sends headers and then nothing rejects in under 400 ms and `worthAnotherTry` is true for it; a 429 is asked once and `refusal` gives `{ waitMs: 7000 }` for `Retry-After: 7`, also as a date, and `{ waitMs: null }` without the header.

- [ ]

- [ ] **Step 3: Run both files.** Expected: FAIL, module and option missing.

- [ ]

- [ ] **Step 4: Implement.** In `callLLM`, `onceWithinMs` sets `maxRetries: 0` and passes `signal: AbortSignal.timeout(onceWithinMs)`: the client's own timeout stops counting once headers arrive. `askMany` holds one queue, the number going, the time until which it is paused, the limit, and the time of the last answer. A refusal halves the limit (never under 1) only when its call was sent after the last halving.

- [ ]

- [ ] **Step 5: `perMinute`.** Build and test it (starts are spread evenly over the minute) only if Task 2 met a per-minute limit. Otherwise remove it from `AskManyOptions`.

- [ ]

- [ ] **Step 6: Run the tests.** Expected: PASS, the four existing `callLLM` retry tests unchanged.

- [ ] **Step 7: Commit** `feat(ai): ask for many short answers at once and slow down when refused`.

---

### Task 4: Score a job without a report

**Files:**

- Create: `prisma/migrations/20261231000000_scored_text/migration.sql`
- Modify: `prisma/schema.prisma`, `src/lib/tracker.ts`, `src/lib/evaluate-run.ts`, `src/lib/prompt.ts` (remove `buildPrompt`), `src/lib/account.ts`, `web/lib/tracker.ts` (the `omit` list), `src/cli/evaluate.ts`, `src/lib/pipeline-commands.ts`, `package.json`
- Test: `tests/tracker.test.ts`, `tests/evaluate-run.test.ts`, `tests/evaluate-cli.characterisation.test.ts`, `tests/account.test.ts`, `tests/web-tracker.test.ts`; `tests/evaluate-run-report-name.test.ts` moves to Task 6's test file

**Interfaces:**

- Consumes: `buildScorePrompt`, `askMany`, `callLLM({ onceWithinMs })`.
- Produces:
  - `Application.scoredText String? @db.Text` — `ALTER TABLE "Application" ADD COLUMN "scoredText" TEXT;`
  - `saveScore(id: string, userId: string, scored: { score: string; insights: EvaluationInsights; eligibility: StoredEligibility; text: string }): Promise<boolean>`
  - `SCORES_AT_ONCE = 40`, exported from `evaluate-run.ts`; `EvaluateOptions.concurrency` defaults to it

- [ ]

- [ ] **Step 1: Write the failing tests**
  - `saveScore` writes `score: "4.2/5"`, the insight and eligibility columns, `scoredText`, `jdError: null`, `reportName: ""` and `reportUrl: null`, where `{ id, userId }`; false when no row matches; on a failed write it logs the id and returns false.
  - "a scored job without a report isn't scored again", and "an old job with a report and a score keeps both".
  - "saves the score and no report": `saveScore` gets the description the model saw; nothing is uploaded and no report number is taken.
  - "asks again when the answer has no ratings, then counts an error": three calls, `errors: 1`, `saveScore` not called.
  - "a row deleted during the run isn't counted as saved": `saveScore` false, no re-judge.
  - The account export has no `scoredText` key, and `EXPORT_ABOUT` ends "Sign-in tokens, run logs and the job text kept for a report still to be written are left out."
  - `getApplications` and `readApplications` ask Prisma to omit `scoredText`.

- [ ]

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ]

- [ ] **Step 3: Implement.** `isComplete` checks only the score pattern. The model call becomes `ask(buildScorePrompt(...), (answer) => scoreOf(answer).score !== null)`, with `send` calling `callLLM` with `onceWithinMs: 30_000` and `maxTokens: 1500`. `updateTracker` goes. `--concurrency` leaves the evaluate and refresh commands in `COMMAND_ARGS` and `package.json`; reading pages uses its own `PAGES_AT_ONCE = 12`. The skip line says "that already have a score".

- [ ]

- [ ] **Step 4: Bring the pinned tests in line.** In the two evaluate files, expectations of a report upload and number become expectations of `saveScore`; log lines the web reads (`Score: n/5`, `Progress: n/total roles evaluated`, the closing summary) stay exactly as they are.

- [ ]

- [ ] **Step 5: Run the five files, `tests/web-run-progress.test.ts` and `tests/scan-telemetry.test.ts`, then apply the migration to a throwaway database.** Expected: PASS.

- [ ] **Step 6: Commit** `feat(score): save a score without waiting for its report`.

---

### Task 5: The order of a run

**Files:**

- Modify: `src/lib/evaluate-run.ts`, `src/lib/job-description.ts`, `src/lib/job-copies.ts`
- Test: `tests/evaluate-run.test.ts`, `tests/job-description.test.ts`

**Interfaces:**

- Produces: `readJobDescription(browser: () => Promise<Browser>, posting: DescribedPosting): Promise<string>`; `employerKey(company: string): string` from `job-copies.ts`, the key `sharedTexts` compares employers by.

- [ ]

- [ ] **Step 1: Write the failing tests.** `reading` is a promise the test settles by hand.
  - "scores stored descriptions while the missing ones are read": rows `best` (stored) and `new` (missing). `best` is saved before `reading` settles, `new` after.
  - "waits for the rest of an employer's jobs": Acme rows `a` (stored) and `b` (missing), and `other` at Globex. Only `other` is saved before `reading` settles.
  - "catches a careers page when one of its copies was stored": the existing careers-page test with one of the three already cached still scores none of them.
  - "puts the late ones in order too": of two late jobs the better fit is asked first.
  - "starts no browser when every description is stored or comes from a board": `launch` not called, one call when a page is needed.
  - **"keeps the scores when the browser can't start"** (Review Focus 2): `launch` rejects; stored jobs are saved, unread ones count in `errors`, and `markJdUnreadable` isn't called. Same when `fetchJD` rejects for one job.
  - "counts descriptions only while nothing can be scored": with a stored job in the run no "descriptions read" line is logged; with none, they are as today.

- [ ]

- [ ] **Step 2: Run the file.** Expected: FAIL.

- [ ]

- [ ] **Step 3: Implement.** Split `targets` into `ready` and `waiting`: no description, or another target with the same `employerKey` has none. Run `scoreAll(ready)` and `readMissing().then(() => scoreAll(sortByFit(waiting)))` together, both through the one `askMany`. The page test (`notDescriptions`) is worked out once for `ready` and again after reading. The browser comes from a function that imports `playwright` and launches on first use and is closed at the end; `evaluate-run.ts` no longer imports it at the top. A read that throws leaves the job without a description, which counts as an error with a log line.

- [ ]

- [ ] **Step 4: Replace two tests that pin the old order:** "reads the missing descriptions first, keeps them, and sorts by what they say" (keeps its checks on what is stored and closed) and "closes the browser when reading fails" (now also: the run doesn't throw while another job was scored).

- [ ]

- [ ] **Step 5: Run the files.** Expected: PASS.

- [ ] **Step 6: Commit** `feat(score): score what can be scored while the rest is read`.

---

### Task 6: Writing reports

**Files:**

- Create: `src/lib/report-run.ts`, `src/lib/report-text.ts`, `src/cli/report.ts`, `src/cli/reports.ts`, `tests/report-run.test.ts`, `tests/e2e/score-first.e2e.ts`
- Modify: `src/lib/tracker.ts`, `src/lib/pipeline-commands.ts`, `src/lib/jobs.ts`, `src/worker/index.ts`, `src/cli/evaluate.ts`, `src/lib/background-refresh.ts` (`refreshCandidateWhere`), `package.json`, `README.md`
- Test: `tests/pipeline-commands.test.ts`, `tests/jobs.test.ts`, `tests/background-refresh.test.ts`, `tests/evaluate-cli.characterisation.test.ts`

**Interfaces:**

- Consumes: `buildReportPrompt`, `GivenScore`, `Application.scoredText`.
- Produces:
  - `saveReport(id, userId, reportName, evaluatedAt: Date | null): Promise<boolean>` — sets `reportName` and `reportUrl`, clears `scoredText`, where `{ id, userId, reportName: "", evaluatedAt }`
  - `type ReportOutcome = "written" | "already" | "not_scored" | "no_text" | "changed" | "failed"`
  - `writeReportFor(userId: string, id: string): Promise<ReportOutcome>`
  - `writeBestReports(userId: string, opts: { limit: number; atOnce?: number }): Promise<{ written: number; failed: number }>`, `atOnce` 12
  - `reportText(job: { scoredText; jdText; url }): Promise<string | null>` in `src/lib/report-text.ts` — in that order, the last from `getPostingJD`. A file of its own, because the web app imports it and must not pull in the AI client or the browser
  - `TARGETED_COMMANDS` gains `"report"`, `BACKGROUND_COMMANDS` gains `"reports"`
  - `latestJobForTarget(userId, target, commands?)`, by default `["tailor", "render-cv"]`
  - `queueReports(userId): Promise<void>`; `claimNextJob(opts?: { background?: boolean })`, by default true

- [ ]

- [ ] **Step 1: Write the failing tests for `report-run.ts`**
  - The stored file has today's opening, then A to F, `## ELIGIBILITY` with the saved facts' lines, `## SCORE BREAKDOWN` and `## RECOMMENDATION`; `parseEvaluation` reads the row's score and verdict from it.
  - With no saved facts the eligibility section holds `UNCHECKED_ELIGIBILITY_NOTE`; an answer that adds its own score or eligibility section has it replaced.
  - **"shows the score on the row"** (Review Focus 4): a row scored 3.9 whose ratings would now give 3.4 has a report saying 3.9.
  - Text comes from `scoredText`, else `jdText`, else the posting; with none, `"no_text"` and no AI call. No browser is ever started.
  - `"already"` when `reportName` is set, `"not_scored"` without a score: no AI call.
  - **"doesn't save a report about an old score"** (Review Focus 3): `evaluatedAt` changed meanwhile gives `"changed"`.
  - `writeBestReports` asks for `status: "Evaluated"`, `reportName: ""`, verdict in `["APPLY_NOW", "APPLY_WITH_TWEAKS"]`, `scoreNumeric` descending, `take: limit`; one failure doesn't stop the rest; the profile and CV are read once.

- [ ]

- [ ] **Step 2: Write the failing tests for the queue**
  - `isUserCommand` is false for both; `report` needs a target; both have a compiled CLI and an npm script.
  - `latestJobForTarget(u, id)` never returns a `report` job; with `["report"]` only that.
  - `queueReports` adds nothing when one is queued or running. `startUserJob` cancels `reports` as it does `refresh`.
  - `refreshCandidateWhere` ignores `report` and `reports` jobs, and still not a queued `refresh`.
  - `claimNextJob({ background: false })` leaves out background commands.
  - The evaluate CLI queues `reports` after a finished run, also when nothing was left to score; not after a dry run, `--job`, or a profile that isn't ready.

- [ ]

- [ ] **Step 3: Run them.** Expected: FAIL.

- [ ]

- [ ] **Step 4: Implement.** The score section comes from the stored row (`insights.dimensions`, `limit`, `recommendationNote`, `score`, `recommendation`) turned into a `JobScore`, never from `scoreJob`. Append a bare `## ELIGIBILITY` heading to the answer before `reportWithCheckedEligibility`. `report.ts` follows `src/cli/tailor.ts` and exits 1 unless the outcome is `"written"` or `"already"`. Log `[#id] report written in 31 s` or the outcome.

- [ ]

- [ ] **Step 5: The worker.** `POLL_INTERVAL_MS = 500`; slot 0 calls `claimNextJob({ background: true })`, the others `{ background: false }`.

- [ ]

- [ ] **Step 6: Live tests in `tests/e2e/score-first.e2e.ts`:** two `saveReport` calls at once on one row store one name; `claimNextJob({ background: false })` takes the user's `evaluate:all` past two waiting `reports`, and returns null when only those wait. Run on a throwaway database.

- [ ]

- [ ] **Step 7: Run every file named above.** Expected: PASS. Update the README's command table.

- [ ] **Step 8: Commit** `feat(reports): write reports for the best jobs, and for a job when it is opened`.

---

### Task 7: The background refresh

**Files:**

- Modify: `src/lib/background-refresh.ts`, `src/cli/refresh.ts`, `web/components/alerts-switch.tsx:39`, `README.md:48`
- Test: `tests/background-refresh.test.ts`

**Interfaces:**

- Consumes: `writeBestReports`.
- Produces: `REFRESH_SCORES = 50`, `REFRESH_REPORTS = 10`; `RefreshResult { status; added; evaluated; reports }`. `BACKGROUND_SCORE_DAILY_CAP`, `backgroundScoreLimit`, `countEvaluatedSince` and `scoreLimit` go.

- [ ]

- [ ] **Step 1: Rewrite the tests that pin the daily limit.** New ones: "scores at most the 50 best fits, whatever was scored today" (`evaluatePending` gets `limit: 50, newestFirst: true, skipUnreadable: true, skipClosedOut: true`); "then writes at most 10 reports" (`writeBestReports` gets `{ limit: 10 }`, after scoring); "writes reports when there was nothing left to score"; "keeps the scores when reports fail" (logged, `status: "done"`); no reports when the profile isn't ready, alerts are off or the user has a run going.

- [ ]

- [ ] **Step 2: Run the file.** Expected: FAIL.

- [ ] **Step 3: Implement.** The switch text becomes "adds the ones that fit you and scores up to 50 each time", the README line the same.

- [ ]

- [ ] **Step 4: Run it.** Expected: PASS, and `grep -rn "20 a day" src web/components README.md` finds nothing.

- [ ] **Step 5: Commit** `feat(refresh): score up to 50 new matches after each scan`.

---

### Task 8: Opening a report

**Files:**

- Create: `web/lib/report-view.ts`, `web/app/api/applications/[id]/report/route.ts`, `web/lib/follow-report.ts`, `tests/web-report-route.test.ts`, `tests/web-follow-report.test.ts`
- Modify: `web/components/report-modal.tsx`, `web/components/dashboard.tsx` (`RowLinks`, `openReport`, `MissingWindow`), `web/components/application-detail.tsx` (export the score breakdown)
- Remove: `web/lib/reports.ts`, `web/app/api/reports/[num]/route.ts`, `tests/web-reports.test.ts`. `findAppIdByReportNumber` stays: status changes still use it.

**Interfaces:**

- Consumes: `latestJobForTarget(userId, id, ["report"])`, `reportText`, `enqueueJob`, `downloadReport`.
- Produces:
  - `type ReportView = { state: "ready"; report: ReportPayload } | { state: "writing" | "failed" | "none" | "no_text" }`
  - `readReportView(userId: string, id: string): Promise<ReportView | null>`, null when they have no such job
  - `followReport(steps: { ask(method: "GET" | "POST"): Promise<ReportView>; show(view: ReportView): void; wait(): Promise<void>; closed(): boolean }): Promise<void>`

- [ ]

- [ ] **Step 1: Write the failing route tests**
  - 401 signed out; 404 for an id that isn't a UUID, a missing job and another user's job, on both methods, with nothing queued.
  - `GET`: `ready` with the file named on the row; `writing` for a queued or running `report` job; `failed` for a failed or canceled one; `none` with no job; `no_text` when nothing is left to write from and no report job is going.
  - `POST`: queues `report` with the id as target and answers 202 `writing`; answers `writing` without queueing when one is going, `ready` when the report exists; queues again after a failure; 422 for a job without a score; 200 `no_text`.
  - A fourth report: 429 with the copy above. The user's three can be for any jobs; another user's don't count.
  - A stored file that can't be read answers 502 "We couldn't open this report.", and logs the error's name only.

- [ ]

- [ ] **Step 2: Write the failing tests for `followReport`:** `none` leads to one `POST`, then `GET` until `ready`; opening while `writing` sends no `POST`; `failed` and `no_text` are shown and end it; nothing is shown or asked once `closed()`; one failed `GET` while waiting is tried again, three in a row reject.

- [ ]

- [ ] **Step 3: Run them.** Expected: FAIL.

- [ ] **Step 4: Implement the route and the two modules.** `ReportPayload` keeps its fields.

- [ ]

- [ ] **Step 5: The window.** `ReportModal` takes `{ application: Application | null; details: DetailsState | undefined; onClose(): void }`. While writing: the two sentences of copy, then the score, the verdict badge, the verdict's reason and "Why this score", from the row and its details, which `openReportFor` reads. It asks every 2 seconds, not while the tab is hidden, and puts the report in place with today's fade. Failure shows "We couldn't write this report." and "Try again"; `no_text` shows "This job's description is gone, so its report can't be written." without it. The state line is `role="status"`.

- [ ]

- [ ] **Step 6: The button.** `RowLinks` shows Report when `app.score !== null || app.reportNumber !== null`, labelled "Open report".

- [ ]

- [ ] **Step 7: Run the tests and `grep -rn "api/reports" web src`.** Expected: PASS, nothing found.

- [ ] **Step 8: Commit** `feat(reports): open any scored job's report, written on the spot when needed`.

---

### Task 9: The live list

**Files:**

- Create: `web/lib/live-scores.ts`, `web/lib/use-in-list.ts`, `tests/web-live-scores.test.ts`
- Modify: `web/lib/tracker.ts`, `web/app/api/applications/route.ts`, `web/lib/page-data.ts`, `web/lib/use-application-details.ts`, `web/components/dashboard.tsx`
- Test: `tests/web-tracker.test.ts`, `tests/web-applications-route.test.ts`, `tests/e2e/score-first.e2e.ts`

**Interfaces:**

- Produces:
  - `ReadApplicationsOptions.scoredSince?: Date` — `evaluatedAt: { gte: scoredSince }`
  - `ApplicationsPage.asOf: string` and `DashboardData.asOf: string` — the server's time when the read began, less 5 seconds
  - `GET /api/applications?scoredSince=<ISO>`; 400 for anything that isn't a date
  - `mergeScored(apps: Application[], scored: Application[]): Application[]` — replaces by `num`, adds unknown ones at the end, returns `apps` itself when `scored` is empty
  - `holdOrder(sorted: Application[], held: readonly string[]): Application[]` — rows in `held` in that order, then the rest as sorted
  - `followScores(steps: { ask(): Promise<void>; numbers(): Promise<void>; wait(ms: number): Promise<void>; hidden(): boolean; stopped(): boolean }): Promise<void>`
  - `inListAfter(inList: boolean, event: ListEvent): boolean` and the hook `useInList(ref): boolean`
  - `forget(nums?: readonly string[])` in `useApplicationDetails`

- [ ]

- [ ] **Step 1: Write the failing server tests:** `scoredSince` narrows the query for this user only and keeps the row shape; `asOf` is 5 seconds before the read; `?scoredSince=yesterday` is 400; the narrowed request doesn't record a visit. Live: two jobs scored 1 minute apart, one asked for.

- [ ]

- [ ] **Step 2: Write the failing tests for `live-scores.ts`**

```ts
it("keeps rows where they are and puts new ones after them", () =>
  expect(nums(holdOrder(rows("c", "a", "new", "b"), ["a", "b", "gone", "c"]))).toEqual([
    "a",
    "b",
    "c",
    "new",
  ]));

it.each([
  [false, { type: "enter", pointer: "mouse" }, true],
  [true, { type: "leave", pointer: "mouse" }, false],
  [false, { type: "down", inside: true }, true],
  // A finger that lifts "leaves" too. Only a tap elsewhere ends it. (Review Focus 5)
  [true, { type: "leave", pointer: "touch" }, true],
  [true, { type: "down", inside: false }, false],
  [false, { type: "focus", inside: true, visible: true }, true],
  [false, { type: "focus", inside: true, visible: false }, false],
  [true, { type: "focus", inside: false, visible: true }, false],
])("in the list: %s after %j is %s", (before, event, after) =>
  expect(inListAfter(before, event as ListEvent)).toBe(after),
);
```

`followScores`, with fake timers: asks at 0, 2, 4 seconds and reads the numbers at 10; asks nothing while hidden and at once when shown again; a failed ask doesn't stop it; ends when stopped, and never has two asks going.

- [ ]

- [ ] **Step 3: Run them.** Expected: FAIL.

- [ ] **Step 4: Implement the library and the route.**

- [ ]

- [ ] **Step 5: The dashboard.**
  - While `running === "evaluate:all"`, `followScores` asks from the last `asOf` (at first the page's or the last full load's), forgets those rows' details, and merges `reads.withChanges(scored)` into the list.
  - The list is held when new scores have arrived and `useInList` is true, a row is open, or a report, résumé or add-job window is open. The order held is the one on screen when the first of them arrived. An open status menu holds its focus in the list, so it counts.
  - While held and the sorted order differs, a button above the table says "Show N new scores in order" ("Show 1 new score in order"), with `aria-live="polite"` on its container; N counts the jobs scored since the order was held.
  - Pressing it, leaving the list, or changing the tab, sort, grouping, search or a filter ends the hold. Without new scores the list behaves as today.
  - While the run goes on, a row without a score says "Waiting for its score" where the verdict goes, unless its description couldn't be read.
  - The end of the run loads everything again, and the hold goes on.

- [ ]

- [ ] **Step 6: Run the tests.** Expected: PASS.

- [ ] **Step 7: Commit** `feat(dashboard): show scores as they are saved, without moving the list under the user`.

---

### Task 10: Start the worker on a visit

**Files:**

- Create: `web/lib/wake-worker.ts`, `tests/web-wake-worker.test.ts`
- Modify: `web/app/(app)/(home)/page.tsx`, `web/app/(app)/onboarding/page.tsx`, `web/app/api/applications/route.ts` (`GET`)

**Interfaces:**

- Consumes: `ensureWorkerRunning`, `rateLimitCooldown`, `WARM_UP_USER`.
- Produces: `wakeWorker(userId: string): Promise<void>`, never throws.

- [ ]

- [ ] **Step 1: Write the failing tests:** asks once for two visits in a minute, by the same or another user, and again after it; never for `WARM_UP_USER.id`, which also doesn't use up the minute; a rejection is swallowed.

- [ ]

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement,** called through `after()` in the three places; not for a `scoredSince` request or a later page of the list.

- [ ]

- [ ] **Step 4: Run them with `tests/web-applications-route.test.ts`.** Expected: PASS.

- [ ] **Step 5: Commit** `perf(worker): have the worker ready by the time the user presses Score`.

---

### Task 11: Check it all

**Files:** `tests/e2e/score-first.e2e.ts`, `README.md`, the design's status line

- [ ]

- [ ] **Step 1: Suite and gates.** The three shards at once, then types (both), lint and format. Expected: all pass. Then every live test on a throwaway database.

- [ ]

- [ ] **Step 2: Build** with `npm run build` and `(cd web && npx next build)`. Expected: no errors.

- [ ]

- [ ] **Step 3: In a browser,** on a throwaway database with a made-up candidate and about 60 real postings, a few without a description, web and worker started for this on their own ports:
  - Press Score: note the seconds to the first score on screen and to the end.
  - Hold the pointer in the list while scores arrive: nothing moves, the button counts up, pressing it sorts. Repeat with an open row, the keyboard, and touch at 390 px.
  - Change a status during the run: it stays changed.
  - Open a report already written, one not written, close it and open it again, open a fourth, stop the worker during one and press "Try again".
  - Sign up from the start through to the first scores.
  - No console errors, in light and dark.

- [ ]

- [ ] **Step 4: Compare a real run with the goals** (first scores about 10 s, about 300 jobs under 5 minutes) and write the numbers into the design, whatever they are.

- [ ]

- [ ] **Step 5: Final review** of the whole branch by a fresh reviewer, with this plan's Review Focus. Fix what matters, each with a failing test first; run the suite and gates again.

- [ ]

- [ ] **Step 6: Ask the owner before pushing, opening a pull request or deploying.** After a release: time a click to the first score and the end of a run in production, and press "Try again" on any report the old worker failed during the switch.
