# Score first, reports after

Date: 2026-12-30. Status: released on 2026-12-31. The score check is passed (see "Results").

## Why

Pressing "Score" today means waiting for the AI to write a long report for every job. The owner wants
the first good matches within seconds, and then the whole list faster.

Measured on 29 and 30 December 2026:

| What                                                      | Today                                          |
| --------------------------------------------------------- | ---------------------------------------------- |
| One AI answer (a full report)                             | 27–48 s                                        |
| 324 jobs                                                  | 19 min 20 s                                    |
| First score of that run saved                             | after 65 s, 33 s of it reading 16 descriptions |
| First score seen on the dashboard                         | when the run ended, 19 min later               |
| Worker start after 10 quiet minutes                       | about 30 s                                     |
| New matches found at 18:40 on 30 December, scored by then | 0 of 52: the daily limit of 20 was used up     |

About half of a report is interview prep, CV changes and strategy, which are read only when the report
is opened.

## Goals

- With the worker awake, the first scores are on screen about 10 s after the click.
- About 300 jobs are scored in under 5 minutes.
- Scores show in the list as they are saved, the best fits first.
- The full report is still there for every scored job: already written for the jobs worth applying
  to, and written on first open for the rest.
- Scores are as trustworthy as today's (see "Checking the scores").

## Not included

- Changes to the scan. Its slow step, opening each new job's page, was replaced on 30 December. 60
  real listings took 8.4 s, so 300 new jobs should take about a minute instead of 4. Time a real scan
  in production before changing it again.
- New animation or visual design. That is the next project, and the live list is where it starts.
- Another AI model or provider, and changes to how the score is worked out from the ratings.

## What would make this a failure

- Faster scores that people can't trust.
- Rows moving under the user's finger while they read.
- A report window that shows an error where it used to show a report.

## Approaches

| Way                                                                  | First scores | 324 jobs | Reports                           |
| -------------------------------------------------------------------- | ------------ | -------- | --------------------------------- |
| **A. A short answer per job, the report afterwards (chosen)**        | about 10 s   | 2–4 min  | best jobs at once, others on open |
| B. One long answer with the ratings first, saved as they are written | about 10 s   | 7–10 min | every job                         |
| C. Today's answers, 40 at once                                       | over 30 s    | 7–10 min | every job                         |

The owner chose A. B keeps every report but holds the list back, and C misses "within seconds". A also
asks the AI to write about 70% less: 324 short answers and about 40 reports instead of 324 reports.

## What the user sees

### Scoring

```
[ Scoring… ]   84 of 324 roles evaluated · 26%

 4.4  Platform Engineer · Acme            Apply now
 4.1  Backend Engineer · Northwind        Apply with tweaks
 3.2  Data Engineer · Globex              Monitor
  –   Site Reliability Engineer · Initech waiting for its score
```

- Rows get their scores as they are saved and take their place in the chosen order.
- The list keeps itself in order only while the user isn't in it. Once the pointer, a finger or the
  keyboard is in the list, or a row, menu or window is open, nothing moves: new scores fill in where
  the rows are, and a button above the list says "Show 12 new scores in order". Pressing it, or
  leaving the list, puts the rows in order.
- An opened row shows what it shows today: verdict and reason, one-sentence summary, gaps, pay, kind
  of work, eligibility, and why this score.

### The report

- Every scored job has the Report button.
- **Already written:** it opens as today.
- **Not written yet:** the window opens at once and writing starts.

```
Backend Engineer — Northwind
────────────────────────────────────────
Writing your full report. This usually takes under a minute.
You can close this window: it will be here when you come back.

  4.1  Apply with tweaks
  "Strong on APIs and PostgreSQL; no Rust."
  Why this score …
```

- The report replaces this as soon as it is ready. If writing fails: "We couldn't write this report."
  with a "Try again" button. The text the score was made from is kept for this, so a listing that has
  closed since doesn't stop it.
- Opening the same job again while it is being written shows the same window and starts nothing new.

### Settings text

The switch for automatic matching says it scores "up to 50 each time" new jobs are found, instead of
"up to 20 a day".

## How it is built

### The short answer

- A new prompt builder beside `buildPrompt` (`src/lib/prompt.ts`) asks for sections A to C in
  the report's own words, then only the `PAY:` line, ELIGIBILITY and SCORE BREAKDOWN with the `WHY:`
  line. Shorter forms were tried first and rated the skills lower (see "Results").
- It keeps the headings and line forms of today's report, so `parseEvaluation`, `parseEligibility` and
  `readScoreInputs` read it unchanged. In the test calls every answer that arrived could be scored.
  The rules for each rating are written once and used by the prompt that needs them.
- The score, verdict and eligibility are worked out exactly as today, and saved in the same columns.
  `reportName` stays empty.
- Up to 40 answers at once instead of 12.
- An answer gets 60 seconds, then is asked for again, three tries in all. In one test run 2 of 40
  calls never finished, and with today's 120-second limit one such call would hold up the end of a
  run.
- If the AI service refuses calls for being too many, the run waits as long as it is told to, or a
  second, goes on with half as many at once, and asks for the refused jobs again. Every answer lets
  one more go at once, up to 40. A job counts as an error only when this goes on for 2 minutes
  without one answer.
- The account's limit isn't known. 80 calls in 37 seconds went through without a refusal, but no test
  was as long as a 324-job run. Checking the scores (below) takes over 1,000 calls, so it also
  measures what can be kept up. If that is a limit per minute, the calls are spread to fit it, and the
  5-minute goal becomes what the limit allows.

### The order of a run

- A job counts as scored when it has a score, whether or not it has a report. Today it needs both
  (`isComplete` in `src/lib/evaluate-run.ts`).
- Jobs whose description is stored are scored straight away, best fits first. The missing descriptions
  are read meanwhile, and those jobs follow once all of them are read.
- A job also waits if another job of the same employer in this run has a missing description. One
  careers page read as the text of three jobs is spotted only by comparing an employer's jobs with
  each other (`sharedTexts`), so all of them must be read before one is scored.
- The browser is loaded only when a page has to be opened.
- An idle worker looks for a new run every half second instead of every two.
- The description a score was made from is saved with the job, in a new column, and cleared once the
  report is written. A listing's stored text can be dropped later, and a job added by hand may have
  none, so without this some reports could never be written. It goes with the job when that is
  deleted, and stays out of the account export: it is the employer's text.
- Scoring a job again (`--recheck`) clears its report, since that described the older score, once the
  new score and its description are saved.

### Reports

- A new report prompt asks for sections A to F of today's report. It gets the saved ratings with their
  reasons, the verdict and the eligibility facts as given, and is told not to rate the job again.
- The report is written from the saved description, or else the pasted or the listing's stored one.
  It never opens a page. With none of them, the window says the description is gone, without "Try
  again". Only a job scored before this release can get there, and those have their reports.
- The stored file keeps today's shape: A to F from the AI, then the eligibility section and the score
  section written from what is saved. `reportWithScore` adds the score section.
  `replaceEligibilitySection` only fills a section that is there, so its heading has to be added.
- Saving a report sets `reportName` and `reportUrl`, only while `reportName` is empty, and clears the
  saved description. It never changes the score or anything else on the row. If two writers meet, the first one wins.
- Two new worker commands:

| Command   | Kind                       | Does                                                          |
| --------- | -------------------------- | ------------------------------------------------------------- |
| `report`  | per job, like `tailor`     | writes one job's report, because the user opened it           |
| `reports` | background, like `refresh` | writes the reports of the user's best jobs that have none yet |

- `reports` covers jobs with the verdict "Apply now" or "Apply with tweaks" that the user hasn't
  closed out or applied to: the best score first, at most 50 a run, 12 at once.
- A scoring run queues `reports` when it ends, unless one is already queued. The run itself is then
  over, so the buttons are free again. Starting another run cancels `reports`, as it does `refresh`,
  and the next scoring run queues it again.
- Background commands (`refresh`, `reports`) run in one of the worker's two slots only. The other is
  always free for a click, whoever's background work is going on.
- `latestJobForTarget` must go on returning only `tailor` and `render-cv` jobs to the tailored résumé,
  and a queued or running `reports` must not cost the user a background refresh
  (`refreshCandidateWhere`).
- Tailoring a résumé uses the report's section E when there is a report and does without it when
  there isn't, as today.

### Opening a report

- A new route for one job's report, by application id. `GET` answers with the report, or with
  "writing", "failed" or "none". `POST` queues a `report` job unless one is queued or running, or the
  report exists. The state comes from the newest `report` job for that application, so nothing new is
  stored for it.
- At most three reports per user are queued or running at once. A fourth is refused with "Three
  reports are already being written. Try again in a moment."
- The route checks the application is the user's, and answers 404 for anyone else's.
- The report window asks by application id. The route by report number goes if nothing else uses it.

### The live list

- While a scoring run is going and the tab is visible, the dashboard asks every 2 seconds for only the
  jobs scored since its last question. The answer has the same row shape as the list and says what to
  ask from next. The worker's and the website's clocks can differ, so the periods overlap.
- Reading the whole list that often is too much for the website's quarter of a processor.
- The numbers above the list and on the tabs are read again every 10 seconds during a run. The end of
  a run still reloads everything, which also removes the jobs whose description ruled the user out.
- Sign-up already shows scores as they are saved, and stays as it is.

### The worker's start

- Opening the dashboard or sign-up asks for the worker, after the page is sent, so the page is no
  slower. So does the list's own refresh when the user comes back to the tab. At most one request a
  minute, never for the warm-up user, and a failure never shows.
- The worker still stops after 10 idle minutes. A visit without a run costs under a cent (estimate).

### Background scoring

- The limit of 20 a day goes, and with it the count of the last 24 hours, which the user's own runs
  used up. Instead each refresh scores at most the 50 best fits. It runs after each shared scan, every
  6 hours.
- After scoring, a refresh writes the reports of at most 10 of the best jobs that have none.
- On a day with 100 new matches the AI writes about as much as 32 full reports for one user, against
  20 today. The most it can be, with 200 new matches, is about 78.

### Logs

As today: ids, counts and times, never the CV, the description or what the AI wrote.

## Checking the scores

The short answers are close to the reports' scores but not yet close enough. On 40 real jobs with one
made-up candidate:

|                               | Two full reports | Short answer against a report |
| ----------------------------- | ---------------- | ----------------------------- |
| Average difference, out of 5  | 0.19             | 0.31–0.33                     |
| Same verdict                  | 35 of 40         | 30–31 of 40                   |
| Skills rating, average change | −0.09            | −0.24 to −0.33                |

Asking for the CV evidence beside each skill made the ratings stricter, not closer.

So the prompt is tuned before anything ships, on at least 100 real jobs and four made-up people in
different fields, with two full reports per job as the yardstick. It may ship when:

- the same verdict comes up as often as between two full reports, less 5 points at most;
- the average score moves by 0.1 at most;
- no job that both full reports call worth applying to comes out as "Skip".

If tuning doesn't get there, the owner decides what to do next with the numbers in hand.

### Results (31 December 2026)

Four made-up people (backend engineer, marketing manager, financial controller, designer), up to 50 real
jobs each, two full reports per job. "Gap" is how much less often the answer agrees with a report's
verdict than two reports agree with each other, in points. It may be 5 at most.

| Round | What the AI writes before it rates the job         | Jobs | Gap | Average score moves by |
| ----- | -------------------------------------------------- | ---- | --- | ---------------------- |
| 0     | the required skills with their strength            | 200  | 11  | −0.12                  |
| 1     | the key requirements instead of the skills         | 62   | 12  | −0.08                  |
| 2     | the same as a table                                | 15   | 7   | −0.02                  |
| 3     | the table and one line about the level             | 124  | 10  | −0.16                  |
| 4     | the table with a few words of evidence from the CV | 94   | 17  | −0.13                  |
| 5     | sections A to C of the report, word for word       | 200  | 2   | −0.02                  |
| 5     | the same, on 200 other jobs to confirm             | 199  | 2   | +0.01                  |

- Rounds 0 to 4 don't pass. The skills rating causes nearly all of it. Taken from a report instead, the
  gap is gone. Averaging two or three short answers doesn't close it.
- Round 5 passes all three limits, on its own jobs and on the others, and is what the app uses. No job
  that both reports call worth applying to comes out as "Skip". Its answers are half as long as a report.
- By field the gap on the confirming jobs is widest in finance (7 points on 50 jobs, 5 in the first
  half). That is few jobs, but watch it if finance users say a verdict looks wrong.
- One of the 200 confirming jobs has no comparison: one call failed with a server error.
- From about 02:07 to 04:50 the AI service answered every call for this model with 404, "function not
  found", while other models answered. Why isn't known.
- Not covered: people whose work isn't done at a desk.

## Measured speed (31 December 2026)

In a browser, with the production build, the built worker and real postings. The AI was a stand-in that
replays real answers after about as long as the real one took: 4 to 10 seconds for the short form of
round 0, 6 to 13 for that of round 5, which the app uses.

| What                                                 | Time            |
| ---------------------------------------------------- | --------------- |
| First scores on screen after the click               | 10 s            |
| 300 jobs                                             | 81 s            |
| With round 0: first scores, 60 jobs, 300 jobs        | 6–8, 17, 59 s   |
| Round 0, 300 jobs, 6 s of failures of the AI service | 78 s, none lost |
| Round 0, from "Start the scan" to the first score    | 15 s            |

The real AI service answered 200 short questions in 51 s and wrote 200 full reports in 172 s between
00:05 and 00:26. From 00:41 it refused most calls and let 3 to 5 a minute through. A run at such a time
is slow, or gives up after 2 minutes without an answer and leaves the rest for the next run. In the
morning, at 20 calls a minute, it answered 775 of 776: a round 5 answer took 8.6 s, and 9 in 10 were
back within 12 s. How it copes with 40 of these at once isn't measured: time the first run after the
release.

### In production (31 December 2026)

One real account, on the live site, from the logs and the browser.

| What                                 | Before          | After             |
| ------------------------------------ | --------------- | ----------------- |
| First score, from the job's start    | 31 s (35 jobs)  | 11 s (27 jobs)    |
| The whole run                        | 186 s (35 jobs) | 48 s (27 jobs)    |
| One job, middle and 9 in 10          | 48 s, 53 s      | 10 s, 14 s        |
| The 8 best jobs' reports, afterwards | in the run      | 32 s, none failed |
| Opening a report not written yet     | –               | 23, 23 and 29 s   |

The "9 in 10" before is from the run of 324 jobs. The slowest of the 27 answers took
45 s, and a single job scored later took 19 s. The largest run so far is 27 jobs, so 40
questions at once hasn't been measured in production yet.

## Testing

- The short answer's parsing, with every form the parsers accept, and an answer cut off or empty.
- A run where some descriptions are missing: stored ones are scored first, a page shared by several
  jobs is still caught when one of them was stored, and an unreadable one is reported as today.
- An answer that never comes, a refusal for too many calls, and a run in which every call fails.
- A report for a listing that closed after scoring, and for a job added by hand.
- Two background jobs waiting while a user's run starts: the run doesn't wait for them.
- A scored job without a report isn't scored again. An old job with a report keeps it.
- `reports`: which jobs it picks, the order, the limit of 50, cancelled by a new run, and never
  changing a score. Two writers on one job.
- The report route: another user's job, a job without a score, a second click, a fourth report, a
  failed one and a retry.
- The live list: scores arrive during a run, the order holds while the user is in the list or has a
  row, menu or window open, the button puts it in order, a status changed by the user during the run
  isn't undone, and a hidden tab asks nothing.
- In the browser, on a throwaway database: score a list, open a written and an unwritten report, close
  and reopen while it is being written, and sign up from the start.
- After release, in production: the time from the click to the first score and to the end of a run.

## Going live

One release with one small migration: the new column, empty for every existing job. During the release an old worker may meet a `report` job and fail
it, and "Try again" works a minute later. If the release is rolled back, the older version treats a
scored job without a report as not scored, and scores it again on the next run. Nothing is lost.

## Left to the builder

File and function names, how the two prompts share their text, the exact timing inside a run, and
where the once-a-minute limit is kept.
