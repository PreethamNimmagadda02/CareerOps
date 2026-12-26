# Build-now features: design

**Status:** proposed, 22 Dec 2026. **Source:** `reports/CareerOps feature priorities.md` ("Now" roadmap).
**Implementation plans:** `docs/superpowers/plans/2026-12-22-01-tracker-truth.md` through `…-05-tailored-resume.md`.

## Why

Job seekers' worst problems are missing information, not typing: they apply and hear nothing, they
can't tell whether a listing is real, and they don't know whether they're eligible. The evidence for
what actually gets interviews points to applying early, applying only where you fit, and using
referrals. Blind volume doesn't help. These five features turn CareerOps from a one-off scoring tool
into a tracker that tells the truth, watches for new jobs, and produces honest application material.
The first audience is US tech job seekers who need visa sponsorship. Laid-off tech workers come
second.

## Goals

1. Every tracked job shows when you applied, whether the posting is still up, and when to follow up.
2. Every listing shows how fresh and trustworthy it looks, with plain reasons.
3. Every scored job states whether you're eligible (sponsorship, required years, clearance, remote
   country limits), backed by a quote from the posting.
4. New good matches find the user, inside the app, without them pressing a button.
5. A one-click tailored résumé for a job, where every line traces back to the user's own CV.
6. Outcomes get recorded, so CareerOps can later measure how often each grade leads to an interview.

## Non-goals (this round)

- Email or push alerts. The plan keeps the alert query reusable for email later.
- Cover letters. A randomised trial found AI-written letters didn't raise interview invitations.
- Auto-apply, autofill, and any automation of LinkedIn or Indeed.
- Sponsorship history by job title or level (the Department of Labor's LCA data). v1 uses company-level
  USCIS figures, clearly labelled.
- A "missing pay range where the law requires one" trust signal. It needs a legal list per jurisdiction
  that we'd have to keep current.

## Anti-goals (a failure even if it works)

- Calling a real employer's posting "fake". Trust is shown as High / Medium / Low with reasons.
- A tailored résumé that claims anything not in the user's CV.
- Background scoring that runs up AI costs for users who no longer visit.
- A "you're not eligible" label resting on a quote the posting doesn't contain.

## Build order

| # | Feature | Size | Depends on |
|---|---|---|---|
| 1 | Tracker truth: dates, closed-posting notices, follow-up and referral nudges, outcome log | S | — |
| 2 | Listing trust score | S–M | 1 (closed-posting logic) |
| 3 | Eligibility check | M | — (uses 1's event log for measurement) |
| 4 | In-app alerts | M | 2 and 3 (alerts skip low-trust and ineligible jobs) |
| 5 | Truthful tailored résumé | M–L | — |

Each feature ships on its own, through the usual push to `main` (CI, then deploy, which also runs
migrations). Features 3 and 5 don't depend on earlier ones and could move earlier if needed.

## Rules every feature follows

- **Migrations are additive only:** new tables, or new columns that are nullable or have a default.
  One migration per feature, named after the latest existing one:
  `<timestamp>_tracker_truth`, `_listing_trust`, `_eligibility`, `_alerts`, `_tailored_resume`.
- **Copy:** plain words, no jargon ("Posted again 3 times", not "repost count: 3"). Dates are shown as
  "12 Dec" or "3 days ago".
- **Heavy work stays off the web tier.** Anything that uses the browser (Playwright) or makes long LLM
  calls runs in the worker as a queued `Job`. The web tier only enqueues and reads.
- **Every AI claim shown to the user must be backed by the posting or the CV.** Quotes are checked
  against the source text before they're displayed.
- **Tests:** vitest in `tests/`. TDD on the pure logic (rules, parsers, validators). Each feature must
  pass `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test`, and `cd web &&
  npm run lint && npx tsc --noEmit`.
- **Users' data stays theirs.** Nothing is sent to employers. No new third-party services in this round.

## Data model (names fixed here so the five plans agree)

```prisma
// Feature 1
model Application {            // new fields
  appliedAt       DateTime?    // first move into Applied, Responded, Interview or Offer
  statusChangedAt DateTime?    // every status change
  lastFollowUpAt  DateTime?    // the user said "I followed up"
  events          ApplicationEvent[]
}
model ApplicationEvent {
  id             String     @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  userId         String
  applicationId  String     @db.Uuid   // FK → Application.id, onDelete: Cascade
  kind           String     // "status" | "follow_up" | "referral_draft"
  fromStatus     AppStatus?
  toStatus       AppStatus?
  scoreNumeric   Float?     // the grade at the time of the event
  recommendation String?
  at             DateTime   @default(now())
  @@index([userId, at])
  @@index([applicationId])
}
model Posting {                // new fields
  missedScans Int       @default(0)  // consecutive successful board scans that didn't list it
  closedAt    DateTime?               // when it was marked closed; null while open
}

// Feature 2
model Posting {                // new fields
  postedAt     DateTime?   // the employer's own publish date from the job-board API
  groupKey     String @default("")  // company|normalised title|normalised location
  trustLevel   String?     // "high" | "medium" | "low"
  trustReasons Json?       // string[] of plain-language reasons
  @@index([groupKey])
}

// Feature 3
model Application {            // new fields
  eligibility       Json?    // EligibilityFacts
  eligibilityStatus String?  // "ok" | "check" | "blocked"
}
model Portal {                 // new field
  employerName String?       // legal name for matching USCIS data, when the board name differs
}
model EmployerSponsorship {
  id                  String @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  employerKey         String   // normalised name (lowercase, legal suffixes removed)
  employerName        String
  fiscalYear          Int
  initialApprovals    Int
  continuingApprovals Int
  @@unique([employerKey, fiscalYear])
}

// Feature 4
model User {                   // new fields
  alertsEnabled Boolean   @default(true)
  alertsSeenAt  DateTime?
  lastActiveAt  DateTime?
}

// Feature 5
model Job {                    // new field
  target String?   // the Application.id a per-job command acts on
}
model TailoredResume {
  id            String    @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  userId        String
  applicationId String    @unique @db.Uuid   // FK → Application.id, onDelete: Cascade
  status        String    // "drafting" | "draft" | "rendering" | "ready" | "failed"
  draft         Json?     // TailoredCv
  error         String?
  pdfKey        String?   // object-storage key of the rendered PDF
  approvedAt    DateTime?
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
}
```

New worker commands in `PIPELINE_COMMANDS`: `refresh` (feature 4), `tailor` and `render-cv` (feature 5).
They fall into three kinds, all in `src/lib/pipeline-commands.ts`:
- **`USER_COMMANDS`**: scan, scan:fallback, evaluate, evaluate:all, evaluate:dry. These are the only
  commands `POST /api/pipeline/[command]` accepts. The rule of one run per user applies only to these.
- **`BACKGROUND_COMMANDS`**: `refresh`. It's queued only by the shared scan, never shown as "a run in
  progress", and cancelled when the user starts their own run.
- **`TARGETED_COMMANDS`**: `tailor` and `render-cv`. They're queued only by the tailored-résumé routes,
  carry `Job.target`, and never block or wait for the user's own runs.

`latestActiveJobForUser` filters on `command: { notIn: [...BACKGROUND_COMMANDS, ...TARGETED_COMMANDS] }`.

---

## Feature 1 — A tracker that tells the truth

**What the user sees**
- Each tracked job shows "Applied 9 Dec" once they mark it Applied.
- If the employer takes a tracked job down: "Taken down from the employer's site around 14 Dec". The
  row stays. The detail panel suggests "Mark as closed?", which sets Discarded with one click.
- A follow-up nudge for Applied jobs with no reply: "No reply after 7 days — worth a short follow-up",
  and again at 14 days. The user can press "I followed up" (records it, moves the next nudge 7 days
  out) or dismiss it. No nudge once the job is Responded, Interview, Offer, Rejected or Discarded, or
  once the posting is closed.
- An "Ask for a referral" button on jobs graded APPLY NOW or APPLY WITH TWEAKS. It opens an editable
  message built from a template, with the company, the role and the two strongest matches from the
  report. Pressing "Copy" records a `referral_draft` event. Nothing is sent by CareerOps.

**How it works**
- `updateApplicationStatus` (web) sets `statusChangedAt` and `appliedAt` (the first time only), and
  writes one `ApplicationEvent` (`kind: "status"`) in the same transaction, with the current
  `scoreNumeric` and `recommendation`.
- **Closing needs two misses in a row.** Today one successful scan without the posting closes it at
  once, so a board that briefly returns a short list wrongly closes jobs, and the per-user scan then
  prunes untouched rows.
  - `deactivatePostingsNotSeenSince` changes to: increment `missedScans` for unseen postings on boards
    that scanned successfully. Set `active = false, closedAt = now()` when `missedScans` reaches
    **2**.
  - `upsertPostings` resets `missedScans = 0, closedAt = null, active = true` on sight.
- The closed notice uses the existing link from `Application.url` to `Posting.url`. Jobs added by hand
  and not in the corpus get no notice (we can't know).
- The nudge state comes from a pure function, `followUpState(app, posting, now)`, which returns
  `{ due: boolean; dueSince: Date | null; message: string | null }`. No scheduled job is needed; it's
  computed when the dashboard reads.
- The constants `FOLLOW_UP_FIRST_DAYS = 7`, `FOLLOW_UP_REPEAT_DAYS = 7` and `FOLLOW_UP_MAX_NUDGES = 2`
  go in `src/lib/follow-up.ts`.

**What it measures:** grade at application time against status reached (interview rate per grade),
and time from posting first seen to applied.

**Done when:**
- Status changes record dates and events.
- A posting that disappears for one scan stays open; after two scans it closes, and the tracked row
  shows the notice.
- Nudges appear and clear by the rules above.
- Referral drafts copy and are logged.

## Feature 2 — Listing trust score

**What the user sees:** a small label on every job in the list and in the detail panel:
- "Posted 3 days ago" (high trust; shown in neutral colour)
- "Listed for 5 months · Posted again 3 times" (low trust)

A "Hide likely-stale listings" filter. Low-trust jobs sort below others with the same score. The word
"fake" never appears.

**Signals** (all from data CareerOps already collects, plus the employer's own publish date):
1. **Age.**
   - Each posting's date is the employer's own publish date from the job-board API, if there is
     one: Greenhouse `first_published`, Lever `createdAt` (in ms), Ashby `publishedAt`. All three
     were checked against live responses. Otherwise it's the posting's `firstSeenAt`.
   - Age runs from the **earliest date in the posting's repost group**, because a repost gets a fresh
     publish date.
   - Without an employer date, the label reads "First seen 3 days ago" rather than "Posted".
2. **Reposts.**
   - A repost is a distinct URL in the group whose date is at least `REPOST_MIN_GAP_DAYS = 14` days
     after the group's earliest date. Several openings listed together are not reposts.
   - `groupKey = company + "|" + normalisedTitle + "|" + normalisedLocation`. Normalising lowercases,
     collapses whitespace, and strips punctuation and requisition IDs such as "(R-12345)". C++, C# and
     .NET are kept distinct.
3. **Open-ended wording** in the cached job description: "talent pool", "future opportunities",
   "evergreen role/position/requisition/req/posting/opening", "general application", "pipeline
   role".
4. **Company staleness:** the share of the company's active postings older than 90 days.

**Rules** (pure function `assessTrust(signals): { level; reasons }` in `src/lib/trust.ts`):
- **Low:** `reposts ≥ 3`; or `ageDays > 120` together with either `reposts ≥ 1` or open-ended wording.
- **Medium:** any of `ageDays > 60`, `reposts ≥ 1`, or open-ended wording. Company staleness never
  lowers the level on its own: some strong companies hire continuously.
- **High:** otherwise. High shows no reasons.
- **Reasons:** one sentence each, for example "Listed for 4 months", "Posted again 3 times", "Asks for
  applicants for future openings". "Most of this company's listings are over 3 months old" is added
  only when the level is already medium or low.

**When it's computed:** at the end of each shared scan, for active postings, in one pass. The
company-staleness numbers come from a single `GROUP BY`. The results are stored on `Posting`, so
reading them is free and alerts can filter on them.

**Done when:**
- Every active posting has a level and reasons after a scan.
- The labels and the filter show on the dashboard.
- Thresholds are covered by tests at their boundaries.

## Feature 3 — Eligibility check

**What the user sees:**
- On each scored job, one line, e.g. "Can't sponsor visas — 'must be authorized to work in the US
  without sponsorship'", with the quote shown.
- Other knockouts as "check" items: "Asks for 8+ years", "Needs a security clearance", "Remote, US
  only".
- For users who need sponsorship, company history where USCIS has it: "This company got 140 new
  H-1B approvals in FY2025 (USCIS, whole company — not this role)".
- A filter "Hide jobs I can't get". Blocked jobs are never deleted; they move below the others.

**How it works:**
- **The scoring prompt gains an `## ELIGIBILITY` section,** filled in during the same LLM call
  (no extra call):
  ```
  SPONSORSHIP: YES | NO | UNKNOWN — "<exact quote from the posting, or none>"
  WORK_AUTHORIZATION: <countries required, or NONE> — "<quote or none>"
  MIN_YEARS: <number or NONE> — "<quote or none>"
  CLEARANCE: YES | NO — "<quote or none>"
  REMOTE_SCOPE: ANYWHERE | NOT_REMOTE | <comma-separated countries> — "<quote or none>"
  LANGUAGES: <required non-English languages, or NONE> — "<quote or none>"
  ```
- **`src/lib/eligibility.ts`:**
  - `parseEligibility(report, jdText): EligibilityFacts | null` builds
    `EligibilityFacts = { sponsorship, workAuthorization, minYears, clearance, remoteScope, languages }`,
    each a `{ value, quote: string | null }`.
  - **Quote check:** a quote that isn't found in the job description (case and whitespace ignored)
    becomes `null`. If that was the evidence for `SPONSORSHIP: NO`, the value drops to `unknown`.
  - `sponsorshipNeed(visaStatus: string): "needs" | "no_need" | "unknown"` uses keywords on the
    free-text `location.visa_status`. "needs": sponsor, H-1B, OPT, F-1, visa required. "no_need":
    green card, permanent resident, authorized, no sponsorship, and "citizen" when it stands alone
    or names the US. "Indian citizen" and similar give "unknown", which never blocks.
    - Later improvement: an explicit profile question, "Do you need visa sponsorship to work in the
      US?", instead of reading free text.
  - `judgeEligibility(facts, { need, country }): { status; reasons }` returns one of:
    - **blocked:** the user needs sponsorship and SPONSORSHIP is NO with a verified quote; or a remote
      role limited to countries that exclude the user's country and the user needs sponsorship there.
    - **check:** a clearance is required, MIN_YEARS is present, LANGUAGES is not NONE, or sponsorship
      is UNKNOWN for a user who needs it.
    - **ok:** otherwise.
- The existing hard-blocker rule in the prompt (SKIP) stays. `eligibilityStatus` is what users filter
  on.
- **USCIS data:**
  - `npm run sponsors:import -- <csv>` loads USCIS's public H-1B Employer Data Hub file into
    `EmployerSponsorship`.
  - The current download is UTF-16 and tab-separated, with six approval columns. "Initial" means
    New Employment plus New Concurrent; "continuing" is the other four. The archived 2009–2023 CSVs
    are read too.
  - Jobs are matched to a portal by `Portal.name = Application.company`. From there, matching uses
    `Portal.employerName` if set, else the portal name, normalised into `employerKey`. One legal
    company is matched per portal, so a company with several legal companies (Amazon, say) shows only
    one of them.
  - It's shown only to users whose `sponsorshipNeed` is "needs". It never changes
    `eligibilityStatus`.
- **Existing scored jobs** get eligibility the next time they're re-scored (the existing `--recheck`
  flag). There's no forced backfill.

**Done when:**
- New scores carry facts and a status.
- An unverifiable quote never produces "blocked".
- The filter works.
- Import plus display works for at least the latest fiscal year.

## Feature 4 — In-app alerts

**What the user sees:**
- A "New for you" strip at the top of the dashboard: up to 10 jobs found since their last visit that
  are graded APPLY NOW or APPLY WITH TWEAKS, still open, not low-trust and not blocked. Each shows its
  age ("found 5 hours ago"). A "Mark all as seen" button clears the strip.
- A count badge in the site header.
- A profile switch, "Find and score new matches for me automatically", on by default.

**How it works:**
- **Trigger.** At the end of the shared scan (`src/cli/scan-portals.ts`, after `runGlobalScan`),
  `enqueueBackgroundRefresh(now)` queues one `refresh` job per user who meets all of these:
  - onboarded
  - `alertsEnabled`
  - `lastActiveAt` within the last **14 days**
  - no queued or running job

  It then calls the existing `ensureWorkerRunning()`.
- **`refresh` runs per user in the worker,** with two steps lifted out of the existing CLIs into
  library functions so both the CLIs and `refresh` share them:
  1. `matchNewPostingsForUser(userId, { skipLowTrust: true })` in `src/lib/user-match.ts`, extracted
     from `src/cli/scan.ts`.
  2. `evaluatePending(userId, { limit })` in `src/lib/evaluate-run.ts`, extracted from
     `src/cli/evaluate.ts`, with
     `limit = max(0, BACKGROUND_SCORE_DAILY_CAP − rows evaluated in the last 24 h)` and
     `BACKGROUND_SCORE_DAILY_CAP = 20`.
- **What counts as "new":** the job *became* a good match after the user last looked.
  - `evaluatedAt > coalesce(alertsSeenAt, onboardedAt)`. An operator's `--recheck` can re-announce
    an old job that is still open and good; that's accepted.
  - The migration sets `alertsSeenAt = now()` for existing onboarded users, so nobody's first visit
    after the deploy shows a backlog.
  - Jobs the user added by hand never count as new.
  - `recommendation IN (APPLY_NOW, APPLY_WITH_TWEAKS)`
  - `status = Evaluated`
  - `eligibilityStatus` is not `blocked`
  - the posting's `trustLevel` is not `low`
  - the posting is still active

  The query lives in `src/lib/alerts.ts` as `newMatchesForUser(userId, limit)`, so an email digest can
  reuse it later.
- **`lastActiveAt`** is updated when the dashboard loads `GET /api/applications`, at most once an hour.
- **The dashboard never shows a background refresh as "a run in progress".** If the user starts
  their own run, it cancels any queued or running refresh; their run does the same work or more.
  The worker takes user-started jobs ahead of background ones.
- **The production scan task can't start the worker today.** Its ECS task has none of the settings
  `ensureWorkerRunning()` needs. `deploy/terraform/eventbridge.tf` gains them, and that change has to
  be applied with `terraform apply` (see "Steps that need you").
- **API:**
  - `GET /api/alerts` returns `{ count, items }`.
  - `POST /api/alerts/seen` sets `alertsSeenAt = now()`.
  - The badge polls every 5 minutes while the tab is visible.

**Done when:**
- After a shared scan, an active user's new A/B matches appear without them pressing anything.
- Inactive users and users who opted out get no background runs.
- The daily cap holds.
- "Mark all as seen" clears the strip.

## Feature 5 — Truthful tailored résumé

**What the user sees:**
- "Tailor my résumé" on any scored job.
- A minute later, a review screen. Each line of the tailored résumé sits beside the original CV line
  it came from. Lines the system rewrote are marked, and any line it couldn't verify has been put
  back to the original, with the reason.
- The user can revert or edit any line. Their own edits are allowed and marked "your words".
- "Approve and make PDF" produces a PDF they can download from the job's row.

**How it works:**
- **`tailor` worker job** (target = application id):
  - **Inputs:** the structured CV (DynamoDB `CV`), the job description, and section E of the report.
  - **LLM output:** a JSON `TailoredCv`. Its shape is
    `{ summary: Line; experience: { source: number; highlights: Line[] }[]; skills: string[] }`,
    where `Line = { text: string; source: string; flags: string[] }` and `source` is a path such as
    `experience[2].highlights[1]`.
  - The model may select, reorder, shorten, and reword using the job's vocabulary. It may not add
    facts.
- **`verifyTailoredCv(draft, cv)`** in `src/lib/tailor.ts` runs before anything is shown:
  - every `source` must resolve to a real CV line
  - every number in a line must appear in its source line
  - each capitalised term or known skill must appear somewhere in the CV
  - skills must be a subset of the CV's skills (case-insensitive); others are dropped
  - company, role and dates are always copied from the CV, never taken from the model

  A failing line is replaced with its source text and flagged `reverted:<reason>`. A line whose
  `source` points at nothing is dropped, because there's nothing to put back. A bad summary falls
  back to the CV summary.
- **A draft can't be approved if the user saved their CV after the draft was started.** Experience
  entries are cited by position, so lines could land under the wrong employer. The UI asks them to
  "Tailor again".
- **Paper size follows the profile's country:** US or Canada → Letter, anywhere else → A4.
- **`render-cv` worker job:** `renderCvHtml(tailored, cv, profile)` fills `templates/cv-template.html`.
  Then `generatePdf` (extended to accept an HTML string) produces the PDF. It's stored at
  `cv/<userId>/<applicationId>.pdf` and `Application.pdf` is set to "✅".
- **Routes** (`/api/applications/[id]/tailored-resume`):
  - `POST` queues `tailor`
  - `GET` returns status and draft
  - `PUT` saves the user's edits and approval, then queues `render-cv`
  - `GET …/pdf` streams the file after checking the user owns it

  These jobs don't block, and aren't blocked by, the user's scan or score runs. There's one tailor job
  per job at a time.

**Done when:**
- A verified draft appears for a scored job.
- An invented number or skill can never reach the PDF unless the user typed it.
- The PDF downloads and the PDF-coverage metric counts it.

---

## Approaches considered

- **Alerts by email vs in the app.** You chose in-app first: no domain or email-provider setup is
  needed, and it can ship now. Email comes later by reusing `newMatchesForUser`.
- **Where background matching runs.**
  - Chosen: queued from the end of the shared scan, so new postings are matched within minutes of
    being found and it uses the existing queue and worker scaling.
  - Rejected: a second schedule, which would run blind to whether new postings exist.
  - Rejected: matching inside the shared scan, which would mix per-user work into the global job.
- **Eligibility: same LLM call vs a separate call.**
  - Chosen: the same call, with no extra cost or latency. The deterministic rules and quote check
    give it reliability.
  - Rejected: a separate extraction call, which would double the cost per job.
- **Tailoring: structured lines with sources vs a free-form rewrite.**
  - Chosen: structured lines. Only that version can be checked line by line, which is the whole
    promise ("never invents").
  - Rejected: a free-form markdown rewrite, which is easier to produce but can't be verified.
- **Trust: computed at scan vs when read.**
  - Chosen: at scan, because alerts need to filter on it and company staleness needs an aggregate.
    Reading is then free.

## Calls I made (please check)

- The thresholds: closing after 2 missed scans, follow-up at 7 and 14 days, trust ages of 60 and 120
  days, 3 reposts, 90 days for company staleness, 14 days of inactivity before background runs stop,
  and 20 background scores per user per day.
- Referral drafts use a template, not the LLM: no cost, nothing invented, and the user is asked to
  edit before copying.
- No cover letters this round.
- USCIS sponsorship figures are company-level, labelled as such, and shown only to users who need
  sponsorship.
- Background matching skips low-trust postings. Manual runs still show them, with a label.
- A listing counts as "posted again" only when it appears 14 or more days after the first. Company-wide
  staleness never lowers a job's trust level by itself.
- "New for you" is measured from when a job was scored, not when it was added.
- A run the user starts cancels any background refresh rather than waiting behind it.
- Free-text visa status is read cautiously: anything unclear is "unknown", which never blocks a job.

## Steps that need you

The code ships through the usual push to `main`. Two things don't:
1. **Feature 4:** apply the Terraform change that gives the scheduled scan the settings it needs to
   start the worker (`terraform apply` in `deploy/terraform`). Until then, background refreshes wait
   in the queue until the worker next starts for some other reason.
2. **Feature 3:** load the USCIS file into production with `npm run sponsors:import`, run as a one-off
   task. Until then, the eligibility check still works from each posting's own wording; only the
   company history line is missing.

## Risks

- **AI cost** grows with users × new postings. It's bounded by the 14-day activity window and the
  20-a-day cap.
- **False "closed" or "stale" labels.** Handled by the two-miss rule, wording as reasons rather than
  verdicts, and never hiding jobs.
- **The model misreading eligibility.** Handled by the quote check, and by "blocked" needing a
  verified quote.
- **USCIS file format changes or the hub moves.** The import is a separate command, and nothing else
  depends on it.
- **PDF rendering needs the worker's browser.** It's kept in the worker, as today's CLI does.
