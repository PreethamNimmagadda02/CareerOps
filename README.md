# CareerOps

> **The modern solution for job hunting and career building.** CareerOps discovers roles that fit you, scores every match against your CV with AI, generates ATS-ready PDFs, and runs your whole application pipeline from one command center.

CareerOps automates the repetitive parts of a focused job search:

1. **Scan** — discover relevant roles across the companies stored in Postgres (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Personio and Workday job boards, with a Playwright browser fallback for the rest).
2. **Evaluate** — fetch each job description and run a structured A–F evaluation through an OpenAI-compatible LLM, storing a scored report per role in MinIO.
3. **PDF** — render a personalized, ATS-parseable CV from an HTML template.
4. **Track** — applications live in Postgres; manage the pipeline through the `tracker` CLI **or** the web dashboard (Next.js).

---

## Requirements

- **Node.js >= 20** (developed on Node 22)
- **PostgreSQL** (applications store) and **MinIO** (report storage) — both provided by `docker compose up`
- Playwright's Chromium (installed automatically with the `playwright` dependency; run `npx playwright install chromium` if missing)

## Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
#   then fill in OPENCODE_API_KEY and/or NVIDIA_API_KEY

# 3. Provide your data (git-ignored)
#   - cv.md                  your canonical CV
#   - config/profile.yml     target roles, comp, location
#   `npm run dynamo:init` loads both into DynamoDB (Docker Compose runs it for you)
#   Scan targets live in Postgres — manage with: npm run portals
```

## Usage

All commands run via `npm run <script>` (powered by [`tsx`](https://github.com/privatenumber/tsx), no build step needed):

| Command | Description |
|---|---|
| `npm run portals -- list\|add\|update\|delete\|import` | Manage scan targets in Postgres (the single source of truth). `import <file> [--dry-run]` adds the companies of a JSON list that aren't there yet and never changes an existing row. |
| `npm run scan:portals` | Read every enabled job board once, for all users, and save the postings to Postgres. Boards without an API open in Chromium. Docker Compose runs it every six hours. |
| `npm run scan` | Match the saved postings to one user's job preferences and add the shortlist to their applications. |
| `npm run scan:fallback` | The same, but first opens each new match in a browser to drop closed jobs. |
| `npm run evaluate` | Evaluate up to 5 pending `N/A` jobs via the LLM. |
| `npm run evaluate:all` | Evaluate all pending jobs. |
| `npm run evaluate:dry` | Fetch JDs only — skip the AI call and leave applications unchanged. Descriptions it fetches are kept for later runs. |
| `npm run refresh` | Background refresh for one user: match the shared postings, then score up to 20 of the newest unscored jobs a day. The worker runs it after each shared scan. |
| `npm run scan:portals -- --no-refresh` | Run the shared portal scan without queueing a background refresh for each active user. |
| `npm run tailor -- --application <id>` | Tailor the résumé for one job: the AI picks and rewords lines from the CV, and every line is checked against the CV before it's saved as a draft to review. The worker runs it when the user presses "Tailor my résumé". |
| `npm run render-cv -- --application <id>` | Make the PDF of an approved tailored résumé and store it for download from the job's row. The worker runs it when the user presses "Approve and make PDF". |
| `npm run pdf -- <in.html> <out.pdf> [--format=a4\|letter]` | Render an HTML CV to PDF. |
| `npm run tracker -- list\|add\|update\|save` | Read/write applications in Postgres and reports in MinIO. |

### Typical flow

```bash
docker compose up -d      # start the databases, storage, web app, scanner and worker
npm run portals -- import scripts/portals.json # add the shared company list; existing rows are left alone
npm run scan:portals      # read the job boards → postings in Postgres
npm run scan:fallback     # match them to your job preferences → shortlist
npm run evaluate:all      # score pending roles → reports to MinIO, rows to Postgres
# then browse the pipeline at http://localhost:3000
```

### LLM providers

`evaluate` resolves a provider by name (`--provider`), checking built-ins first
and then any custom providers in `~/.config/opencode/opencode.jsonc`.

| Provider | Base URL | Default model | Auth env var |
|---|---|---|---|
| `nvidia` (default) | `https://integrate.api.nvidia.com/v1` | `nvidia/nemotron-3.5-super-vl-120b-a12b` | `NVIDIA_API_KEY` |
| `zen` | `https://opencode.ai/zen/v1` | `deepseek-v4-flash-free` | `OPENCODE_API_KEY` |

Override at runtime:

```bash
npm run evaluate -- --provider zen --model deepseek-v4-flash-free --limit 10
```

You can also set defaults via `CAREER_OPS_PROVIDER` / `CAREER_OPS_MODEL` in `.env`.

## Project structure

```
src/
  cli/              Executable entrypoints (thin orchestration)
    scan-portals.ts Shared scan: job boards → postings
    scan.ts         Match postings to one user
    evaluate.ts     LLM evaluation agent
    pdf.ts          HTML → PDF renderer
    tracker.ts      Persist applications (Postgres) + reports (MinIO)
    portals.ts      Manage scan targets in Postgres
    (and refresh, tailor, render-cv, outcomes, sponsors-import)
  worker/           Claims queued runs and starts a CLI for each
  lib/              Pure, unit-tested building blocks
    args.ts         Argv parsing
    concurrency.ts  mapLimit + semaphore
    db.ts           Prisma/Postgres client
    env.ts          .env loading + requireEnv
    jd.ts           Job-description extraction
    jobs.ts         Run queue in Postgres
    llm.ts          Provider resolution + chat completion
    logger.ts       Leveled console logging
    matching.ts     Title/engineering/location/high-signal filters
    minio.ts        Report and file storage (MinIO, S3 in production)
    paths.ts        Centralized project paths
    pdf.ts          Chromium PDF rendering
    portals-db.ts   Loads and imports scan targets
    prompt.ts       Evaluation prompt + score parsing
    scanner.ts      Reads a company's job board, or its careers page in a browser
    sources/        One reader per job board: Greenhouse, Lever, Ashby,
                    SmartRecruiters, Workable, Recruitee, Personio, Workday
    text.ts         String helpers (slugify, dedup keys, ...)
    tracker.ts      Postgres reads/writes + MinIO report writing
  types.ts          Shared domain types
tests/              Vitest unit tests
web/                Next.js web dashboard (App Router + Tailwind + shadcn-style UI)
  app/api/          REST route handlers (applications, metrics, reports, pipeline)
  app/              Pages + layout
  components/       Dashboard, table, metrics, report viewer, pipeline runner, UI primitives
  lib/              Server utilities: tracker parse/update, reports, metrics, status, paths
```

## Web dashboard

A Next.js dashboard lives in `web/`. It reads applications from Postgres and
reports from MinIO through a small REST API, so it stays in sync with the CLI.

```bash
cd web
npm install
npm run dev          # http://localhost:3000
```

Features:

- **Metrics** — totals, average/top score, PDF coverage, counts by status.
- **Applications table** — status tabs, sortable (score/date/company/status), grouped view.
- **Status editing** — change an application's status inline (writes back to Postgres).
- **Report viewer** — rendered markdown of the full A–F evaluation, with a link to the job posting.
- **Pipeline runner** — queue `scan` / `evaluate` from the UI and follow their logs.

### REST API

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/applications` | All applications, enriched from report headers. |
| `PATCH` | `/api/applications` | Update a row's status (`{ num, reportNumber, newStatus }`). |
| `GET` | `/api/metrics` | Aggregate pipeline metrics. |
| `GET` | `/api/reports/:num` | Full report markdown + header for a report number. |
| `POST` | `/api/pipeline/:command` | Queue `scan` / `scan:fallback` / `evaluate[:all\|:dry]`; answers 202 with a job id. |
| `GET` | `/api/pipeline/jobs/:id` | A run's status and log. |

The repo root is auto-detected (override with `CAREER_OPS_ROOT`). Pipeline routes
only queue a run. A worker runs it, so keep one going: `npm run worker`, or the
`worker` service in Docker Compose. The full route list is in
[the architecture page](openwiki/architecture/overview.md).

## Development

```bash
npm run typecheck     # tsc --noEmit
npm run lint          # ESLint (flat config)
npm run format        # Prettier --write
npm run test          # Vitest
npm run test:coverage # Vitest + v8 coverage
npm run check         # typecheck + lint + test
npm run build         # compile to dist/
```

CI (GitHub Actions, `.github/workflows/ci.yml`) runs format-check, lint,
typecheck, tests with coverage, and the build for both the Node pipeline and the
Next.js web dashboard on every push/PR.

## Docker

The image is based on `node:22-bookworm-slim`, with Chromium installed by
Playwright. It starts the web app by default; its entrypoint is `npm`.

```bash
docker build -t career-ops .

# Run the shared scan once against the Postgres in your .env (Linux)
docker run --rm --network host --env-file .env career-ops run scan:portals:prod
```

## Data & privacy

Personal data is **git-ignored** by design (`cv.md`, `config/profile.yml`,
`output/*`), and so are the visa sponsor lists you download to `data/uscis/` and
`data/sponsors/`. Applications and scan targets live in Postgres, profiles and
CVs in DynamoDB, and reports, uploaded résumés and PDFs in MinIO (S3 in
production) — none of this is in the repo. Secrets live only in `.env` (also
git-ignored); never commit real API keys — see `.env.example`.

In the web dashboard, `/privacy` says what is stored about a user, who else sees
it and how long it is kept. Under "Your data" in their profile, a user can
download a copy of it or delete their account.

## License

MIT
