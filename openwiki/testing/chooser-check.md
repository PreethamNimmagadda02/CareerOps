# The Chooser Check

The chooser (`src/lib/job-fit.ts`) works out, with no AI call, which of a person's jobs are likely to score well. Today it only sets the order jobs are scored in. The next release scores only the jobs it chooses, so a strong job it misses is a job the person never sees a score for.

The check measures that before it can happen: it scores **every** job on a set of lists, runs the chooser over the same lists, and counts how many of the jobs that scored 4.0 or more the chooser had chosen. Scoring is cut to the chosen jobs only after the check has passed.

**Run it again before any change to** `src/lib/job-fit.ts`, `src/lib/work-kinds.ts` or the facts prompt in `src/lib/job-facts.ts`.

The sums are in `src/lib/chooser-check.ts` (tested in `tests/chooser-check.test.ts`); the command is `scripts/check-chooser.ts`.

## The Two Commands

```bash
# A first look: the jobs that already have a score, on the database DATABASE_URL names
npm run check:chooser -- --stored [--no-read] [--yes]

# The check itself: twelve made-up people, on a database whose name ends in _test
npm run check:chooser -- --people scripts/check-people [--yes]
```

Both say which AI service they would call and how often, and stop there. They call it only with `--yes`. Without `--yes` no step that can ask the AI runs at all, even when the count says nothing is left to ask.

|              | `--stored`                                                                                                               | `--people`                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Whose jobs   | every user with a CV: their scored jobs that have a link, except those added by hand                                     | the people in `scripts/check-people/`                                                   |
| AI calls     | one short call for each posting whose facts nobody has read (`--no-read` skips them)                                     | one score for each job (200 a person) and one short call for each posting without facts |
| Writes       | the facts it reads, on `Posting`; nothing on anyone's list                                                               | users, lists, scores and facts, in the `_test` database                                 |
| Can it pass? | With one kind of CV it always ends "does not count". It shows early whether the chooser finds that person's strong jobs. | Yes. This is the run the decision rests on.                                             |

With today's postings, `--people` asks for about 2,400 scores and about 2,100 short calls.

**`--stored --yes` on a real database changes who is shown a job.** The facts it reads include who can be hired, stored on `Posting.eligibility`, which the next match reads: a job whose description rules a person out then stays off their list ([Scan: What the Facts Change](../workflows/scan.md#what-the-facts-change)). `--stored --no-read` writes nothing.

## The People

`scripts/check-people/` holds twelve made-up professionals, one JSON file each: `{ "name", "software", "profile", "cv" }`. Six work in software and six outside it (marketing, finance, design, sales, operations, customer success). All live in Indian cities and have 2 to 12 years of work. Three hold the grade titles firms in India use (an AVP, an Assistant Manager, a Deputy Manager), which say less about a person's level than the words suggest. `tests/check-people.test.ts` holds the set to that.

The check tests the chooser, not how many jobs India has. From India and remote work alone most people outside software get fewer than 100 jobs, so each person is also open to as many other countries as their list needs: none for the backend engineer, eight for the financial analyst.

## Setting Up the Test Database

`--people` refuses any database whose name doesn't end in `_test`: it makes users and scores their jobs. The database needs this repository's tables, the open postings with their descriptions, and the portals.

```bash
FROM='postgresql://…/careerops'             # has the postings: local dev, or a copy of production
TO='postgresql://…/careerops_check_test'    # empty, and its name ends in _test

DATABASE_URL="$TO" npx prisma migrate deploy

PORTAL='id, name, "careersUrl", api, enabled, "createdAt", "updatedAt", "employerName"'
POSTING='id, url, company, title, location, source, active, jd, "jdFetchedAt", "firstSeenAt", "lastSeenAt", "createdAt", "updatedAt", "missedScans", "closedAt", "postedAt", "groupKey", "trustLevel", "trustReasons", eligibility, facts, "factsAt"'

psql "$FROM" -c "COPY (SELECT $PORTAL FROM \"Portal\") TO STDOUT" \
  | psql "$TO" -c "COPY \"Portal\"($PORTAL) FROM STDIN"
psql "$FROM" -c "COPY (SELECT $POSTING FROM \"Posting\" WHERE active) TO STDOUT" \
  | psql "$TO" -c "COPY \"Posting\"($POSTING) FROM STDIN"
```

- **Size.** 128,509 open postings with their descriptions copied in half a minute and made a database of about 500 MB.
- **Columns.** The two lists name today's columns. Leave `facts, "factsAt"` off when the source database doesn't have them yet, and add a column here when a migration adds one the match or the chooser reads.
- **Descriptions matter.** Copy `jd`. Without it every job's page is fetched from its board during the run, and the count of short calls printed beforehand is 0.
- **Not from live production during a deploy.** The copy holds a read lock on `Posting` while it runs, and a migration waits behind it.

A real run also needs:

- `DATABASE_URL` set to the `_test` database.
- The AI service's key (`NVIDIA_API_KEY` for the default; `CAREER_OPS_PROVIDER` and `CAREER_OPS_MODEL` pick another, as for `npm run evaluate`).
- Playwright's Chromium (`npx playwright install chromium`), for the jobs that have no stored description and whose board doesn't hand out the text.

## What a Run Does

`--people` works in two parts.

**First, with no AI call and without `--yes`:** it makes each person a user (`check-<file name>@check.invalid`), saves their profile and CV, matches them against the postings, and keeps 200 of the matched jobs, picked at random with a fixed seed so every run keeps the same ones. It prints each list's size. If any list has fewer than 100 jobs it stops, with nothing scored. Then it prints what it would ask the AI and, without `--yes`, stops.

**Then, with `--yes`, for each person:** it scores every job the way `npm run evaluate` does, reads the facts of the postings that have none, stores each job's fit and the chosen set (`refitJobs`), and reads the rows back. A job whose page can't be read is tried once and left out. Jobs whose description rules the person out leave the list while it is scored, as they do for a real user, which is one reason lists start at 200 when 100 are needed.

**Running it again costs nothing that is already done.** Users, lists, scores and facts stay in the database. A run that was cut short goes on where it stopped. After a change to the chooser, the same command (no `--yes` needed when nothing is left to ask) works the fits out again and prints the new result.

- To check a changed **facts prompt**, empty the facts first, so they are read again: `UPDATE "Posting" SET facts = NULL, "factsAt" = NULL;`
- To **start over** (new lists, new scores), delete the users: `DELETE FROM "User" WHERE email LIKE 'check-%@check.invalid';` A changed person file takes effect only then.

## Reading the Result

The report is printed twice: with 4.0 as the line a job is strong at, then with 4.2. The verdict goes by 4.0.

```
At 4.0:
  Jobs scored 4.0 or more: 212, of which chosen: 197 (93%)
  Chosen set, on average: 27.4 jobs
  Labelled unlikely: 480, of which scored 3.6 or more: 11 (2%)
  Found by scoring the first 20: 171, 30: 194, 45: 205, 60: 209
  Aarav Mehta (software): 196 jobs, 23 scored 4.0 or more, 21 of them chosen, 31 chosen in all
  …
```

(The numbers above are made up to show the shape.)

| Line                                      | What it says                                                                                                                                                            |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Jobs scored 4.0 or more … of which chosen | The strong jobs over everyone, and how many of them were in someone's chosen set. The main measure.                                                                     |
| Chosen set, on average                    | How many jobs a person's chosen set holds. This is what the cut would cost: the AI calls a person.                                                                      |
| Labelled unlikely … scored 3.6 or more    | How often the "unlikely" label was wrong about a good job.                                                                                                              |
| Found by scoring the first 20, 30, 45, 60 | The strong jobs found if each person's first so many jobs in the chooser's order were scored, whatever their label. If the check fails, this is the trade to decide on. |
| One line a person                         | Their list, their strong jobs, how many of those were chosen, and the size of their chosen set.                                                                         |

**The check counts only if** there was enough to measure:

- every list has 100 jobs or more;
- 60 jobs or more scored 4.0 or more, over everyone;
- six people or more have three or more such jobs, and three of those people work outside software.

**It passes only if** all of these hold:

| Measure                                                | Must be          |
| ------------------------------------------------------ | ---------------- |
| Jobs scored 4.0 or more that were chosen               | 9 in 10 or more  |
| The same, for each person with three or more such jobs | 2 in 3 or more   |
| Size of the chosen set, on average                     | 30 or fewer      |
| Jobs labelled unlikely that scored 3.6 or more         | 1 in 20 or fewer |

The command ends with:

| Code | Meaning                                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | The check counts and passed.                                                                                                                |
| 1    | The check counts and failed. Each reason is listed.                                                                                         |
| 2    | Too little to tell ("does not count"), or nothing was asked because `--yes` was missing.                                                    |
| 3    | It could not run: a wrong option, a database that isn't a `_test` one, a person file that isn't ready, or the AI service stopped answering. |

## When It Fails

The chooser is tuned with `LIKELY_FROM`, `WEIGHT` and `CHOSEN_FLOOR` in `src/lib/job-fit.ts`, and with the level rungs (`RUNG`) and the neighbouring fields (`NEAR_FIELDS`) in `src/lib/work-kinds.ts`. Change them, run the whole test suite, and run the check again: the scores are kept, so a tuning round asks the AI nothing.

**A pass reached by tuning is optimistic.** The settings were then fitted to these twelve people, and the same twelve judged them. Before trusting it, add people the tuning never saw (new files in `scripts/check-people/`; the run makes and scores only the new ones, about 200 scores each) and see that the check still passes with the settings unchanged.

If no setting passes within 30 jobs a person, the cut does not go out. The "Found by scoring the first…" line is then what the owner decides from.

## See Also

- [Evaluate: Which Jobs Are Scored First](../workflows/evaluate.md#which-jobs-are-scored-first) — the chooser, its labels and the chosen set
- [Scan: Job Facts](../workflows/scan.md#job-facts) — what the short AI call reads
- [Testing Overview](overview.md)
