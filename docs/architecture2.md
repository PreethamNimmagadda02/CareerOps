# The pipeline, step by step

This page follows a job from a job board to a tailored résumé. For the parts and where they run, see [Architecture](ARCHITECTURE.md).

```mermaid
flowchart TD
    B[Job boards] -->|every 6 hours| S(Shared scanner)
    S --> P[(Posting: shared by all users)]
    P --> M(Match against one user's preferences)
    M --> A[(Application: one user's jobs)]
    A --> E(Score with the LLM)
    E -->|report| R[S3 or MinIO]
    E -->|score and verdict| A
    A --> T(Tailor the résumé)
    T --> V{User reviews the draft}
    V -->|approves| C(Make the PDF)
    C --> R
```

## 1. Read the job boards

`npm run scan:portals` (`src/cli/scan-portals.ts`) runs every six hours for the whole system.

- It loads enabled companies from the `Portal` table.
- It reads Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Personio and Workday boards directly (`src/lib/sources/`). Other careers pages, and boards that fail, open in headless Chromium.
- It saves what it finds to `Posting`, and closes a posting once two successful scans of its board in a row have missed it.
- It caches up to 300 job descriptions a run and rates how far each listing can be trusted.
- It queues a `refresh` for each active user, which does steps 2 and 3 in the background and scores at most 20 jobs a day.

## 2. Match jobs to a user

`npm run scan` (`src/cli/scan.ts`) doesn't read any job boards. It compares open postings with the user's job titles and locations (`src/lib/matching.ts`), then adds the matches to `Application`. With `scan:fallback` it also opens each new match in a browser first, to drop jobs that have closed.

## 3. Score them

`npm run evaluate` (`src/cli/evaluate.ts`) scores jobs that have no score yet.

1. It uses the description the user pasted, then the cached one, and only then opens the page. A page it can't read, such as a sign-in wall, stays unscored.
2. It sends the description, CV and profile to an OpenAI-compatible provider: NVIDIA by default, or OpenCode Zen.
3. The reply has sections A to F (role, CV match, level, pay, CV changes, interview prep), eligibility facts, a score and a verdict.
4. The report goes to S3 or MinIO. The score, verdict and eligibility go to `Application`.

The score out of 5 is a weighted average: technical fit 35%, level 30%, location 15%, growth 10% and domain 10%.

## 4. Tailor the résumé

1. `tailor` picks and rewords lines from the CV for one scored job. Each line is checked against the CV before the draft is saved.
2. The user reviews, edits and approves the draft in the dashboard.
3. `render-cv` checks the draft against the CV again, prints the PDF in Chromium and stores it.

## 5. Track the application

The dashboard and `npm run tracker` read and update the same `Application` rows. Status changes made in the dashboard are also kept as a history in `ApplicationEvent`.
