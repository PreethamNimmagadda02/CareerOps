# Satisfying Interactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything on the dashboard moves, closes and lands smoothly, a status change shows at once and can be undone, and windows on phones rise from the bottom and are swiped away.

**Architecture:** Things that open and close use CSS transitions with `@starting-style`, so they turn round from where they are. Rows and notices that change place use one "measure, change, play back" helper on `Element.animate`. The swipe is a small touch handler with a sampled spring. All decisions (when a pull starts, where a row glides from, what an answer from the server means) are pure functions in `web/lib`, tested without a browser.

**Tech Stack:** TypeScript, React 19, Next.js 15, Tailwind 3, Prisma 7, vitest, Playwright (Chromium and WebKit) for the browser checks.

**Spec:** `docs/superpowers/specs/2026-12-31-satisfying-interactions-design.md`

## Global Constraints

- No new dependency. The dashboard's script grows by at most 6 kB compressed.
- An animation that has ended leaves no transform, filter or opacity behind.
- Nothing placed against the window (menus, windows) is drawn inside something that moves.
- No click waits for an animation.
- Less motion asked for: short fades only; a window still follows the finger.
- Rows stay table rows.
- Timings: rows and phone windows `--spring` 0.4 s; closing 180–200 ms; menu 120 ms; release spring response 0.3 s without bounce; stretch 0.55; pull starts after 10 px; phones are narrower than 640 px; Undo stays 8 s.
- `web/components` is indented by hand; prettier covers `src/**` and `tests/**` only.

## Review Focus

- The list is reloaded, or scores come in, while a status change is being saved: the row doesn't flip back. (Task 4)
- A second finger, a turned phone or a lost touch in the middle of a pull: the window springs back and works on. (Task 6)
- Undo after the job is gone or the session has ended: the notice says so, and the row shows what is saved. (Task 4)
- A stored report without the known heading: shown whole, nothing cut. (Task 8)
- A row that wasn't drawn before the change (past "Show more"): it fades in, it doesn't fly across the page. (Task 3)

---

### Task 1: The server names a status change, and can take it back

**Files:** Modify `web/lib/tracker.ts` (`updateApplicationStatus`), `web/app/api/applications/route.ts` (PATCH), `tests/web-tracker.test.ts`, `tests/web-applications-route.test.ts`.

**Interfaces — Produces:**

- `StatusNow = { status: AppStatus; appliedAt: Date | null; changeId: string | null }`; `updateApplicationStatus(opts): Promise<StatusNow | null>`. `changeId` is the event this call wrote, null when it wrote none.
- `undoStatusChange(opts: { userId: string; num: string; changeId: string }): Promise<(Omit<StatusNow, "changeId"> & { undone: boolean }) | null>`.
- PATCH answers a `newStatus` with `{ ok, status, appliedAt, changeId }`, and `{ num, undoChange: "<changeId>" }` with `{ ok, undone, status, appliedAt }`.

- [ ] Tests for `updateApplicationStatus`: the answer carries the new status and the event's id; the same status again gives `changeId: null`; a lost race gives the status the job has now with `changeId: null`. The event's `at` equals the job's `appliedAt` when this change set it.
- [ ] Tests for `undoStatusChange`: Evaluated → Applied undone gives Evaluated, `appliedAt: null`, and the event is deleted; Evaluated → Applied where `appliedAt` was set by an older change keeps that date; not the job's latest status event → `undone: false`, nothing written, current status returned; the job's status isn't the event's `toStatus` → the same; another user's or a missing job → null; an event without `fromStatus` → `undone: false`.
- [ ] Route tests: both answers; `undoChange` that isn't a UUID, or without `num` → 400; a missing job → 404.
- [ ] Run them: they fail. Implement: write `at: now` on the event, so "this change set the date" is `appliedAt` equal to `at`. `undoStatusChange` runs in one transaction: the job's two latest status events, then `updateMany` guarded by the status, then the event's delete. `statusChangedAt` goes back to the event before, or null.
- [ ] Run them: they pass. Commit `feat(tracker): a status change can be taken back`.

### Task 2: Things that open and close

**Files:** Create `web/lib/motion.ts`, `web/lib/use-leaving.ts`, `tests/web-motion.test.ts`. Modify `web/app/globals.css`, `web/tailwind.config.ts`, `web/components/ui/modal.tsx`, `web/components/referral-draft.tsx`, `web/components/your-data.tsx`, `web/components/new-for-you.tsx`, `web/components/status-menu.tsx`, `tests/tailored-review-ui.test.ts` (import path), `tests/new-for-you.test.ts`.

**Interfaces — Produces:**

- `isCalm(): boolean`; `springCurve(): string` (the `--spring` of the page, for `Element.animate`).
- `Phase`, `nextPhase(phase, open)` move here from `modal.tsx`; `useLeaving(open: boolean, ms: number): Phase`; `useLast<T>(value: T, open: boolean): T` (what it was when last open).
- CSS: `.expand` (clips always) and `.fold` (clips only while leaving), both grid rows 0fr ↔ 1fr by transition, `[data-leaving]` closes in 200 ms and takes its top margin along.

- [ ] Tests: `nextPhase` as today from its new place; "New for you" still draws its list in the leaving phase after the items are gone, hidden from screen readers; the role is on its own line on phones (`flex-col sm:flex-row`, `line-clamp-2`).
- [ ] Implement. `.expand` opens with `@starting-style`. The status menu becomes a manual popover (`popover="manual"`, `showPopover()`), which draws it above the page wherever its row is, and leaves in 120 ms. The referral message, the "delete my account" form and "New for you" use the leaving phase.
- [ ] Reduced motion: these become opacity fades of 200 ms or less.
- [ ] Run the three test files. Commit `feat(ui): what opens also closes the way it came`.

### Task 3: Rows and notices that change place

**Files:** Create `web/lib/glide.ts`, `web/lib/use-glide.ts`, `tests/web-glide.test.ts`. Modify `web/components/dashboard.tsx` (rows get `data-glide`), `web/components/ui/toast.tsx`; create `web/lib/notices.ts`, `tests/web-notices.test.ts`.

**Interfaces — Produces:**

- `Place = { top: number; height: number }`; `Glide = { key: string; from: number; to: number; fade: boolean }`.
- `glides(before: Map<string, Place>, after: Map<string, Place>, view: { top: number; bottom: number }): Glide[]`.
- `useGlide(ref): (lead?: string) => void` — call it just before the state change; the next commit is played back. `lead` is the row drawn above the others.
- `ToastInput` gains `key?: string` (replaces the notice with that key) and `action?: { label: string; run: () => void }`; the context gains `dismiss(key: string)`.
- `placeNotice(list, notice)`, `remainingAfter(started, held, duration, now)`.

- [ ] Tests for `glides`: a row that moved 200 px down glides from −200 to 0; moves under 1 px give nothing; both places outside the view give nothing; a row that goes far below the view ends just under its edge, not at its place; one that comes from far above starts just above the edge; a row without a place before fades; one without a place after gives nothing.
- [ ] Tests for notices: the same key replaces in place; a held notice keeps its remaining time, at least 2 s; with less than that left it gets 2 s.
- [ ] Implement `useGlide` with `Element.animate` on `transform` only, 400 ms, `springCurve()`; a new glide measures where things are now, so it goes on from there. The lead row gets its own background and layer while it moves.
- [ ] The dashboard calls it for "Show n new scores in order", "Group by status", and scores that arrive while nobody uses the list.
- [ ] Notices: the action button, 8 s with an action, held while the pointer or the focus is on them, leave in 180 ms the way they came, the others glide. `Ctrl+Z`/`⌘Z` runs the newest action, except in a text box; the button carries `aria-keyshortcuts` and a line for screen readers.
- [ ] Run both test files. Commit `feat(ui): rows and notices glide to their new place`.

### Task 4: A status change shows at once, with Undo

**Files:** Create `web/lib/status-changes.ts`, `tests/web-status-changes.test.ts`. Modify `web/components/dashboard.tsx`, `web/components/status-menu.tsx` (no `saving`).

**Interfaces — Consumes:** Task 1's PATCH answers, Task 3's `useGlide` and notices. **Produces:**

- `Shown = { status: string; appliedAt: string | null }`; `Outcome = { state: "saved" } | { state: "elsewhere"; status: string } | { state: "failed"; message: string }`.
- `statusChanges({ save, undo, show })` → `{ change(job: { num } & Shown, status): Promise<Outcome>; undo(num): Promise<Outcome>; overlay(apps: Application[]): Application[] }`.
- `focusAfterMove({ before, after, num, onScreen }): string | null` — the job whose status button gets the focus.

- [ ] Tests: `show` is called before `save` is; two quick changes to one job are saved in order, and the first answer doesn't show over the second change; two jobs are saved side by side; a failed save shows what is saved; a failed second change shows the first; "elsewhere" when the answer has another status, and that one is shown; undo waits for the save, then sends its `changeId`, and shows the state before; undo of a change that wasn't saved sends nothing; `undone: false` gives "elsewhere"; a 404 on undo gives "failed" and shows what is saved; `overlay` keeps an unsaved change on rows read meanwhile, and lets them through once it is saved.
- [ ] Tests for `focusAfterMove`: on the screen → the job; off the screen → the job that took its place; the last of the list → the one before it; an empty list → null.
- [ ] Implement, and use it in the dashboard: glide, the notice "Moved to Applied" with Undo (key `status-<num>`), points, numbers and alerts refreshed after the save. An opened job whose new place is below the drawn rows closes.
- [ ] Run the test file. Commit `feat(dashboard): status changes show at once and can be undone`.

### Task 5: An opened job folds shut

**Files:** Modify `web/components/dashboard.tsx`; create `web/lib/keep-place.ts`.

**Interfaces — Produces:** `keepPlace(element: Element): () => void` — returns the correction to call after the change.

- [ ] The details' row stays for 200 ms with `data-leaving`, without being reachable (`inert`). Opening another job: one below the clicked row folds, one above goes at once and the page is scrolled so that the clicked row stays.
- [ ] Checked in the browser (Task 10): the clicked row moves less than 2 px when the page can scroll.
- [ ] Commit `feat(dashboard): an opened job folds shut`.

### Task 6: Windows on phones

**Files:** Create `web/lib/sheet-drag.ts`, `web/lib/use-sheet-drag.ts`, `tests/web-sheet-drag.test.ts`. Modify `web/components/ui/modal.tsx`, `web/app/globals.css`, `web/components/tailored-resume-modal.tsx`, `web/components/add-job-dialog.tsx`, `tests/tailored-review-ui.test.ts`.

**Interfaces — Produces:**

- `pullOrScroll({ dx, dy, onHead, scrolled }): "pull" | "scroll" | "wait"`; `velocity(samples: { y: number; at: number }[]): number` (px/ms, last 100 ms); `restsAt(y, v)`; `release({ y, v, height }): "close" | "open"`; `stretch(over, height)`; `springPath({ from, to, velocity, response? }): { at: number[]; duration: number }`.
- `useSheetDrag({ panel, scrim, onClose })`.

- [ ] Tests: 9 px down waits, 11 px pulls; 11 px down and 12 px sideways scrolls; content that is scrolled scrolls, on the head it pulls; up on the content scrolls; a slow pull of 40% opens again, of 60% closes; a flick of 1 px/ms at 10% closes; 60% pulled but moving up opens; `stretch` grows and stays under the height; `springPath` starts at `from`, ends at `to`, its first step follows the velocity, and it never passes `to` from a standing start.
- [ ] Implement with non-passive touch listeners: a pull holds the page's own scrolling from its first move. A second finger, `touchcancel` or a resize lets go without closing. On release to close, `onClose` is called at once (inside `flushSync`); if the window is still open after it, it springs back, otherwise it goes on down at the finger's speed.
- [ ] Below 640 px: full width, at the bottom, `max-h-[92dvh]`, round top corners, a handle, its background going on under the edge. Rising 0.4 s `--spring`, leaving 200 ms. From 640 px: today's card and timings, by transition.
- [ ] `Modal` moves the focus in when nothing inside took it, and back to the opener; the résumé's own copy of that goes. "Track a job you found" keeps what was typed until the job is added.
- [ ] Run both test files. Commit `feat(ui): windows on phones rise from the bottom and are swiped away`.

### Task 7: Scores that land

**Files:** Modify `web/components/ui/count-up.tsx` (export `useCountUp`), `web/components/status-badge.tsx`, `web/components/dashboard.tsx`, `web/components/launch-pad.tsx`, `web/components/landing-preview.tsx`, `web/components/onboarding/onboarding-flow.tsx`, `web/lib/live-scores.ts`, `tests/web-live-scores.test.ts`.

**Interfaces — Produces:** `useCountUp(value, { from?, duration?, delay? }): number`; `landingDelays(rows: string[], scored: string[]): Map<string, number>` (ms, in the order of the rows, 40 apart, 400 at most); `ScoreBadge` gains `landing?: number`.

- [ ] Tests: delays follow the rows' order, step by 40, stop at 400; a scored job that isn't in the list gets none.
- [ ] Implement: 500 ms, only for scores that arrive after the page is there; the verdict fades in with the same delay. The three local copies of `useCountUp` go.
- [ ] Run the test file. Commit `feat(dashboard): scores count up as they land`.

### Task 8: The report reads well on a phone

**Files:** Create `web/lib/readable-report.ts`, `web/lib/stack-tables.ts`, `tests/web-readable-report.test.ts`. Modify `web/components/report-modal.tsx`, `web/app/globals.css`, `web/lib/report-view.ts` and `web/lib/types.ts` (`absolutePath` and `provider` go), `tests/web-report-route.test.ts`.

**Interfaces — Produces:** `readableReport(markdown): { text: string; writtenOn: string | null }`; `stackTables(): (tree) => void`, a rehype plugin.

- [ ] Tests: the known heading (title, date, URL, provider, number, rule) goes and `writtenOn` is "30 Dec 2026"; a report without it is returned whole with null; a rule or a bold line later in the text stays. `stackTables`: a table with three columns gets `data-stack`, and each cell its column's name and its role; one with two columns is left alone; a table without a head is left alone.
- [ ] Implement. Below 640 px a stacked table's rows are blocks: the first cell as heading, the others under their column's name. Long words and links break.
- [ ] Run both test files. Commit `feat(report): fits a phone and starts with what matters`.

### Task 9: The small faults

**Files:** Modify `web/lib/scan-telemetry.ts`, `web/lib/run-progress.ts`, `web/components/dashboard.tsx`, `web/components/where-you-work-fields.tsx`, `tests/web-run-progress.test.ts`, `tests/web-where-you-work-fields.test.ts`.

**Interfaces — Produces:** `ScanTelemetry.added: number | null`.

- [ ] Tests: a scan whose log says "➕ Added 12 new shortlisted job(s)" ends with "Found 12 new roles."; 1 → "Found 1 new role."; "No new jobs to add", or none high-signal → "No new roles this time."; a log with neither line → "Your roles are up to date."
- [ ] Tests: with one country that has a × and one that hasn't, the other keeps an empty place of the same width; with none, no row does.
- [ ] Implement. The score and scan buttons stay busy until the list was read again after a run (set in a layout effect, so no frame shows the old count).
- [ ] Run both test files. Commit `fix(dashboard): say what a scan found, and four small faults`.

### Task 10: Checked in the browser

**Files:** Modify `docs/superpowers/specs/2026-12-31-satisfying-interactions-design.md` (status), `web/README.md` only if it describes what changed.

- [ ] Build and serve a copy outside the repo with a throwaway database, made-up jobs (500, 200 drawn), and pipeline requests refused.
- [ ] In Chromium and WebKit, at 390 px and 1280 px, light and dark, and with less motion: every numbered part of the spec, by touch, mouse and keyboard. Measure: frames over 50 ms with the processor slowed four times, the report's width at 320, 390 and 430 px, the clicked row's movement, the page's script size before and after.
- [ ] Fix what is found, each with a test first where a test can show it.
- [ ] Whole unit suite, types, lint, format, live database tests.
- [ ] Commit `docs: satisfying interactions, as built`.
