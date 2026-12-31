# AI for the likeliest jobs

Date: 2027-01-01. Status: approved by the owner on 2027-01-01. Nothing is built. The plans are
`docs/superpowers/plans/2027-01-01-job-facts-and-chooser.md` (release 1) and
`docs/superpowers/plans/2027-01-01-the-cut.md` (release 2).

## Why

The owner wants a million users, from India first, by about 1 March 2027: professionals with less
than 15 years of experience. Speed and the quality of the scores must hold.

Today the AI scores every job on a person's list, one call per job. That can't be paid for at this
size:

| What                                                 | Today                                      |
| ---------------------------------------------------- | ------------------------------------------ |
| Jobs on one person's list                            | about 240 (average of 3 local accounts)    |
| One score                                            | about 4,500 tokens read, 1,200 written     |
| One sign-up                                          | about 1.1 million tokens read              |
| A million sign-ups in 60 days                        | about 4 million AI calls a day             |
| What the free AI service allowed on 31 December 2026 | about 1,000 calls, then refusals for hours |

The token counts are estimates from the prompt's size and the code's own note on answer length; the
rest is measured.

The owner chose to spend AI on the jobs most likely to be worth applying to, in their words "AI for
max(20, strong matches)", and to score any other job when the person opens it.

**What "strong" means here: a score of 4.0 or more.** The app draws the line in three places. The
dashboard's "Strong matches" figure and the tinted score badge use 4.0 (`web/lib/metrics-db.ts`,
`web/components/status-badge.tsx`); the verdict "Apply now" starts at 4.2 (`recommend` in
`src/lib/scoring.ts`); sign-up's count also takes in "Apply with tweaks", from 3.6
(`web/lib/onboarding.ts`). This design uses 4.0, the figure the owner sees under that name, and the
wider of the first two. The check reports 4.2 as well.

## What was measured

On 1 January 2027, with no AI calls, today's order without AI (`bestFitFirst` in
`src/lib/job-fit.ts`) was replayed over the 727 jobs already scored for the three local accounts:

| Account | Scored jobs | Scored 4.0 or more | Of those, in the order's first 20 | Scored 4.2 or more | Of those, in the first 20 |
| ------- | ----------- | ------------------ | --------------------------------- | ------------------ | ------------------------- |
| 1       | 87          | 14                 | 10                                | 9                  | 8                         |
| 2       | 274         | 6                  | 2                                 | 3                  | 0                         |
| 3       | 366         | 21                 | 2                                 | 6                  | 0                         |
| All     | 727         | 41                 | 14                                | 18                 | 8                         |

So cutting today's order at 20 would have hidden 27 of 41 strong jobs. For account 3 they sat as far
down as place 359. Why it misses:

- It compares skill words and years only. It knows nothing of level or kind of work, so it put
  "Senior…" jobs first for a CV with no years of work.
- Its reading of the years is wrong at times. It took "5 years" in one description as a requirement;
  the AI, which has to quote the posting for that, found none and rated the job 4.8.
- Shared words aren't skills. One job shared 0 of 6 skill words with the CV and the AI rated the
  skills 4 of 5.

Three more findings bear on the design:

- The AI's own score moves. One job listed in five cities, with the same text, got 3.9 to 4.8. Any
  line is soft, so the chosen set needs margin around it.
- Scoring each description once per person saves almost nothing: 14 of 727 rows share a description
  with another row.
- 30,718 of the 128,640 open jobs in the local copy have no stored description yet, about one in
  four.

The three accounts are versions of one early-career CV in AI and software. They say little about a
marketing manager with eight years. That is why the check below comes before anything is switched on.

## Goals

- The AI scores a chosen set of each person's jobs instead of all of them: about 30 on average
  instead of about 240.
- **The bar:** of the jobs that scoring everything would put at 4.0 or more, at least 9 in 10 are in
  the chosen set, counted over all the people in the check. No person with three or more such jobs
  has fewer than 2 in 3 of them chosen.
- A job the AI scores gets exactly today's score: the same prompt, the same sums.
- Any other job gets its score when the person opens it.
- A job without a score never looks as if it had one.
- With the worker awake, the first scores are still on screen about 10 seconds after the click.

## Before anything that calls the AI

**A paid AI service comes first, for both releases.** Release 1 reads facts for about 98,000 job
descriptions inside the shared scan. On the free service those calls would use up the allowance that
users' own scores depend on. So no part of this that calls the AI goes to production, and neither
part of the check is run, until production is on a paid service. The code and its tests, with made-up
answers, can be written before that.

The service must speak the OpenAI-style chat form, the only one `src/lib/llm.ts` speaks. Which
service is being worked out separately. If its model is not today's, the December agreement check
of the score prompt is run on the new model first; that belongs to choosing the service.

## Not included

Each of these is its own piece of work on the way to a million users:

- Choosing the paid AI service (above).
- The score prompt and the sums. An earlier round showed every shorter wording rated the skills lower
  (`docs/superpowers/specs/2026-12-30-score-first-design.md`), so the wording stays.
- More job sources for India. Today 4,534 of 128,640 open jobs name a place in India.
- The refresh after each shared scan, which runs one person at a time on one worker, and how many
  workers there are. This design lowers what a refresh spends on AI and changes nothing else about
  it.
- The move to Mumbai, the database's size, and more than one web server.

## What would make this a failure

- A person's best job sitting unscored, far down, under "Unlikely fit".
- A label that reads like a score and is trusted like one.
- The cut switched on before the bar is passed, because it is cheaper.
- A check that passes without testing anything: lists so short that every job is chosen, or strong
  jobs from software people only.
- Opening an unscored job and seeing nothing happen, or seeing the job vanish.

## Approaches

The owner chose between three ways of spending AI:

| Way                                                                         | AI scores per sign-up | What it gives up                                                  |
| --------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------- |
| A. No AI per person: the fit worked out from facts read once per job and CV | 0                     | no AI judgement of this CV against this job until a job is opened |
| **B. AI for the likeliest jobs, the rest when opened (chosen)**             | about 30              | the other jobs carry a label, not a score, until opened           |
| C. Today's way with a paid service                                          | about 240             | nothing in quality; several times B's cost (see "What it costs")  |

The owner chose B, with the rule "AI for max(20, strong matches)". My first cost figure for B, 100
times less than C, was wrong: it assumed a short rating per job, which the December checks ruled out.

Within B, what decides quality is how the set is chosen. Four ways, cheapest first:

| Chooser                                                                                   | AI cost                                 | Risk                                           |
| ----------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------- |
| 1. Today's word order                                                                     | none                                    | measured above: misses 27 of 41                |
| **2. Job facts read once by AI and shared by everyone, compared with the person in code** | one short call per job description      | little is stored about the person (see below)  |
| 3. As 2, plus one AI reading of each CV: the person's level and kinds of work             | one short call more per saved CV        | two AI readings have to agree on the same terms |
| 4. As 2, plus one AI call per person that picks from one-line summaries of their jobs     | about two scores' worth more per person | an extra step, and its own way of being wrong  |

This part was left to me. My call: build 2 and measure it; if it misses the bar, try 3, then 4. All
of them need the job facts, so nothing built for 2 is thrown away. Only 2 is specified below; 3 and
4 get their own short design if the check calls for them.

## What the user sees

### The list

```
 4.4  Platform Engineer · Acme                Apply now
 4.1  Backend Engineer · Northwind            Apply with tweaks
 3.2  Data Engineer · Globex                  Monitor
  –   Site Reliability Engineer · Initech     Possible fit
  –   Staff Engineer · Hooli                  Unlikely fit · asks for 8+ years, you have about 3
```

- Jobs with a score come first, as today. Jobs without one follow, the likelier first.
- A job without a score shows a dash where the score goes and one of two labels: "Possible fit" or
  "Unlikely fit". "Unlikely fit" always gives its reason in a few words, from what decided it: the
  years, the level, or the kind of work.
- The labels are words only: no number, no stars, no bar, and none of the verdict colours.
- A chosen job that waits for its score shows "waiting for its score", as today.
- The tabs and the counts ("Strong matches", "Apply") count scored jobs only, as today.

### Opening a job without a score

```
Site Reliability Engineer — Initech
────────────────────────────────────────
Scoring this job against your CV. This usually takes about 10 seconds.

  Possible fit
```

- Opening it starts its score, the way opening an unwritten report starts the report today. The score
  replaces the label when it is saved, and the row takes its place among the scored ones by the
  list's existing rule (nothing moves while the person is in the list).
- A job the person opened is never deleted by its own score. If its description rules them out, it
  stays, with the low score and the reason the score already gives ("Kept down because: …").
- If it fails: "We couldn't score this job." with "Try again". If the page couldn't be read, the
  existing note and the box for pasting the description show, as today.
- A person gets 30 such scores a day (my call; the number is one constant). After that an opened job
  shows its label and reason and "You've used today's 30 scores. More tomorrow."
- A job the person adds by hand is always scored, as today, and doesn't count against the 30.

### Reports

A report is still written the moment its job is opened, as today. What changes is how many are
written ahead: the 10 best jobs after a scoring run, where today it is up to 50 (my call; see "What
it costs").

### Sign-up

The first run scores the chosen set and is then done. "Still to score" counts chosen jobs only, so
sign-up ends when they are scored, not when the whole list is.

## How it is built

Two releases. The first changes nothing a user can see except the order jobs are scored in, and that
jobs whose description rules a person out leave their list sooner. The second makes the cut, and
goes out only once the check is passed.

### Release 1: job facts and the chooser

**Job facts.** One short AI call per description reads, from the posting alone:

- the kind of work, in two to four words, and one of a fixed list of fields (the builder writes the
  list: about 15, covering work outside software);
- the level, from a fixed ladder: intern, junior, mid, senior, lead or staff, manager, director or
  above;
- the skills it requires, and separately the ones it only prefers;
- the eligibility block, in the score prompt's own words and line forms (`ELIGIBILITY` in
  `src/lib/prompt.ts`): sponsorship, work authorisation, fewest years, clearance, where remote work
  is allowed, languages, each with its quote. It is read and checked by the code that reads it from a
  score today (`parseEligibility`, `quote-evidence.ts`).

The first three go in a new column on `Posting`, with when they were read and by which model. The
eligibility facts go in `Posting.eligibility`, which exists and which matching already reads
(`src/lib/preference-fit.ts`). Today that column is filled only after a score ruled someone out. Once
it is filled for every posting, a job whose description rules a person out is kept off their list by
the scan, or removed by the next one, without a score being spent on it. Today such a job is scored
first and removed afterwards, so the list ends the same and gets there sooner.

Where they are read:

- **In the shared scan**, after descriptions are read, for open postings that have a description and
  no facts: a plain loop held to a rate the service allows, with a cap per scan. The same loop can be
  run from the command line to work through the postings that already have a description (97,922 of
  128,640 in the local copy on 1 January; production's count wasn't checked). No batch path is built.
- **In a person's own run**, for the jobs on their list that still lack facts, after it has read
  their missing descriptions (next section).

Changing a posting's description clears its facts. A change of model re-reads nothing by itself;
reading them again is a deliberate one-off.

About 1,500 tokens read and 300 written each (estimate). They are facts about the posting only,
shared by every user, and hold nothing about a person.

**The chooser.** `bestFitFirst` in `src/lib/job-fit.ts` is replaced by a function that gives each of
a person's jobs:

- a place in the order;
- one of three labels: likely, possible, unlikely;
- for "unlikely", the reason.

It compares the job's facts with the person. Little is stored about the person today: the years
counted from the CV, the skills found in it, the titles they want (`target_roles`) and the level
words they ruled out (`seniority_exclusions`). The profile holds no level and no kind of work, so the
chooser works both out in code, from the years and the titles of the CV's jobs. This is the thin side
of chooser 2, and what chooser 3 would replace.

It stays a pure function. A job without facts lands mid-list as "possible", as a job without a
description does today. "Likely" means the chooser expects 4.0 or more. How the facts are weighed is
the builder's to work out against the check.

The label, reason and place are stored with the job on the person's list, so the web server doesn't
work them out for 240 jobs on each request. They are worked out when a job is added to the list, when
facts arrive for a job already on lists, and wherever scores are worked out again today after a
profile or CV change (`rescoreJobs`, called from `src/lib/tracker.ts`).

In this release every job is still scored. Only the order changes.

### Checking the chooser

The check decides whether release 2 goes out. No such script exists in the repository yet (December's
checks were run from scratch files), so it is built here from nothing and kept: made-up accounts,
their lists, a score for every job, and the replay. It is run again before any later change to the
chooser or the facts prompt.

1. **A first look, on what is already stored.** Read the facts of the 727 local jobs (727 short
   calls) and replay the chooser over them against their stored scores. This costs no scoring calls
   and shows early whether level and kind of work fix the misses above. It covers one kind of CV, so
   passing it proves nothing by itself.
2. **The check itself.** Made-up professionals, at least ten: different fields, at least four of
   them outside software (marketing, finance, design, sales or operations), 2 to 12 years of work,
   living in Indian cities. Each gets the list a scan gives them from the real job corpus, cut to
   200 jobs, and every job on it is scored the way it is today. Then the chooser is run over the
   same lists, knowing what production's would know at that point: the facts of every job whose
   description could be read.

The check tests the chooser, not how many jobs India has. So each person's list must have at least
100 jobs, and their preferences may take in remote work and other countries to get there. It counts
as run only if it holds:

- at least 60 jobs scored 4.0 or more in all;
- at least six people with three or more such jobs, at least three of them outside software.

If ten people don't reach that, more are added, about 200 scores each.

It reports, for all of them together and for each person, at 4.0 and at 4.2:

| Measure                                                               | Must be          |
| --------------------------------------------------------------------- | ---------------- |
| Jobs scored 4.0 or more that are in the chosen set                    | 9 in 10 or more  |
| The same, for each person with three or more such jobs                | 2 in 3 or more   |
| Size of the chosen set, on average                                    | 30 or fewer      |
| Jobs labelled "Unlikely fit" that the full scoring put at 3.6 or more | 1 in 20 or fewer |

If chooser 2 misses, chooser 3 is designed and checked the same way, then 4. If none passes within
30 jobs a person, release 2 does not go out: the owner gets the measured trade (how many strong jobs
are found at 20, 30, 45 and 60 jobs a person) and decides.

### Release 2: the cut

**The rule.** A person's chosen set is every open job labelled "likely", filled up to 20 with the
next jobs in the order when there are fewer. Jobs the person closed out (Discarded, Rejected, SKIP)
are left out, as background runs leave them out today. A scoring run scores the chosen jobs that have
no score yet, best first, and nothing else. This is the owner's "max(20, strong matches)", with
"strong" read before scoring as the chooser's "likely".

**A run still reads the whole list's missing descriptions.** Today a run opens the pages of the jobs
whose description isn't stored. It goes on doing that for every job on the list, not only the chosen
ones, and then reads their facts, because a job without facts can never be chosen and one job in four
has no description yet. What it reads is stored for everyone, so this work shrinks as people sign up.
To keep the first scores at about 10 seconds, the run starts on the best of the jobs it already has
facts for, and settles the rest of the set once the missing ones are read. A job scored early that
ends up outside the set keeps its score.

- The dashboard's scoring run (`evaluate:all`, today `--limit 99999`) follows the rule. Nothing a
  user can press scores a whole list any more.
- The background refresh follows it too: after matching, it scores the new jobs that are in the
  chosen set, still at most 50 a run (`REFRESH_SCORES`).
- Scores that exist stay. Nothing is unscored.
- The owner's command-line `--recheck` and `--limit` stay as they are.

**Scoring one job.** A new per-job command beside `report`, queued from its own route by application
id, which scores that one job through the existing scoring run (`evaluatePending` with `onlyRow`,
which is the application id already). It skips the step that removes jobs a description rules out
(`removeMisfits` at the end of `evaluatePending`), so the opened job stays. The route checks the job
is the user's, answers 404 for anyone else's, refuses when the day's 30 are used, and starts nothing
new while that job is already being scored. The day's count comes from the person's own queue rows of
that command since midnight in their time zone, so nothing new is stored for it.

The worker tier is unchanged here: one worker, two slots, one kept free for clicks. How many people
can open jobs at the same moment is decided by the worker work listed under "Not included", which
has to follow before a large launch.

**Reports written ahead.** After a scoring run, `reports` writes at most 10 (`MOST_REPORTS` in
`src/cli/reports.ts`, today 50), the best score first, as a refresh already does
(`REFRESH_REPORTS`). The others are written when opened.

**Counts.** Wherever "still to score" is worked out (the sign-up steps and the dashboard's
progress), it counts chosen jobs without a score, not all jobs without one.

## What it costs

Estimates for a million sign-ups, at 4,500 tokens read and 1,200 written a score, and 4,700 read and
2,300 written a report:

| What                                                   | Calls         | Tokens read   | Tokens written |
| ------------------------------------------------------ | ------------- | ------------- | -------------- |
| Today: 240 scores each                                 | 240 million   | 1,080 billion | 288 billion    |
| Today: reports written ahead, about 30 each            | 30 million    | 141 billion   | 69 billion     |
| **After: 30 scores each**                              | 30 million    | 135 billion   | 36 billion     |
| **After: 10 reports written ahead each**               | 10 million    | 47 billion    | 23 billion     |
| After: job facts, once for every open job              | 130,000 short | 0.2 billion   | 0.04 billion   |
| After: facts for a list's unread jobs, about 60 at first | shrinking   | under 90 billion | under 18 billion |

- Together that is about 7 times less read and 6 times less written than today, before the last row.
- The last row is the worst case, as if every person were the first to meet every unread job on their
  list. In practice each job's facts are read once for everyone, so it falls quickly towards the row
  above it.
- The reports matter as much as the scores. Left at up to 50, they would write more than the scores
  do. The three local accounts have 10, 33 and 40 jobs at 3.6 or more, which is what gets a report
  today.
- Scores people start by opening jobs come on top and can't be estimated yet; the 30 a day bounds
  them. New jobs after sign-up add scores only when they land in the chosen set.

Not used here, and worth a look once a service is chosen: the prompt puts the CV and profile before
the job and the fixed instructions after it. A service that charges less for a repeated start of a
prompt would discount only the CV and profile unless the instructions move in front of the job, and
moving them changes the prompt, which needs the December agreement check again.

## Left to the builder

- How the chooser weighs level, kind of work, years and skills, how it works out the person's level
  and kind of work, and where "likely" and "unlikely" begin, tuned against the check.
- The fixed list of fields, and the exact shape of the stored facts.
- The wording of the facts prompt, how an answer that can't be read is retried, and the cap per scan.
- The made-up people for the check.
- Whether the label and reason go in the account export (they are about the person, so I'd include
  them).
- The names of the new column, command and route.

## Calls I made

The owner decided: B, the rule "max(20, strong matches)", and scoring the rest when opened. These are
mine, and can be changed:

- "Strong" is 4.0 or more, the dashboard's "Strong matches" figure, and before scoring it means the
  chooser's "likely".
- The bar: 9 in 10 overall, 2 in 3 for each person, and at most 30 jobs a person on average.
- What the check must hold to count: lists of 100 or more, 60 strong jobs, six people with three or
  more, three of them outside software.
- Chooser 2 first; 3, then 4, only if it misses.
- The facts call also reads who can be hired, so jobs that rule a person out leave before a score is
  spent on them.
- A run still reads every missing description on the list.
- An opened job is never deleted by its own score.
- 30 opened-job scores a person a day.
- 10 reports written ahead after a run instead of up to 50.
- Two labels shown, "Possible fit" and "Unlikely fit", with no number.
- Opening a job starts its score, with no extra button.
- Two releases with the check between them, no settings switch, and nothing that calls the AI before
  the paid service.
