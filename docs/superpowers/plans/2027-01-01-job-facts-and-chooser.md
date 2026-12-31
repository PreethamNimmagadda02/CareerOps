# Job facts and the chooser (release 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read a few facts from every job description once, for everyone, and use them to order and label each person's jobs, with a check that says whether that order is good enough to score only the chosen ones.

**Architecture:** One short AI call per description stores job facts on `Posting` (kind of work, field, level, skills) and fills `Posting.eligibility`. A pure chooser in `src/lib/job-fit.ts` compares those facts with the person and gives each job a label, a reason and a place; `refitJobs` stores them, and a `chosen` mark, on the person's `Application` rows. Every job is still scored in this release: only the order changes. A kept script measures the chooser against full scoring.

**Tech Stack:** TypeScript (Node, ESM, `.js` import suffixes), Prisma on Postgres, Vitest (`tests/*.test.ts` with `vi.mock("../src/lib/db.js")`, `tests/e2e/*.e2e.ts` on real Postgres), the OpenAI-style client in `src/lib/llm.ts`.

**Spec:** `docs/superpowers/specs/2027-01-01-ai-for-likeliest-jobs-design.md`. Release 2 (the cut) is `docs/superpowers/plans/2027-01-01-the-cut.md` and builds on the names defined here.

## Global Constraints

- The score prompt (`buildScorePrompt`) and the sums (`src/lib/scoring.ts`) do not change.
- **Nothing here that calls the AI reaches production before production is on a paid AI service.** The branch is built and tested with made-up answers and is merged only then. No task in this plan makes a real AI call except Task 8's script, which the owner runs by hand.
- No settings switch for the feature. `--facts-limit 0` on the shared scan is the only off control.
- "Strong" is a score of 4.0 or more. The check reports 4.2 as well.
- The ladder, in order: `intern`, `junior`, `mid`, `senior`, `lead`, `manager`, `director`.
- Migrations only add nullable columns or columns with a default: a deploy applies them while the previous release is still serving.
- Job facts hold nothing about a person. Nothing about a person is written to `Posting`.
- Never run `npm run test:e2e` bare: it would use the main local database. Create a database whose name ends in `_test`, migrate it, and run `npx vitest run --config vitest.e2e.config.ts <file>` against it (see `openwiki/testing/overview.md`).
- Another session works in the sibling checkout `CarrerOps`. Work only in this worktree; rebase on `origin/main` before the pull request.
- Before each commit: `npm run typecheck && npm run lint && npm run test`.

## Review Focus

1. **An answer that names a field or level outside the lists** ("Senior II", "Engineering"): no facts are stored, the posting is marked tried and comes round again, and the scan goes on. Pinned in Task 3 and Task 5.
2. **A description that changes after its facts were read**, or an answer that arrives for a text since replaced: the old facts and eligibility are cleared, and the late answer is not stored. Pinned in Task 4.
3. **The AI service refusing for hours in the middle of a scan:** the scan still finishes its other steps and exits 0; the postings wait for the next scan. Pinned in Task 5.
4. **A person the chooser knows little about** (no readable dates, no listed skills, a field outside software): their jobs are "possible", never "unlikely" for lack of information. Pinned in Task 6.
5. **A job with no posting behind it** (added by hand, or its posting retired): no label, no crash, and it is always chosen. Pinned in Task 7.

---

### Task 1: Columns

**Files:**
- Modify: `prisma/schema.prisma` (models `Posting`, `Application`)
- Create: `prisma/migrations/20270102000001_job_facts_and_fit/migration.sql`

**Interfaces:**
- Produces: `Posting.facts Json?`, `Posting.factsAt DateTime?`; `Application.fit String?`, `Application.fitReason String?`, `Application.fitOrder Float?`, `Application.chosen Boolean @default(false)`.

- [ ] **Step 1: Add the fields to the schema**, each with a `///` comment in the file's style:
  - `Posting.facts`: "What one AI call read from the description: `JobFacts` (src/lib/job-facts.ts). Null until read, and again when the description changes."
  - `Posting.factsAt`: "When `facts` were read; while there are none, when reading them was last tried."
  - `Application.fit`: `"likely" | "possible" | "unlikely"`, null for a job with no posting behind it.
  - `Application.fitReason`: why it is unlikely, in a few words; null otherwise.
  - `Application.fitOrder`: 0 to 1, higher is likelier.
  - `Application.chosen`: the job is in the set the AI scores (`chosen` in src/lib/job-fit.ts).
- [ ] **Step 2: Write the migration** by hand, `ALTER TABLE … ADD COLUMN` only, with a comment saying the columns are unused by the previous release. No index: the facts queue filters on `active`, which is indexed.
- [ ] **Step 3: Verify**

Run: `npx prisma validate && npx prisma generate && npm run typecheck`
Expected: all three succeed.

- [ ] **Step 4: Commit** — `feat(db): columns for job facts and fit`

---

### Task 2: The words for level and field

**Files:**
- Create: `src/lib/work-kinds.ts`
- Test: `tests/work-kinds.test.ts`

**Interfaces:**
- Produces:

```ts
export const LEVELS = ["intern", "junior", "mid", "senior", "lead", "manager", "director"] as const;
export type Level = (typeof LEVELS)[number];
export const FIELDS = [
  "software", "data-ai", "product", "design", "marketing", "sales", "customer-support",
  "finance", "operations", "people-hr", "legal", "hardware", "science-research", "healthcare", "other",
] as const;
export type Field = (typeof FIELDS)[number];
/** How many steps `job` is above `person` on the ladder; negative when below. */
export function stepsAbove(job: Level, person: Level): number;
/** The level a job title names, or null: "Senior Backend Engineer" → "senior". */
export function levelOfTitle(title: string): Level | null;
/** The field a job title belongs to, or null when it can't be told. */
export function fieldOfTitle(title: string): Field | null;
/** A person's level from their years of work and the titles of their jobs, newest first. */
export function levelOf(years: number | null, titles: readonly string[]): Level | null;
```

- [ ] **Step 1: Write the failing tests**

```ts
it("reads the level a title names", () => {
  expect(levelOfTitle("Senior Backend Engineer")).toBe("senior");
  expect(levelOfTitle("Staff Software Engineer")).toBe("lead");
  expect(levelOfTitle("Engineering Manager")).toBe("manager");
  expect(levelOfTitle("Machine Learning Intern")).toBe("intern");
  expect(levelOfTitle("Software Engineer")).toBeNull();
});
it("reads the field of titles outside software too", () => {
  expect(fieldOfTitle("Backend Engineer")).toBe("software");
  expect(fieldOfTitle("Data Scientist")).toBe("data-ai");
  expect(fieldOfTitle("Performance Marketing Manager")).toBe("marketing");
  expect(fieldOfTitle("Financial Controller")).toBe("finance");
  expect(fieldOfTitle("Talent Acquisition Partner")).toBe("people-hr");
  expect(fieldOfTitle("Wizard")).toBeNull();
});
it("gives a person a level", () => {
  expect(levelOf(0.4, ["Machine Learning Intern"])).toBe("junior");
  expect(levelOf(4, ["Software Engineer"])).toBe("mid");
  expect(levelOf(8, ["Senior Product Manager"])).toBe("senior");
  expect(levelOf(3, ["Engineering Manager"])).toBe("manager"); // the newest title wins over years
  expect(levelOf(null, [])).toBeNull();
});
it("counts steps on the ladder", () => {
  expect(stepsAbove("senior", "junior")).toBe(2);
  expect(stepsAbove("junior", "senior")).toBe(-2);
});
```

- [ ] **Step 2: Run** `npx vitest run tests/work-kinds.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Title words are matched on folded text (`foldText` from `src/lib/geo/fold.ts`) as whole words. `levelOf` without a level word in the newest title goes by years: under 3 `junior`, under 6 `mid`, under 10 `senior`, else `lead`; with only internships it is `junior`. `fieldOfTitle` is a table of title words per field; "other" is never returned by it. These thresholds and tables are tuned in Task 8.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `feat: level ladder and fields for jobs and people`

---

### Task 3: The facts prompt and its reader

**Files:**
- Create: `src/lib/job-facts.ts`
- Modify: `src/lib/prompt.ts` (export the existing `ELIGIBILITY` constant; no change to its text)
- Test: `tests/job-facts.test.ts`

**Interfaces:**
- Consumes: `LEVELS`, `FIELDS`, `Level`, `Field` (Task 2); `ELIGIBILITY` (`src/lib/prompt.ts`); `parseEligibility`, `EligibilityFacts` (`src/lib/eligibility.ts`); `MAX_JD_CHARS` (`src/lib/jd.ts`).
- Produces:

```ts
export interface JobFacts {
  /** Two to four words, as the model wrote them: "Backend engineering". */
  kind: string;
  field: Field;
  level: Level;
  /** As written, trimmed, at most MAX_SKILLS; [] for none. */
  required: string[];
  preferred: string[];
  /** The model that read them. */
  model: string;
}
export const MAX_SKILLS = 12;
export const FACTS_MAX_TOKENS = 700;
export function buildFactsPrompt(job: { company: string; title: string; location?: string | null; jdText: string }): string;
/** Both null when the answer has no readable JOB FACTS section. */
export function parseFacts(answer: string, jdText: string, model: string):
  { facts: JobFacts | null; eligibility: EligibilityFacts | null };
/** Stored facts (JSON) back as `JobFacts`, or null. Never throws. */
export function readJobFacts(value: unknown): JobFacts | null;
```

The answer the prompt asks for, exactly:

```
## JOB FACTS
KIND: <two to four words>
FIELD: <one of: software | data-ai | … | other>
LEVEL: <one of: intern | junior | mid | senior | lead | manager | director>
REQUIRED_SKILLS: <comma-separated, or NONE>
PREFERRED_SKILLS: <comma-separated, or NONE>

## ELIGIBILITY
<the six lines of the score prompt, word for word>
```

- [ ] **Step 1: Write the failing tests**

```ts
const JD = "We need 5+ years of Go. You will run our PostgreSQL fleet. Remote within India.";
const ANSWER = `## JOB FACTS
KIND: Backend engineering
FIELD: software
LEVEL: senior
REQUIRED_SKILLS: Go, PostgreSQL
PREFERRED_SKILLS: NONE

## ELIGIBILITY
SPONSORSHIP: UNKNOWN — none
WORK_AUTHORIZATION: NONE — none
MIN_YEARS: 5 — "5+ years of Go"
CLEARANCE: NO — none
REMOTE_SCOPE: India — "Remote within India"
LANGUAGES: NONE — none`;

it("reads the facts and the eligibility", () => {
  const { facts, eligibility } = parseFacts(ANSWER, JD, "m1");
  expect(facts).toEqual({ kind: "Backend engineering", field: "software", level: "senior",
    required: ["Go", "PostgreSQL"], preferred: [], model: "m1" });
  expect(eligibility?.minYears.value).toBe(5);
});
it("gives nothing for a field or level outside the lists", () => {
  expect(parseFacts(ANSWER.replace("FIELD: software", "FIELD: Engineering"), JD, "m1").facts).toBeNull();
  expect(parseFacts(ANSWER.replace("LEVEL: senior", "LEVEL: Senior II"), JD, "m1").facts).toBeNull();
});
it("drops a years quote that isn't in the description", () => {
  const { eligibility } = parseFacts(ANSWER.replace("5+ years of Go", "10 years required"), JD, "m1");
  expect(eligibility?.minYears.quote ?? null).toBeNull();
});
it("keeps at most MAX_SKILLS skills", () => {
  const many = Array.from({ length: 20 }, (_, i) => `Skill${i}`).join(", ");
  expect(parseFacts(ANSWER.replace("Go, PostgreSQL", many), JD, "m1").facts?.required).toHaveLength(MAX_SKILLS);
});
it("puts the description and the eligibility block in the prompt", () => {
  const prompt = buildFactsPrompt({ company: "Acme", title: "Backend Engineer", jdText: JD });
  expect(prompt).toContain(JD);
  expect(prompt).toContain(ELIGIBILITY);
  expect(prompt).toContain("FIELD: <one of: software |");
});
it("reads stored facts back, and refuses anything else", () => {
  const { facts } = parseFacts(ANSWER, JD, "m1");
  expect(readJobFacts(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
  expect(readJobFacts({ field: "nope" })).toBeNull();
  expect(readJobFacts(null)).toBeNull();
});
```

- [ ] **Step 2: Run** `npx vitest run tests/job-facts.test.ts` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** The prompt says to fill in everything from the job description only, and that LEVEL is the level the job is pitched at, not the highest title mentioned. Markdown bold around a label is tolerated when reading, as `parseEligibility` tolerates it. `jdText` is capped at `MAX_JD_CHARS` by the callers already.
- [ ] **Step 4: Run** the same command and `npx vitest run tests/prompt.test.ts` — Expected: PASS, and the prompt snapshot unchanged.
- [ ] **Step 5: Commit** — `feat: the job-facts prompt and its reader`

---

### Task 4: Storing the facts

**Files:**
- Modify: `src/lib/postings.ts`
- Test: `tests/postings.test.ts` (mocked), `tests/e2e/posting-facts.e2e.ts` (real Postgres)

**Interfaces:**
- Consumes: `JobFacts`, `readJobFacts` (Task 3); `EligibilityFacts`, `readEligibilityFacts`.
- Produces:

```ts
export interface PostingToRead { url: string; company: string; title: string; location: string; jd: string }
/** Open postings with a description and no facts: never tried first, then the longest-ago tried. */
export async function getPostingsNeedingFacts(limit: number, triedBefore?: Date): Promise<PostingToRead[]>;
/** Store what was read from `jd`. False when the posting's description is no longer `jd`. */
export async function setPostingFacts(url: string, jd: string, facts: JobFacts,
  eligibility: EligibilityFacts | null): Promise<boolean>;
export async function markPostingFactsTried(url: string): Promise<void>;
export interface StoredFacts { facts: JobFacts | null; minYears: number | null }
/** What is stored for each of `urls` that has a posting, by URL. */
export async function getPostingFacts(urls: readonly string[]): Promise<Map<string, StoredFacts>>;
```

- Changes: `setPostingJD` clears `facts`, `factsAt` and `eligibility` when the text it stores differs from the one stored; `dropCachedJDs` and `dropSharedJDs` clear the three wherever they clear `jd`.

- [ ] **Step 1: Write the failing e2e tests** in `tests/e2e/posting-facts.e2e.ts`, seeded like `posting-descriptions.e2e.ts`:

```ts
it("queues open postings with a description and no facts, never-tried first", …);
  // seeds: A (jd, no facts, factsAt null), B (jd, no facts, factsAt yesterday), C (no jd),
  // D (jd, facts), E (jd, inactive) → getPostingsNeedingFacts(10) gives [A, B]
it("leaves out the ones tried since `triedBefore`", …);  // → [A] with triedBefore an hour ago… B was tried yesterday → [A, B]; tried a minute ago → [A]
it("stores facts and eligibility, and says so", …);        // setPostingFacts(url, jd, F, E) → true; getPostingFacts has F and E.minYears
it("does not store facts read from a text since replaced", …); // setPostingJD(url, "new text") then setPostingFacts(url, "old text", F, E) → false, facts stay null
it("clears facts and eligibility when the description changes", …); // after facts: setPostingJD(url, other) → facts null, factsAt null, eligibility null
it("keeps them when the same text is stored again", …);    // setPostingJD(url, same) → facts kept
it("keeps stored eligibility when a reading has none", …); // setPostingFacts(url, jd, F, null) leaves eligibility as it was
```

- [ ] **Step 2: Run** against a `_test` database: `npx vitest run --config vitest.e2e.config.ts tests/e2e/posting-facts.e2e.ts` — Expected: FAIL, functions not exported.
- [ ] **Step 3: Implement.** `setPostingFacts` is one `updateMany` with `where: { url, jd }`. `getPostingFacts` reads in lots of 500, as `storedDescriptions` in `preference-fit.ts` does.
- [ ] **Step 4: Run** the e2e file and `npx vitest run tests/postings.test.ts tests/global-scan.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat: store job facts with their posting`

---

### Task 5: Reading the facts with the AI, in the scan and from the command line

**Files:**
- Create: `src/lib/facts-run.ts`, `src/cli/read-facts.ts`
- Modify: `src/lib/global-scan.ts` (`GlobalScanOptions`, `GlobalScanStats`, `runGlobalScan`), `src/cli/scan-portals.ts`, `package.json` (script `"facts": "tsx src/cli/read-facts.ts"`), `openwiki/workflows/scan.md`, `openwiki/operations/cli.md`
- Test: `tests/facts-run.test.ts`, `tests/global-scan.test.ts`

**Interfaces:**
- Consumes: Task 3 and Task 4; `askMany`, `NoAnswers` (`src/lib/ask-many.ts`); `callLLM` (`src/lib/llm.ts`); `resolveEvaluateProvider` (`src/lib/evaluate-run.ts`).
- Produces:

```ts
export const FACTS_AT_ONCE = 20;
export const FACTS_WITHIN_MS = 30_000;
export const FACTS_PER_SCAN = 2000;
/** A posting whose facts couldn't be read is asked again after this long. */
export const FACTS_RETRY_MS = 24 * 60 * 60 * 1000;
export interface FactsRunResult { read: number; failed: number; stopped: boolean }
/** Read and store the facts of `postings`. Never rejects. `send` is for tests. */
export async function readFactsFor(postings: readonly PostingToRead[],
  opts?: { atOnce?: number; send?: (prompt: string) => Promise<string> }): Promise<FactsRunResult>;
```

- `GlobalScanOptions.factsLimit?: number` (default `FACTS_PER_SCAN`; 0 reads none), `GlobalScanStats.factsRead: number` and `factsFailed: number`, CLI flag `--facts-limit N`.
- `npm run facts -- [--limit N]` reads up to N (default 5000) from `getPostingsNeedingFacts`, in lots of 500, and prints how many were read, failed and are left.
- Reading facts inside a person's own scoring run, which the spec lists beside these two, is Task 1 of release 2: it is only needed once the run scores the chosen set.

- [ ] **Step 1: Write the failing tests** in `tests/facts-run.test.ts`, with `postings.js` mocked and a `send` made up per test:

```ts
it("stores what each answer says", …);            // 3 postings, good answers → read 3, failed 0; setPostingFacts called with each url and its jd
it("marks a posting tried when its answer can't be read", …); // FIELD: Engineering on every try → failed 1, markPostingFactsTried(url), nothing stored
it("goes on after one posting's call fails", …);  // send rejects for one url → the other two stored
it("stops asking when the service answers nobody", …); // send always rejects with a 429 error and giveUpMs small → stopped true, never rejects
it("counts a late answer for a replaced text as not read", …); // setPostingFacts resolves false → read 0, failed 0
```

and in `tests/global-scan.test.ts`:

```ts
it("reads facts after descriptions, up to factsLimit", …); // getPostingsNeedingFacts called with 2000 by default; stats.factsRead from the run
it("reads none with factsLimit 0", …);
it("finishes the scan when reading facts throws", …);      // readFactsFor mocked to reject → trust ratings still refreshed, no throw
```

- [ ] **Step 2: Run** `npx vitest run tests/facts-run.test.ts tests/global-scan.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** `readFactsFor` asks through one `askMany` queue with `atOnce` and `callLLM({ maxTokens: FACTS_MAX_TOKENS, onceWithinMs: FACTS_WITHIN_MS })`, where an answer is usable when `parseFacts(...).facts` is not null. In the scan the step runs after descriptions are read and before the trust ratings, inside its own `try`, with `triedBefore = now - FACTS_RETRY_MS`. It logs one line: how many were read, how many failed, and whether it stopped early.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Describe it** in `openwiki/workflows/scan.md` (the new step, its cap, `--facts-limit`) and `openwiki/operations/cli.md` (`npm run facts`).
- [ ] **Step 6: Commit** — `feat: read job facts in the shared scan`

---

### Task 6: The chooser

**Files:**
- Modify: `src/lib/job-fit.ts`, `src/lib/evaluate-run.ts` (`sortByFit` and its inputs), `openwiki/workflows/evaluate.md`
- Test: `tests/job-fit.test.ts`, `tests/evaluate-run.test.ts`

**Interfaces:**
- Consumes: Task 2; `JobFacts` (Task 3); `getPostingFacts`, `StoredFacts` (Task 4); `Profile.target_roles.primary`.
- Produces (replacing today's `bestFitFirst` and the rarity weights behind it; `skillsIn`, `yearsAsked`, `yearsWorked` and `periodMonths` stay):

```ts
export interface Candidate {
  skills: ReadonlySet<string>; own: readonly string[]; years: number | null;
  level: Level | null;            // levelOf(years, titles of the CV's jobs, newest first)
  fields: ReadonlySet<Field>;     // fieldOfTitle over the CV's job titles and `targetTitles`
}
export function candidateFrom(cv: CV, now: Date, targetTitles?: readonly string[]): Candidate;

export type FitLabel = "likely" | "possible" | "unlikely";
export interface Fit { order: number; label: FitLabel; reason: string | null }
export interface FitJob { title: string; facts: JobFacts | null; minYears: number | null }
export const LIKELY_FROM = 0.7;
export const POSSIBLE_MID = 0.5;
export function fitOf(job: FitJob, candidate: Candidate): Fit;
/** Best first; jobs that fit the same keep the order they came in. */
export function bestFitFirst<T>(jobs: readonly T[], candidate: Candidate, describe: (job: T) => FitJob): T[];

export const CHOSEN_FLOOR = 20;
export interface Choosable { fit: Fit | null; manual: boolean; unreadable: boolean }
/** Every "likely" job, filled up to CHOSEN_FLOOR with the next in order; hand-added jobs always. */
export function chosen<T extends Choosable>(jobs: readonly T[]): Set<T>;
```

Rules `fitOf` follows:

- **No facts:** `{ order: POSSIBLE_MID, label: "possible", reason: null }`.
- **"Unlikely" only where the score's own sums would cap the job at 2.9** (`limitOn` in `src/lib/scoring.ts`), and only on something known about the person:
  - a different field: `candidate.fields` is not empty and doesn't hold `facts.field`, and `facts.field` is not `"other"` → reason `` `a different kind of work: ${facts.kind}` ``;
  - two or more steps above: `candidate.level` is known and `stepsAbove(facts.level, candidate.level) >= 2` → reason `` `a ${facts.level} role` `` ("a lead role", "a manager role");
  - years: `minYears` and `candidate.years` are known, `minYears - years > 3` and `years < minYears / 2` → reason `` `asks for ${minYears}+ years, you have ${years < 0.75 ? "less than one" : `about ${rounded}`}` ``, rounded as `about` in `scoring.ts`.
  - The first that applies, in that order. `order` is below 0.3.
- **Otherwise** `order` is between 0.3 and 1: a blend of the level (0.35: same 1, one step either way 0.7, two below 0.4), the share of `facts.required` the CV has (0.45: a skill counts when `skillsIn` of its name is in `candidate.skills` or its folded name is in `candidate.own`; no required skills counts as 0.6) and the field (0.2: in `candidate.fields` 1, fields unknown 0.6). Label `"likely"` from `LIKELY_FROM`, else `"possible"`. These weights are a starting point, tuned in Task 8.

`chosen` leaves out `unreadable` jobs, counts hand-added jobs in addition to the floor, and takes a job with `fit: null` only when it is hand-added.

- [ ] **Step 1: Write the failing tests** in `tests/job-fit.test.ts` (replace the `bestFitFirst` tests that relied on rarity weights):

```ts
const facts = (over: Partial<JobFacts> = {}): JobFacts => ({ kind: "Backend engineering", field: "software",
  level: "mid", required: ["Go", "PostgreSQL"], preferred: [], model: "m", ...over });
const person = (over: Partial<Candidate> = {}): Candidate => ({ skills: new Set(["go", "postgresql"]), own: [],
  years: 4, level: "mid", fields: new Set(["software"]), ...over });

it("calls a job without facts possible, mid-list", () =>
  expect(fitOf({ title: "X", facts: null, minYears: null }, person())).toEqual({ order: POSSIBLE_MID, label: "possible", reason: null }));
it("calls a same-level job in the person's field with its skills likely", () =>
  expect(fitOf({ title: "Backend Engineer", facts: facts(), minYears: 3 }, person()).label).toBe("likely"));
it("calls a job two steps up unlikely and says why", () =>
  expect(fitOf({ title: "Staff Engineer", facts: facts({ level: "lead" }), minYears: null }, person({ level: "junior" })))
    .toMatchObject({ label: "unlikely", reason: "a lead role" }));
it("calls a job that asks for far more years unlikely, in the list's words", () =>
  expect(fitOf({ title: "Engineer", facts: facts(), minYears: 8 }, person({ years: 3 })))
    .toMatchObject({ label: "unlikely", reason: "asks for 8+ years, you have about 3" }));
it("calls another field unlikely and names the kind of work", () =>
  expect(fitOf({ title: "Controller", facts: facts({ field: "finance", kind: "Financial control" }), minYears: null }, person()))
    .toMatchObject({ label: "unlikely", reason: "a different kind of work: Financial control" }));
it("never says unlikely for lack of information", () => {
  const unknown = person({ years: null, level: null, fields: new Set(), skills: new Set() });
  expect(fitOf({ title: "Controller", facts: facts({ field: "finance", level: "director" }), minYears: 12 }, unknown).label).toBe("possible");
});
it("goes by the years the posting was quoted on, not by numbers in its text", () =>
  // the description said "5 years" in passing; no minimum was quoted
  expect(fitOf({ title: "Engineer", facts: facts(), minYears: null }, person({ years: 0.4, level: "junior" })).label).not.toBe("unlikely"));
it("does not call a job unlikely for sharing no skill words", () =>
  expect(fitOf({ title: "Engineer", facts: facts({ required: ["Kotlin", "Ktor"] }), minYears: null }, person()).label).toBe("possible"));
it("orders likely before possible before unlikely", …); // three jobs in mixed order → bestFitFirst gives likely, possible, unlikely
it("chooses every likely job, and fills up to twenty", …); // 25 likely + 10 possible → 25 chosen; 3 likely + 30 possible → 20 chosen, the 17 best possible
it("chooses all of a short list", …);                    // 8 jobs → 8 chosen
it("always chooses hand-added jobs, on top of the floor", …); // 20 possible + 2 manual with fit null → 22 chosen
it("never chooses a job whose page couldn't be read, and takes the next instead", …); // 21 possible, the best one unreadable → 20 chosen without it
it("works out a candidate's level and fields from the CV and the wanted titles", …); // candidateFrom(cv with "Senior Product Manager", NOW, ["Product Manager"]) → level "senior", fields has "product"
```

- [ ] **Step 2: Run** `npx vitest run tests/job-fit.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `fitOf`, `bestFitFirst`, `chosen` and the new `candidateFrom`; delete the rarity-weight code and its constants.
- [ ] **Step 4: Use it in the scoring run.** In `evaluatePending`, `candidateFrom` gets `profileRec?.target_roles.primary`, and `sortByFit` builds each `FitJob` from `job.role` and `getPostingFacts` of the targets' URLs (one read, before the first sort). The log line "the best fits for your skills and experience first" stays. Add to `tests/evaluate-run.test.ts`:

```ts
it("scores the likeliest jobs first, by their postings' facts", …); // three targets whose facts make them unlikely, likely, possible → scored in the order likely, possible, unlikely
it("still scores every job", …);                                    // limit 99999, 3 targets → 3 evaluated
```

- [ ] **Step 5: Run** `npx vitest run tests/job-fit.test.ts tests/evaluate-run.test.ts` — Expected: PASS.
- [ ] **Step 6: Describe the new order** in `openwiki/workflows/evaluate.md`.
- [ ] **Step 7: Commit** — `feat: order jobs by their facts against the person`

---

### Task 7: Keeping each job's fit with it

**Files:**
- Create: `src/lib/fit-store.ts`
- Modify: `src/lib/user-match.ts` (end of `matchNewPostingsForUser`), `src/lib/tracker.ts` (`rejudgeJobs`), `web/lib/tracker.ts` (where a hand-added row is created, beside `manual: true`)
- Test: `tests/fit-store.test.ts`, `tests/e2e/fit-store.e2e.ts`, `tests/web-tracker.test.ts`, `tests/e2e/account.e2e.ts`

**Interfaces:**
- Consumes: `fitOf`, `chosen`, `candidateFrom` (Task 6); `getPostingFacts` (Task 4); `getProfile`, `getCV`.
- Produces:

```ts
/**
 * Work out the fit of every job on the user's list and which of them are chosen, and store what
 * changed. Returns how many rows changed. Without a CV nothing is changed.
 */
export async function refitJobs(userId: string): Promise<number>;
```

What it does:

- Every row gets `fit`, `fitReason` and `fitOrder` from `fitOf`, or nulls when its URL has no posting.
- `chosen` is worked out over the rows with status `Evaluated`; every other row is `chosen: false`. A row is `manual` by its own `manual` column, and `unreadable` when it has a `jdError` and no pasted `jdText`.
- A hand-added row is created with `chosen: true`, so it is in the set before the next refit.
- Rows are written in a few statements (see `fillPostingJDs`), and only where a value differs.
- The account export gives whole `Application` rows (`src/lib/account.ts`), so the label, reason and place are in it without a change. One assertion pins that.
- It is called at the end of `matchNewPostingsForUser` when the match's status is `ok`, and in `rejudgeJobs` after `rescoreJobs`. A failure is logged and never fails the caller.
- Facts read by the shared scan reach the lists this way: every scan is followed by a refresh for each active user, and a refresh runs the match.

- [ ] **Step 1: Write the failing tests.** `tests/fit-store.test.ts` (mocked `db`, `postings`, stores):

```ts
it("changes nothing without a CV", …);                       // getCV → null → 0, no writes
it("gives a job with no posting no label", …);               // url not in getPostingFacts → fit, fitReason, fitOrder null
it("writes only the rows that changed", …);                  // two rows already right, one wrong → 1
it("does not fail the match when it throws", …);             // in user-match: refitJobs rejects → match result unchanged, warning logged
```

`tests/e2e/fit-store.e2e.ts` (real Postgres; a made-up user with a CV, 25 postings with facts, 25 applications):

```ts
it("stores labels, reasons and the chosen mark", …);          // counts: likely L, chosen max(20, L); an "unlikely" row has its reason
it("never chooses a closed-out job", …);                      // set one likely row to Discarded → chosen false, and the count stays filled to 20 by the next
it("always chooses a hand-added job", …);                     // manual row with no posting → chosen true, fit null
it("follows the CV", …);                                      // save a CV with other years → refitJobs → labels differ
```

In `tests/web-tracker.test.ts`: `it("marks a hand-added job chosen from the start", …)` — the create call carries `chosen: true`. In `tests/e2e/account.e2e.ts`: the exported applications carry `fit`, `fitReason`, `fitOrder` and `chosen`.

- [ ] **Step 2: Run** `npx vitest run tests/fit-store.test.ts` and the e2e file against a `_test` database — Expected: FAIL.
- [ ] **Step 3: Implement** `refitJobs` and the two calls.
- [ ] **Step 4: Run** both again, plus `npx vitest run tests/background-refresh.test.ts tests/rescore.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat: keep each job's fit and the chosen set on the list`

---

### Task 8: The check

**Files:**
- Create: `src/lib/chooser-check.ts`, `scripts/check-chooser.ts`, `scripts/check-people/*.json` (ten or more), `openwiki/testing/chooser-check.md`
- Modify: `package.json` (script `"check:chooser": "tsx scripts/check-chooser.ts"`), `openwiki/testing/overview.md` (a link)
- Test: `tests/chooser-check.test.ts`

**Interfaces:**
- Consumes: `fitOf`, `chosen`, `candidateFrom`, `CHOSEN_FLOOR`; `readFactsFor`; `refitJobs`; `matchNewPostingsForUser`; `evaluatePending`.
- Produces:

```ts
export interface CheckedJob { score: number; fit: Fit | null; chosen: boolean }
export interface CheckedPerson { name: string; software: boolean; jobs: CheckedJob[] }
export interface CheckReport {
  line: number;                          // 4.0 or 4.2
  strong: number; strongChosen: number;  // over everyone
  people: Array<{ name: string; software: boolean; jobs: number; strong: number; strongChosen: number; chosen: number }>;
  meanChosen: number;
  unlikely: number; unlikelyGood: number; // labelled unlikely; of those, scored 3.6 or more
  /** Strong jobs found if the first 20, 30, 45 and 60 in order were scored. */
  foundAt: Record<20 | 30 | 45 | 60, number>;
}
export function measure(people: readonly CheckedPerson[], line: number): CheckReport;
export interface Verdict { counts: boolean; passed: boolean; why: string[] }
export function verdict(report: CheckReport): Verdict;
```

The numbers `verdict` uses, all from the spec:

| | |
|---|---|
| The check counts only if | every list has 100 jobs or more; 60 strong jobs or more in all; six people or more with three or more strong jobs, three of them not `software` |
| It passes only if | `strongChosen / strong >= 0.9`; every person with three or more strong jobs has `strongChosen / strong >= 2/3`; `meanChosen <= 30`; `unlikelyGood / unlikely <= 1/20` |

- [ ] **Step 1: Write the failing tests** in `tests/chooser-check.test.ts`:

```ts
it("counts strong jobs at the line given", …);            // scores 3.9, 4.0, 4.2 → strong 2 at 4.0, 1 at 4.2
it("passes at nine in ten", …);                           // built so strongChosen/strong = 0.9 → passed; 0.89 → not, why names it
it("fails when one person has under two in three", …);    // overall 0.95, one person 1 of 3 → not passed, why names the person
it("fails when the chosen sets average more than thirty", …);
it("fails when too many unlikely jobs were good", …);     // 2 of 20 → not passed; 1 of 20 → passed
it("does not count with a list under a hundred jobs", …); // counts false, why says which list
it("does not count without three people outside software who have three strong jobs", …);
it("reports what scoring the first 20, 30, 45 and 60 would have found", …);
```

- [ ] **Step 2: Run** `npx vitest run tests/chooser-check.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `measure` and `verdict`. Run again — Expected: PASS.
- [ ] **Step 4: Write the people.** Each file is `{ "name", "software": boolean, "profile": Profile, "cv": CV }`. At least ten; at least four with `software: false` (marketing, finance, design, sales or operations); 2 to 12 years of work by `yearsWorked`; home in an Indian city; preferences that take in remote work and other countries, so each list reaches 100 jobs. Add a test that every file passes `validateCandidateReadiness` and `validateMatchingReadiness` and that the set meets those counts.
- [ ] **Step 5: Write the script.** It prints the provider, the model and how many AI calls it is about to make, and does nothing without `--yes`.
  - `--stored`: on the database `DATABASE_URL` names, for each user with a CV, takes the scored jobs, reads the facts of their postings that have none (`--no-read` skips that), works out fit and the chosen set in memory, and prints the report at 4.0 and 4.2. It writes nothing to `Application`. This is the first look: with one kind of CV it always says "does not count".
  - `--people scripts/check-people`: refuses unless the database's name ends in `_test`. For each person it creates the user, profile and CV, runs `matchNewPostingsForUser`, keeps 200 of the list at random with a fixed seed, scores them all with `evaluatePending(userId, { limit: 200 })`, reads the missing facts, runs `refitJobs`, and reads the rows back. Then it prints both reports, the verdict, and exits 0 for passed, 1 for failed, 2 for "does not count".
- [ ] **Step 6: Write `openwiki/testing/chooser-check.md`:** what the check is for, how to make the `_test` database and copy `Posting` and `Portal` into it, the two commands, what each number means, and that it is run again before any change to `job-fit.ts`, `work-kinds.ts` or the facts prompt.
- [ ] **Step 7: Verify without the AI.** Run `npm run check:chooser -- --stored --no-read` on the local database.
  Expected: it prints "0 of N jobs have facts", a report, and "does not count", and exits 2.
- [ ] **Step 8: Commit** — `feat: a check for the chooser`
- [ ] **Step 9: Stop here and hand over.** The two real runs need the paid service and the owner's go: `--stored` (about 730 short calls), then `--people` (about 2,000 scores and as many short calls). Tuning the constants in `job-fit.ts` and `work-kinds.ts` against those runs is part of this task, and each tuning round ends with the whole test suite passing. If the check does not pass within 30 jobs a person, report the `foundAt` numbers to the owner; release 2 does not go out.
