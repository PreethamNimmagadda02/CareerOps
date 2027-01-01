# Scan Workflow: Job Discovery

The scan workflow discovers relevant jobs across configured company portals and adds them to the Postgres applications table for later evaluation. A shared scan (`npm run scan:portals`) reads the job boards once for all users; `npm run scan` then matches the saved postings to one user.

## High-Level Flow

```
Shared scan: Postgres (Portal)
    ↓
For each enabled company:
  - Try structured API (Greenhouse, Lever, Ashby, SmartRecruiters,
    Workable, Recruitee, Personio, Workday)
  - Fall back to Playwright browser if --fallback
    ↓
Postgres Posting
    ↓
User's scan: filter by title, engineering relevance, location
    ↓
  Check for duplicates (by URL)
    ↓
Postgres Application table (insert new rows with score=N/A)
```

## Running a Scan

### Basic Scan

```bash
npm run scan
```

Matches the saved postings to your job preferences.

### Scan with Open-Job Check

```bash
npm run scan:fallback
```

The same, but first checks each new match is still open (see [Still Open](#still-open)).

### Scan Options

```bash
npm run scan -- \
  --compact              # Print the shortlist
  --fallback             # Check new matches are still open
  --browser-concurrency 8 # Max parallel browser instances (default 3; scan:fallback uses 8)
```

## Configuration: Scan Targets & Job Titles

Scan targets are stored in Postgres (`Portal` table). Manage them with the `portals` CLI:

### List Portals

```bash
npm run portals -- list
```

Example output:
```
✓ [<id>] Acme  [ashby]  https://jobs.ashbyhq.com/acme
```

### Add a Portal

```bash
npm run portals -- add --name "CompanyName" --url "https://company.careers.url"
```

The scanner recognises the job board from the URL (see [Structured API Support](#structured-api-support)). For a Greenhouse company whose careers page is on its own site, give the API endpoint instead:

```bash
npm run portals -- add --name "CustomCorp" --api "https://boards-api.greenhouse.io/v1/boards/customcorp/jobs"
```

### Update a Portal

```bash
npm run portals -- update --name "CompanyName" --url "https://new.url"
npm run portals -- update --name "CompanyName" --api "https://new.api"
```

### Delete a Portal

```bash
npm run portals -- delete --name "CompanyName"
```

### Enable / Disable a Portal

```bash
npm run portals -- enable --name "CompanyName"
npm run portals -- disable --name "CompanyName"
```

### Job Titles

Which titles count as a match is part of each user's profile, not a `portals` command. Set it on the dashboard's Profile page, under **Job preferences**:
- **Job titles you want** — for example "software engineer", "backend engineer"
- **Avoid these roles** — words that rule a title out, for example "sales", "senior"

**Important:** A scan needs at least one job title you want, and a preferred location or remote work allowed. Without them it stops before matching anything.

## Filtering Logic

### Title Matching

A job's title must:
1. **Contain a title you want**, or the field of one and the role of one ("backend" and "engineer"), as whole words. Case and accents don't matter.
2. **Contain nothing you avoid**

Examples:
```
Job titles you want: software engineer, backend engineer
Avoid these roles:   sales, solutions

✓ "Senior Software Engineer" — contains "software engineer"
✓ "Engineer, Backend Platform" — has "backend" and "engineer"
✗ "Sales Engineer" — contains "sales"
✗ "Solutions Architect" — contains "solutions"
✗ "Data Scientist" — not a title you want
```

### Location Matching

The scan keeps a job when its location fits your profile's **Job preferences** section:
- **Preferred locations** — a city keeps jobs there, a country keeps jobs anywhere in it. With both, the country only keeps jobs whose location names it.
- **How you want to work** — remote, hybrid and on-site, each chosen on its own. Remote jobs are kept wherever they are, unless the posting limits them to countries outside your preferred locations and the countries you can work in. A job that doesn't state its setup counts as hybrid or on-site, never as remote.

The countries you can work in are the ones you answered Yes for under **Where do you want to work?** ("Without a sponsor?") in the same section. Only a profile that names no country there still uses the eligible locations saved with older versions.

Places are matched across spellings and languages: "München" and "Munich" are the same city.

Whether you can take a job (visa sponsorship, work rights, languages) is checked later, when the job is scored.

### Still Open

A board's list can keep a job that is closed, so a user's scan checks each job it is about to add (`src/lib/url-validator.ts`):
- **Greenhouse, SmartRecruiters, Lever and Ashby** are asked about that one job, which takes under a second (`src/lib/job-opening.ts`). For Lever and Ashby it is the job's page that is asked, because their lists are the ones that go stale.
- **Everything else**, and any job whose board was busy or refused, is opened in a browser.

A closed job is left out. A page that answers 403, 429 or a server error says nothing about the job, so that job stays. An open one gets its description stored if it had none.

## Deduplication

### One card per job

A company often posts one job once for each city. A user's scan puts those postings on one card: the card links to the posting in the best place for the user (a preferred location first), and `Application.otherPlaces` lists the others. It is scored once.

Postings are copies when the company and the title are the same, once a place at the end of the title ("Data Engineer, Berlin") is taken off, their places differ, and their stored descriptions aren't clearly about different work (`src/lib/job-copies.ts`).

Each scan brings the cards up to date:
- Cards made for copies before this rule are merged, except ones the user has changed, noted on or applied to: those are never removed or moved.
- When a card's own posting closes and the job is still open elsewhere, the card moves to that posting and keeps its score.

### One row per link

Postings are also deduplicated by **URL** at write time:

```
Postgres Application table has a unique index on (userId, url)
```

This means:
- If you scan the same company twice, duplicate URLs are ignored
- The unique index prevents accidental duplicate inserts at the DB level
- No need to pre-load existing jobs into memory (O(1) space efficiency)

## Structured API Support

The board is recognised from the careers URL. Each board has a reader in `src/lib/sources/`.

| Board | Careers URL | API read |
|-------|-------------|----------|
| Greenhouse | `boards.greenhouse.io/{slug}`, `job-boards.greenhouse.io/{slug}`; EU boards on `boards.eu.greenhouse.io` and `job-boards.eu.greenhouse.io` | `https://boards-api.greenhouse.io/v1/boards/{slug}/jobs` |
| Lever | `jobs.lever.co/{slug}`, `jobs.eu.lever.co/{slug}` | `https://api.lever.co/v0/postings/{slug}?mode=json` (`api.eu.lever.co` for EU boards) |
| Ashby | `jobs.ashbyhq.com/{slug}` | `https://api.ashbyhq.com/posting-api/job-board/{slug}` |
| SmartRecruiters | `careers.smartrecruiters.com/{slug}`, `jobs.smartrecruiters.com/{slug}` | `https://api.smartrecruiters.com/v1/companies/{slug}/postings` |
| Workable | `apply.workable.com/{slug}`, `{slug}.workable.com` | `https://apply.workable.com/api/v1/widget/accounts/{slug}` |
| Recruitee | `{slug}.recruitee.com` | `https://{slug}.recruitee.com/api/offers/` |
| Personio | `{slug}.jobs.personio.de`, `{slug}.jobs.personio.com` | `/xml` on the same host |
| Workday | `{slug}.wd1.myworkdayjobs.com/{site}` (any `wd` number) | `/wday/cxs/{slug}/{site}/jobs` on the same host |

Examples:
```bash
npm run portals -- add --name "Acme" --url "https://jobs.ashbyhq.com/acme"
npm run portals -- add --name "Anthropic" --api "https://boards-api.greenhouse.io/v1/boards/anthropic/jobs"
```

### Browser Fallback (Playwright)

For companies without a structured API, the shared scan uses Playwright to read the careers page:

```bash
npm run scan:portals
```

The browser reads the `careersUrl` and extracts all visible job listings. It's slower but works with any website.

## Job Facts

After the shared scan has stored the postings and read their descriptions, it asks the AI one short question for each description that has no facts yet:

- the kind of work, in a few words, and its field (one of a fixed list, see `src/lib/work-kinds.ts`);
- the level, on one ladder: intern, junior, mid, senior, lead, manager, director;
- the skills it requires, and the ones it only prefers;
- who can be hired, in the same lines a score asks for (sponsorship, work authorisation, fewest years, clearance, where remote work is allowed, languages).

The answer is stored with the posting and shared by every user. It says nothing about any person. Each person's jobs are then ordered and labelled from it without another AI call (see [Evaluate Workflow](./evaluate.md)).

- One scan reads at most 2,000 (`--facts-limit N`; `0` reads none). The rest wait for the next scan.
- The step takes at most 15 minutes of a scan (`FACTS_STEP_MS` in `src/lib/facts-run.ts`). A busy AI service slows it down; when the time is up it says how far it got, and the next scan goes on.
- A posting whose answer couldn't be read is asked about again after a day.
- When the AI service is busy or gone, the scan still finishes and says how far the step got. When the service refuses the key, the step stops asking at once and marks no posting as tried.
- A description that changes loses its facts, and they are read again.

`npm run facts` works through a backlog outside a scan (see [CLI Commands](../operations/cli.md)).

### Off Until the AI Service Is Paid For

**Every scan command passes `--facts-limit 0` today**, so no scan reads any facts:

- `scan:portals` and `scan:portals:prod` in `package.json` (the second is what production's scheduled task runs);
- the `scan-scheduler` in `docker-compose.yml`.

Left on, each scan would make up to 2,000 AI calls, four times a day, and the free service has refused every call for hours after about 1,000. `tests/facts-off-until-paid.test.ts` fails when one of the three loses the flag.

To turn the step on, once production calls a paid service:

1. Remove `--facts-limit 0` from the three commands, and change `tests/facts-off-until-paid.test.ts` with them. Deploy.
2. Read a first 200 and look at the result: `npm run facts -- --limit 200`. If more than a few in a hundred fail, fix the prompt or the reading (`src/lib/job-facts.ts`) before going on. A posting whose answer can't be read is asked about again every day for as long as it is open.
3. Work through the rest: `npm run facts`, again until it prints `0 left`. Don't wait for the scans to do it: they read 2,000 a run.

### What the Facts Change

- **The order jobs are scored in.** A posting without facts stands mid-list as "possible" for everyone. So while no facts are read, a person's jobs are scored in the order they arrived. That is a worse order than the one this replaced, which compared each stored description's skills and years with the CV. **So this code should reach production together with the paid service, not before it,** and step 3 above follows straight after.
- **Who is shown a job.** The facts include who can be hired, stored where a score stores the same thing (`Posting.eligibility`). The next match reads it, so a job whose description rules a person out stays off their list without anyone's score having read it first. How many jobs that keeps off lists hasn't been measured yet.

## Concurrency & Performance

### API Scanning (Structured)

- Default: 12 parallel API calls
- Each API call is fast (~200ms)
- **Bottleneck:** API rate limits (if any)

```bash
npm run scan:portals -- --concurrency 24  # More parallel calls
```

### Browser Scanning (Fallback)

- `scan:portals` uses 8 parallel Playwright instances
- Each browser session is memory-intensive
- **Bottleneck:** CPU and memory

```bash
npm run scan:portals -- --browser-concurrency 4  # Fewer browsers
```

You can combine both limits:

```bash
npm run scan:portals -- --concurrency 12 --browser-concurrency 6
```

## Troubleshooting

### Scan is blocked: job preferences are missing

**Error:**
```
❌ Scan blocked — job preferences are missing:
```

**Fix:** Add at least one job title, and a preferred location or remote work, on the dashboard's Profile page, under **Job preferences**. Then run `npm run scan` again.

### Browser crashes during fallback scan

**Error:**
```
Playwright: timeout waiting for selector on page
```

**Fix:**
- Reduce browser concurrency: `--browser-concurrency 2`
- Disable problematic portals: `npm run portals -- disable --name "ProblematicSite"`
- Check Playwright is installed: `npx playwright install chromium`

### API returns unexpected data format

**Symptom:** Scan completes but finds zero jobs from a known portal.

**Diagnosis:** The API response format may have changed.

**Fix:**
1. Test the API manually: `curl "https://api.ashbyhq.com/posting-api/job-board/SLUG"`
2. Check the response structure in the board's reader in `src/lib/sources/`
3. File an issue or submit a PR to update the parser

## Typical Workflow

```bash
# 1. Set up your scan targets (once)
npm run portals -- add --name "Acme" --url "https://jobs.ashbyhq.com/acme"
npm run portals -- add --name "Initech" --url "https://boards.greenhouse.io/initech"

# 2. Set the job titles you want (once)
#    Dashboard → Profile → Job preferences

# 3. Read the boards, then match (daily or weekly)
npm run scan:portals
npm run scan:fallback

# 4. View the shortlist on the dashboard

# 5. Evaluate top candidates
npm run evaluate -- --limit 5
```

## Key Files

- `src/cli/scan-portals.ts`, `src/lib/global-scan.ts` — Shared scan
- `src/cli/scan.ts`, `src/lib/user-match.ts` — One user's scan
- `src/lib/scanner.ts` — Picks the board's API or the browser for each company
- `src/lib/sources/` — One reader per board: Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Personio, Workday
- `src/lib/job-facts.ts`, `src/lib/facts-run.ts` — The job-facts prompt, and the run that asks it
- `src/lib/matching.ts` — Title, location, and engineering filters
- `src/lib/job-opening.ts` — Asks a job's board whether the job is still open
- `src/lib/job-url.ts` — Tells whether two links are one job: only click tracking (`utm_…`, `gh_src`) is ignored, because many employers tell their jobs apart by the query (`?gh_jid=…`)
- `src/lib/portals-db.ts` — Load Portal from Postgres

## See Also

- [Workflows Overview](./overview.md)
- [Architecture Overview](../architecture/overview.md)
- [Operations Overview](../operations/overview.md)
