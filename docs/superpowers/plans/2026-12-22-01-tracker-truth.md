# Tracker Truth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every tracked job shows when the user applied, whether the employer has taken the posting down, and when to follow up. It also offers an editable referral request and records outcomes so grades can later be measured against interviews.

**Architecture:**
- A two-miss rule in `src/lib/postings.ts` makes "closed" trustworthy.
- `updateApplicationStatus` stamps dates and writes an `ApplicationEvent` in one transaction.
- A pure `followUpState` function in `src/lib/follow-up.ts` decides nudges at read time (no scheduler).
- The dashboard row and expanded panel show the signals.
- A small CLI summarises outcomes by grade.

**Tech Stack:** TypeScript (ESM), Prisma 7.8 / Postgres, Next.js 15 (App Router), React, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-build-now-design.md` (Feature 1)

## Deviations from the design

- **Referral draft.** The template does not insert the report's "two strongest matches" into the
  message. They are shown as hints beside the editor. The report's reasons are written about the
  candidate in the third person, and pasting them into a first-person message would read badly.
- **Dismissing a follow-up nudge** sets `lastFollowUpAt` like "I followed up" does, but writes no
  event. Only real follow-ups count as outcomes.

## Global Constraints

- Migrations are additive only. This feature's migration is `prisma/migrations/20261222000001_tracker_truth/`.
- Copy is plain words; dates show as "9 Dec". Never "fake", never jargon.
- Each user can only read and change their own rows: every query filters on `userId`.
- Before each commit: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test`, `cd web && npm run lint && npx tsc --noEmit`.
- Never run migrations against production by hand. Pushing to `main` deploys and migrates.
- Constants in `src/lib/follow-up.ts`: `FOLLOW_UP_FIRST_DAYS = 7`, `FOLLOW_UP_REPEAT_DAYS = 7`, `FOLLOW_UP_MAX_NUDGES = 2`.
- A posting closes after `CLOSE_AFTER_MISSED_SCANS = 2` consecutive successful scans of its board that didn't list it.

## Review Focus

1. **Same status twice.** The user picks the status the row already has, e.g. a double click. Expect no new event and no date change. Test in Task 3.
2. **Status moved back.** Applied → Evaluated, e.g. a misclick. `appliedAt` keeps the first date, and nudges stop because the status isn't Applied. Tests in Tasks 3 and 4.
3. **Posting comes back after closing.** The board lists it again. `closedAt` clears and the notice disappears. Test in Task 2.
4. **Hand-added job, or a URL not in the corpus.** No closed notice ever, but nudges still work. Test in Task 6.
5. **Referral template copied unchanged.** Copy stays disabled while any placeholder remains. Test in Task 7.

---

### Task 1: Schema and migration

**Files:**
- Modify: `prisma/schema.prisma` (models `Application`, `Posting`; add `ApplicationEvent`)
- Create: `prisma/migrations/20261222000001_tracker_truth/migration.sql`

**Interfaces:**
- Produces:
  - `Application.appliedAt DateTime?`, `Application.statusChangedAt DateTime?`, `Application.lastFollowUpAt DateTime?`, `Application.events ApplicationEvent[]`
  - `Posting.missedScans Int @default(0)`, `Posting.closedAt DateTime?`
  - model `ApplicationEvent` exactly as in the design doc's Data model section. FK to `Application(id)` with `ON DELETE CASCADE`; indexes `(userId, at)` and `(applicationId)`.

- [ ] **Step 1: Edit `prisma/schema.prisma`.** Add the fields and model above. Put doc comments on each field in the house style: a `///` line saying what it means.
- [ ] **Step 2: Write `migration.sql` by hand,** following `20261221000001_add_application_location_notes`:
  - `ALTER TABLE "Application" ADD COLUMN …` for the three nullable `TIMESTAMP(3)` columns.
  - `ALTER TABLE "Posting" ADD COLUMN "missedScans" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "closedAt" TIMESTAMP(3);`
  - `CREATE TABLE "ApplicationEvent" (...)` with `"id" UUID NOT NULL DEFAULT gen_random_uuid()`, `"kind" TEXT NOT NULL`, `"fromStatus" "AppStatus"`, `"toStatus" "AppStatus"`, `"scoreNumeric" DOUBLE PRECISION`, `"recommendation" TEXT`, `"at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP`, plus the FK and both indexes.
  - No backfill. The real applied date of existing rows is unknown, so they stay null.
- [ ] **Step 3: Check the schema matches the SQL.**
  Run: `npx prisma validate && npx prisma generate && npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --script --shadow-database-url "$SHADOW_DATABASE_URL"`
  Expected: validate passes, and the diff script is empty (`-- This is an empty migration.`). The shadow database must be a disposable local Postgres database, never production.
- [ ] **Step 4: Typecheck.** Run: `npm run typecheck && (cd web && npx tsc --noEmit)`. Expected: exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add prisma/schema.prisma prisma/migrations/20261222000001_tracker_truth
  git commit -m "feat(tracker): add applied/follow-up dates, posting close tracking and an event log"
  ```

### Task 2: Close a posting only after two missed scans

**Files:**
- Modify: `src/lib/postings.ts` (`upsertPostings` ON CONFLICT clause; `deactivatePostingsNotSeenSince`)
- Test: `tests/postings.test.ts` (new)

**Interfaces:**
- Consumes: `Posting.missedScans` and `Posting.closedAt` (Task 1).
- Produces:
  - `export const CLOSE_AFTER_MISSED_SCANS = 2`
  - `deactivatePostingsNotSeenSince(scanStartedAt: Date, companies?: string[]): Promise<number>`. The signature is unchanged; it now returns the number of postings **closed** this run.

- [ ] **Step 1: Write the failing tests.** Mock `../src/lib/db.js` with `posting.updateMany` and `$executeRaw`, as `tests/web-tracker.test.ts` does.
  ```ts
  it("counts a miss instead of closing on the first missed scan", async () => {
    vi.mocked(db.posting.updateMany)
      .mockResolvedValueOnce({ count: 5 } as never)   // misses counted
      .mockResolvedValueOnce({ count: 0 } as never);  // none reached the limit
    const closed = await deactivatePostingsNotSeenSince(SCAN_START, ["stripe"]);
    expect(closed).toBe(0);
    expect(vi.mocked(db.posting.updateMany).mock.calls[0][0]).toEqual({
      where: { active: true, lastSeenAt: { lt: SCAN_START }, company: { in: ["stripe"] } },
      data: { missedScans: { increment: 1 } },
    });
  });
  it("closes postings that reached two misses, stamping closedAt", async () => {
    vi.mocked(db.posting.updateMany)
      .mockResolvedValueOnce({ count: 3 } as never)
      .mockResolvedValueOnce({ count: 2 } as never);
    expect(await deactivatePostingsNotSeenSince(SCAN_START, ["stripe"])).toBe(2);
    const close = vi.mocked(db.posting.updateMany).mock.calls[1][0];
    expect(close.where).toEqual({
      active: true,
      missedScans: { gte: CLOSE_AFTER_MISSED_SCANS },
      company: { in: ["stripe"] },
    });
    expect(close.data).toEqual({ active: false, closedAt: expect.any(Date) });
  });
  it("re-opens a posting the board lists again", async () => {
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);
    await upsertPostings([JOB], new Date());
    const sql = (vi.mocked(db.$executeRaw).mock.calls[0][0] as unknown as string[]).join("?");
    expect(sql).toContain('"missedScans" = 0');
    expect(sql).toContain('"closedAt" = NULL');
    expect(sql).toContain("active = true");
  });
  ```
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/postings.test.ts`. Expected: FAIL; the first `updateMany` call still sets `active: false`.
- [ ] **Step 3: Implement.** Make `deactivatePostingsNotSeenSince` two `updateMany` calls: first increment, then close, both scoped by `companies` the same way they are today. Add `"missedScans" = 0, "closedAt" = NULL` to the `ON CONFLICT … DO UPDATE SET` list. Update the file's header comment and the function doc to describe the two-miss rule.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/postings.test.ts`. Expected: PASS. Then run `npm run test`. Expected: all pass, since `global-scan` still reads the returned number as "retired".
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/postings.ts tests/postings.test.ts
  git commit -m "fix(scan): close a posting only after two missed scans of its board"
  ```

### Task 3: Stamp dates and log an event on every status change

**Files:**
- Modify: `web/lib/tracker.ts` (`updateApplicationStatus`)
- Modify: `web/app/api/applications/route.ts` (PATCH: use the new return value and include `appliedAt` in the JSON response)
- Test: `tests/web-tracker.test.ts` (add a `describe("status changes")`)

**Interfaces:**
- Consumes: Task 1 fields and `ApplicationEvent`.
- Produces:
  - `export const APPLIED_OR_LATER: AppStatus[] = [Applied, Responded, Interview, Offer]` in `web/lib/tracker.ts`
  - `updateApplicationStatus(opts: { userId; num?; reportNumber?; newStatus: AppStatus }): Promise<{ appliedAt: Date | null } | null>`. It returns `null` when no row matches; this replaces `false`.
  - The PATCH response for a status change becomes `{ ok: true, appliedAt: string | null }`.

- [ ] **Step 1: Write the failing tests.** Extend the db mock with `application.findFirst`, `application.update`, `applicationEvent.create` and `$transaction: vi.fn(async (fn) => fn(db))`.
  ```ts
  it("stamps appliedAt the first time a job moves to Applied and logs the change with its grade", ...)
    // findFirst → { id: ROW_ID, status: "Evaluated", appliedAt: null, scoreNumeric: 4.3, recommendation: "APPLY_NOW" }
    // expect update data to include { status: "Applied", statusChangedAt: any Date, appliedAt: any Date }
    // expect applicationEvent.create data toEqual { userId: USER, applicationId: ROW_ID, kind: "status",
    //   fromStatus: "Evaluated", toStatus: "Applied", scoreNumeric: 4.3, recommendation: "APPLY_NOW" }
  it("keeps the first applied date when the job moves on to Interview", ...)
    // findFirst → status "Applied", appliedAt: D1  ⇒ update data has no appliedAt key; event Applied→Interview
  it("keeps appliedAt when a job is moved back to Evaluated", ...)
    // status Applied, appliedAt D1 → Evaluated ⇒ no appliedAt key in data; event logged
  it("writes nothing when the status is unchanged", ...)
    // findFirst → status "Applied" ; newStatus Applied ⇒ update and event NOT called; returns { appliedAt: D1 }
  it("only touches the signed-in user's row", ...)
    // findFirst called with where { id: ROW_ID, userId: USER }; returns null ⇒ result null, nothing written
  ```
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/web-tracker.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Resolve the id as today. Then do `findFirst({ where: { id, userId }, select: { id, status, appliedAt, scoreNumeric, recommendation } })`. If the status is unchanged, return early. Otherwise run one `db.$transaction(async (tx) => …)` that updates the row (`status`, `statusChangedAt: now`, plus `appliedAt: now` only when it's null and `newStatus ∈ APPLIED_OR_LATER`) and creates the event. Keep the `userId` scoping comment. In the route, map `null` → 404 as today, and return `appliedAt?.toISOString() ?? null`.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/web-tracker.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add web/lib/tracker.ts web/app/api/applications/route.ts tests/web-tracker.test.ts
  git commit -m "feat(tracker): record when a job was applied to and log every status change"
  ```

### Task 4: Follow-up rules

**Files:**
- Create: `src/lib/follow-up.ts` (pure, no imports, so client components can use it)
- Test: `tests/follow-up.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const FOLLOW_UP_FIRST_DAYS = 7;
  export const FOLLOW_UP_REPEAT_DAYS = 7;
  export const FOLLOW_UP_MAX_NUDGES = 2;
  export interface FollowUpInput {
    status: string;                       // AppStatus name, e.g. "Applied"
    appliedAt: string | Date | null;
    lastFollowUpAt: string | Date | null;
    postingClosedAt: string | Date | null;
  }
  export interface FollowUpState { due: boolean; nudge: 1 | 2 | null; message: string | null; dueSince: Date | null }
  export function followUpState(input: FollowUpInput, now: Date): FollowUpState;
  ```
  Rule:
  - Not due unless `status === "Applied"`, `appliedAt` is set, and `postingClosedAt` is null.
  - `base` is `lastFollowUpAt` if it is on or after `appliedAt`, else `appliedAt`.
  - `dueSince` = `base` + (`lastFollowUpAt` counted ? REPEAT : FIRST) days.
  - `cutoff` = `appliedAt` + FIRST + REPEAT × (MAX − 1) + REPEAT days, which is 21 days.
  - Due when `dueSince ≤ now < cutoff`.
  - `nudge` is 1 without a counted follow-up and 2 with one.
  - Messages, exact copy:
    - nudge 1: "No reply after a week. A short, polite follow-up is worth sending."
    - nudge 2: "Still no reply. One last follow-up is reasonable; after that, put your energy elsewhere."

- [ ] **Step 1: Write the failing tests.** Use `const DAY = 86_400_000` and `APPLIED = new Date("2026-12-01T10:00:00Z")`. Test names and expectations:
  - `"isn't due before a week has passed"`: now = applied + 6d 23h ⇒ `due: false`
  - `"is due a week after applying"`: now = applied + 7d ⇒ `due: true, nudge: 1`, message as above
  - `"moves the next nudge a week past the follow-up"`: last = applied + 8d; now = applied + 14d ⇒ `due: false`; now = applied + 15d ⇒ `due: true, nudge: 2`
  - `"stops nudging three weeks after applying"`: now = applied + 21d, no follow-up ⇒ `due: false`
  - `"never nudges once the employer replied or the job closed"`: status "Responded" ⇒ false; status "Applied" with `postingClosedAt` set ⇒ false
  - `"ignores a follow-up recorded before the current application date"`: last = applied − 3d; now = applied + 7d ⇒ `due: true, nudge: 1`
  - `"isn't due without an applied date"`: status "Applied", `appliedAt: null` ⇒ false
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/follow-up.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `followUpState`** to the rule above.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/follow-up.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/follow-up.ts tests/follow-up.test.ts
  git commit -m "feat(tracker): decide when a follow-up is due"
  ```

### Task 5: Follow-up and referral actions in the API

**Files:**
- Modify: `web/lib/tracker.ts` (add `recordFollowUp`, `recordReferralDraft`)
- Modify: `web/app/api/applications/route.ts` (PATCH accepts `followUp` and `referralCopied`)
- Test: `tests/web-tracker.test.ts`

**Interfaces:**
- Consumes: `APPLICATION_ID_RE` (existing), `ApplicationEvent`.
- Produces:
  - `recordFollowUp(opts: { userId: string; num: string; action: "done" | "dismiss" }): Promise<Date | null>`. It returns the new `lastFollowUpAt`, or null when no Applied row of this user matches.
  - `recordReferralDraft(opts: { userId: string; num: string }): Promise<boolean>`
  - PATCH body gains `followUp?: "done" | "dismiss"` and `referralCopied?: true`. These are additional ways to update besides `newStatus`, `notes` and `jdText`, and both need `num`. The response for `followUp` is `{ ok: true, lastFollowUpAt: string }`.

- [ ] **Step 1: Write the failing tests.**
  - `"recording a follow-up stamps the date and logs it"`: `updateMany` where `{ id, userId, status: "Applied" }`, data `{ lastFollowUpAt: Date }`. The event has `kind: "follow_up"`, `toStatus: null` and `fromStatus: null`.
  - `"dismissing a nudge stamps the date without logging an outcome"`: `applicationEvent.create` is not called.
  - `"a follow-up on a job that isn't Applied does nothing"`: `updateMany` count 0 ⇒ null, no event.
  - `"a copied referral draft is logged for the user's own row only"`: `findFirst` where `{ id, userId }` ⇒ event `kind: "referral_draft"`. If `findFirst` returns null ⇒ false and no event.
  - `"both reject a malformed id without querying"`.
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/web-tracker.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement both functions and the route branches.** Validate `followUp ∈ {"done","dismiss"}` (otherwise 400 "Unknown follow-up action.") and `referralCopied === true`. Update the "Send newStatus, notes or jdText to update." message to list the new fields.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/web-tracker.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add web/lib/tracker.ts web/app/api/applications/route.ts tests/web-tracker.test.ts
  git commit -m "feat(tracker): record follow-ups and copied referral requests"
  ```

### Task 6: Return dates and the closed notice with each application

**Files:**
- Modify: `web/lib/types.ts` (`Application`)
- Modify: `web/lib/tracker.ts` (`readApplications`)
- Test: `tests/web-tracker.test.ts`

**Interfaces:**
- Produces, on the `Application` view type:
  - `appliedAt: string | null`
  - `lastFollowUpAt: string | null`
  - `postingClosedAt: string | null`. This is the ISO date the employer's board stopped listing it: `Posting.closedAt ?? Posting.lastSeenAt` when the matched posting is inactive, else null.

- [ ] **Step 1: Write the failing tests.** Mock `application.findMany` (one page) and `posting.findMany`.
  - `"shows when a tracked job was taken down"`: the posting `{ url, active: false, closedAt: C }` ⇒ `postingClosedAt === C.toISOString()`.
  - `"falls back to the last time it was seen for postings closed before this release"`: `closedAt: null`, `lastSeenAt: L` ⇒ `L.toISOString()`.
  - `"a hand-added job outside the corpus never shows as taken down"`: no posting row ⇒ `postingClosedAt: null`; `appliedAt` still mapped.
  - `"looks up postings once per page, not once per row"`: `posting.findMany` is called once with `url: { in: [...] }` holding the page's non-empty urls.
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/web-tracker.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** After the page query, do one `db.posting.findMany({ where: { url: { in: urls } }, select: { url: true, active: true, closedAt: true, lastSeenAt: true } })` into a `Map`, then map the three fields as ISO strings.
- [ ] **Step 4: Run the tests and see them pass**, then type-check web. Run: `npx vitest run tests/web-tracker.test.ts && (cd web && npx tsc --noEmit)`. Expected: PASS and exit 0. Fix any component that builds `Application` objects by hand.
- [ ] **Step 5: Commit.**
  ```bash
  git add web/lib/types.ts web/lib/tracker.ts tests/web-tracker.test.ts
  git commit -m "feat(tracker): return applied, follow-up and taken-down dates with each job"
  ```

### Task 7: Referral draft text

**Files:**
- Create: `web/lib/referral-draft.ts`
- Test: `tests/referral-draft.test.ts`

**Interfaces:**
- Consumes: `ScoreDimensionView` from `web/lib/types.ts`.
- Produces:
  ```ts
  export const REFERRAL_FIT_PLACEHOLDER = "[One line on why you're a fit, in your own words]";
  export const REFERRAL_PLACEHOLDERS = ["[Name]", REFERRAL_FIT_PLACEHOLDER, "[Your name]"] as const;
  export function buildReferralDraft(o: { company: string; role: string; senderName: string | null }): string;
  export function canCopyReferral(text: string): boolean;          // false if empty or any placeholder remains
  export function referralHints(dimensions: ScoreDimensionView[] | undefined): string[]; // up to 2 reasons, score ≥ 4, highest first
  ```
  The template, as exact copy, with `{…}` filled in and `[Your name]` used when `senderName` is null:
  ```
  Hi [Name],

  I'm applying for the {role} role at {company} and wanted to ask whether you'd be open to referring me, or pointing me to the right person on the team.

  [One line on why you're a fit, in your own words]

  Happy to send my résumé or answer any questions. Thanks for considering it!

  {senderName}
  ```

- [ ] **Step 1: Write the failing tests.**
  - `"fills in the company, role and the sender's name"`
  - `"keeps a name placeholder when the sender's name is unknown"`
  - `"can't be copied until every placeholder is replaced"`: the raw draft ⇒ false; with only `[Name]` replaced ⇒ false; with all three replaced ⇒ true; `"   "` ⇒ false.
  - `"suggests the two strongest report reasons, strongest first"`: dims scored 5, 3, 4, 4.5 ⇒ the reasons of 5 and 4.5. No dims ⇒ `[]`.
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/referral-draft.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the three functions.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/referral-draft.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add web/lib/referral-draft.ts tests/referral-draft.test.ts
  git commit -m "feat(tracker): draft an editable referral request"
  ```

### Task 8: Show it on the dashboard

**Files:**
- Create: `web/components/tracker-signals.tsx`
- Create: `web/components/referral-draft.tsx`
- Modify: `web/components/dashboard.tsx` (`AppRow`, `Rows`, `RowHandlers`, `changeStatus`, plus new handlers)
- Modify: `web/lib/utils.ts` (add `formatShortDate`)

**Interfaces:**
- Consumes: `followUpState` (Task 4); PATCH `followUp` and `referralCopied` (Task 5); `appliedAt`, `lastFollowUpAt` and `postingClosedAt` (Task 6); `buildReferralDraft`, `canCopyReferral` and `referralHints` (Task 7).
- Produces:
  - `formatShortDate(iso: string): string`, which gives "9 Dec" using `toLocaleDateString("en-GB", { day: "numeric", month: "short" })`.
  - `RowSignal({ app }: { app: Application })`. It's one line under the role and shows at most one signal, in this priority order:
    1. The closed notice, in yellow: "Taken down from the employer's site around {date}".
    2. A follow-up when one is due: "Follow-up due".
    3. "Applied {date}".
  - `TrackerActions({ app, onChangeStatus, onFollowUp })`, shown in the expanded panel above notes:
    - When `postingClosedAt` is set and the status isn't Discarded or Rejected, the closed notice plus a "Mark as closed" button, which calls `onChangeStatus(app, "Discarded")`.
    - When a follow-up is due, its message plus the buttons "I followed up" (`onFollowUp(app, "done")`) and "Not now" (`onFollowUp(app, "dismiss")`).
  - `ReferralDraft({ app, senderName, onCopied })`. It's an "Ask for a referral" button, shown only when `recommendation ∈ {APPLY_NOW, APPLY_WITH_TWEAKS}`, that opens a textarea pre-filled by `buildReferralDraft`. It has "From your report" hints from `referralHints`, and a "Copy" button that is disabled until `canCopyReferral` passes. Copy uses `navigator.clipboard.writeText` and then calls `onCopied(app.num)`; the toast says "Copied. Paste it into your message to them."
  - In the dashboard:
    - `RowHandlers` gains `onFollowUp(app, action)` and `onReferralCopied(num)`.
    - `changeStatus` stores `appliedAt` from the PATCH response.
    - `onFollowUp` stores `lastFollowUpAt` from its response.
    - The sender name comes from `useSession().data?.user?.name ?? null`.

- [ ] **Step 1: Build the components and wire them in** as described. Keep `AppRow` memoised. New props must be stable callbacks (`useCallback`), as the existing ones are.
- [ ] **Step 2: Lint and typecheck.** Run: `cd web && npm run lint && npx tsc --noEmit`. Expected: exit 0.
- [ ] **Step 3: Check in the running app.** Start the local stack (`docker compose up -d`; recreate `app` with `--renew-anon-volumes` if dependencies changed). Use a throwaway user and set the dates through SQL on the **local** database. Check each of these and take a screenshot:
  - (a) a job moved to Applied shows "Applied {today}"
  - (b) with `appliedAt` set 8 days back, the row shows "Follow-up due"; "I followed up" clears it and a `follow_up` event row exists
  - (c) with its posting set `active=false, closedAt=now()`, the closed notice shows; "Mark as closed" moves the job to Discarded
  - (d) for an APPLY_NOW job, Copy stays disabled until the placeholders are replaced, then copies and logs `referral_draft`

  Expected: all four, and no errors in the browser console. Delete the throwaway user's rows afterwards.
- [ ] **Step 4: Commit.**
  ```bash
  git add web/components/tracker-signals.tsx web/components/referral-draft.tsx web/components/dashboard.tsx web/lib/utils.ts
  git commit -m "feat(dashboard): show applied dates, taken-down notices, follow-up nudges and referral drafts"
  ```

### Task 9: Outcomes by grade

**Files:**
- Create: `src/lib/outcomes.ts`
- Create: `src/cli/outcomes.ts`
- Modify: `package.json` (script `"outcomes": "tsx src/cli/outcomes.ts"`)
- Test: `tests/outcomes.test.ts`

**Interfaces:**
- Consumes: `ApplicationEvent` (Task 1).
- Produces:
  ```ts
  export interface OutcomeEvent { applicationId: string; toStatus: string | null; recommendation: string | null; at: Date }
  export interface OutcomeRow { grade: string; applied: number; replied: number; interviewed: number; offered: number }
  export function summariseOutcomes(events: OutcomeEvent[]): OutcomeRow[];
  ```
  How it groups:
  - Each application's **grade** is the `recommendation` on its first event with `toStatus = "Applied"`. Applications with no such event are skipped.
  - A missing recommendation counts as "Unscored".
  - **replied**: any later event with `toStatus ∈ {Responded, Interview, Offer, Rejected}`.
  - **interviewed**: `toStatus ∈ {Interview, Offer}`.
  - **offered**: `toStatus = Offer`.
  - Rows are ordered APPLY_NOW, APPLY_WITH_TWEAKS, MONITOR, SKIP, Unscored.

  The CLI reads every `status` event, optionally filtered with `--user <id>`. It prints a table with rates as percentages and exits 0 with "No applications recorded yet." when there's nothing to show.

- [ ] **Step 1: Write the failing tests.**
  - `"groups each application by its grade when applied"`
  - `"counts a rejection as a reply but not an interview"`
  - `"skips jobs that were never applied to"`
  - `"uses the grade at application time even if the job was re-scored later"`: two Applied events with different recommendations ⇒ the first wins.
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/outcomes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `summariseOutcomes` and the CLI. Follow `src/cli/scan-portals.ts` for `closeDb` and the fatal-error handling.
- [ ] **Step 4: Run the tests and see them pass**, then run the CLI against the local database. Run: `npx vitest run tests/outcomes.test.ts && npm run outcomes`. Expected: PASS, then a table or "No applications recorded yet."
- [ ] **Step 5: Run all the checks.** Run: `npm run format:check && npm run lint && npm run typecheck && npm run test && (cd web && npm run lint && npx tsc --noEmit)`. Expected: all exit 0.
- [ ] **Step 6: Commit.**
  ```bash
  git add src/lib/outcomes.ts src/cli/outcomes.ts package.json tests/outcomes.test.ts
  git commit -m "feat(tracker): summarise outcomes by the grade at application time"
  ```
