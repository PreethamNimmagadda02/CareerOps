# CareerOps Architecture Overview

This document explains how CareerOps is structured, how data flows through the system, and how the major components interact.

## Production Runtime

![CareerOps production architecture: web app, worker and shared scanner on AWS, joined by a Postgres run queue](../../docs/architecture-diagram.svg)

Arrows run from the caller to what it calls; teal marks the run queue. Drawn from `docker-compose.yml`, `deploy/terraform/`, `src/worker/` and `src/lib/`. Locally, MinIO stands in for S3.

The web app and the CLIs share the modules in `src/lib/`. The worker (`src/worker/index.ts`) runs each queued job by starting a CLI from `src/cli/`.

## Data Flow

### 1. Shared scan (every six hours, once for all users)

```
Postgres Portal (enabled companies)
    ↓
global-scan.ts → scanner.ts + sources/ (Greenhouse, Lever, Ashby, SmartRecruiters, Workable,
  Recruitee, Personio, Workday; Playwright for the rest and for boards that fail)
    ↓
Postgres Posting (saved by URL; closed after two missed scans, or a day unlisted unless its board says it is open)
    ↓
Cache job descriptions, rate listing trust
    ↓
Postgres Job (one `refresh` per active user)
```

### 2. Match (one user)

```
Postgres Posting (open) + job preferences from the user's profile
    ↓
user-match.ts → matching.ts (title, location, seniority), dedupe by URL
    ↓
Postgres Application (not scored yet)
```

### 3. Evaluate

```
Postgres Application (no score yet)
    ↓
Job description: pasted text, else Posting cache, else fetchJD in a browser
    ↓
buildScorePrompt (prompt.ts + CV/profile from Postgres) → callLLM (NVIDIA or Zen)
    ↓
scoreJob (scoring.ts: score, verdict) + parseEvaluation + parseEligibility
    ↓
Postgres Application (score, insights, eligibility)
    ↓
report-run.ts: the report → S3 or MinIO, its name → Application.reportName
```

### 4. Track

```
Postgres Application (all statuses)
    ↓
tracker.ts, web/lib/tracker.ts (read, update, create)
    ↓
Web dashboard
    ↓
Status changes → Postgres (dashboard changes also add an ApplicationEvent)
```

---

## Major Components

### CLI (`src/cli/`)

Entry points that orchestrate library functions. Each is a thin wrapper around pure `src/lib/` modules.

| File | Purpose | Inputs | Outputs |
|------|---------|--------|---------|
| `scan-portals.ts` | Shared scan of every board | Postgres (Portal) + job boards | Postgres (Posting, Job) |
| `scan.ts` | Match postings to one user | Postgres (Posting) + profile | Postgres (Application) |
| `evaluate.ts` | Score jobs | Postgres (Application) + CV/profile | Postgres updates, queued reports |
| `report.ts`, `reports.ts` | Write reports of scored jobs | Postgres (Application) + CV/profile | Report in S3/MinIO |
| `refresh.ts` | Match, then score, in the background | As `scan` and `evaluate` | As `scan` and `evaluate` |
| `tailor.ts` | Draft a tailored résumé | Application, CV, report | Postgres (TailoredResume) |
| `render-cv.ts` | Make an approved résumé's PDF | TailoredResume, CV | PDF in S3/MinIO |
| `portals.ts` | Manage scan targets | CLI args, JSON file | Postgres (Portal) |
| `sponsors-import.ts` | Load visa-sponsor lists | CSV or TSV files | Postgres (EmployerSponsorship) |

### Libraries (`src/lib/`)

Pure, testable building blocks. Each module has a single responsibility.

#### Core Workflows

| File | Purpose | Key Functions |
|------|---------|---|
| `scanner.ts` | Job board integration | `scanCompany()`, `scanCompanyBrowser()`, `hasStructuredApi()` |
| `global-scan.ts` | Shared scan | `runGlobalScan()` |
| `user-match.ts` | Match postings to one user | `matchNewPostingsForUser()` |
| `matching.ts` | Job filtering | `engineeringMatch()`, `locationMatch()`, `isHighSignal()` |
| `jd.ts` | Job description extraction | `fetchJD()`, `checkJdReadable()` |
| `llm.ts` | LLM provider integration | `resolveProvider()`, `callLLM()` |
| `prompt.ts` | Evaluation prompt building | `buildScorePrompt()`, `buildReportPrompt()`, `parseScore()` |
| `evaluate-run.ts` | Score one user's jobs | `evaluatePending()` |
| `tailor-run.ts` | Tailor and print a résumé | `runTailor()`, `runRenderCv()` |
| `tracker.ts` | Persistence layer | `getApplications()`, `saveScore()`, `writeReport()` |

#### Infrastructure

| File | Purpose | Key Functions |
|------|---------|---|
| `db.ts` | Prisma client | Exports `db` instance |
| `jobs.ts` | Run queue | `enqueueJob()`, `claimNextJob()`, `reclaimStaleJobs()` |
| `worker-scaling.ts` | Start and stop the worker on ECS | `ensureWorkerRunning()`, `scaleToZeroIfDrained()` |
| `minio.ts` | S3 or MinIO storage | `uploadReport()`, `downloadReport()`, `uploadCvPdf()` |
| `user-json.ts` | One JSON record per user | `saveUserJson()`: atomic replace or merge |
| `cv-store.ts` | CV storage (Postgres) | `getCV()`, `putCV()` |
| `profile-store.ts` | Profile storage (Postgres) | `getProfile()`, `putProfile()` |
| `owner.ts` | User resolution | `resolveOwnerUserId()` |
| `portals-db.ts` | Scan targets | `loadPortals()`, `importPortals()` |

#### Utilities

| File | Purpose |
|------|---------|
| `args.ts` | CLI argument parsing |
| `concurrency.ts` | Parallel execution: `mapLimit()` |
| `logger.ts` | Leveled logging (debug, info, warn, error) |
| `text.ts` | String utilities (slugify, dedup, normalize URLs) |
| `paths.ts` | Project path resolution |
| `pdf.ts` | Chromium-based PDF rendering |
| `candidate-loader.ts` | Load CV + profile for evaluation context |
| `profile-validation.ts` | Pre-flight validation of candidate data |

### Web Dashboard (`web/`)

Next.js app with App Router, server components, and shadcn/ui components.

#### How a page gets its data

A page comes with what it shows: the server reads it while making the page, so the browser doesn't
ask for it afterwards, a round trip later. The API routes are for everything after that.

The pipeline and the profile both come with the first page of someone who is set up, and both stay
in the browser: the signed-in layout holds them, and the one that isn't on screen is kept laid out,
out of sight. A click on a link to either shows it in the same moment, as it was left; the router
asks the server for the address in the background. Back on screen, each asks for what changed
elsewhere without holding anything up.

| File | Purpose |
|------|---------|
| `web/lib/page-data.ts` | The dashboard's jobs, counts and setup steps, and what the header shows |
| `web/lib/account-data.ts` | The profile page's data, and `/api/profile`'s answer |
| `web/lib/signed-in-user.ts` | Who is signed in, read once per page |
| `web/lib/shown-before.ts` | Tells when Back shows an old page, which then asks for its data again |
| `web/components/page-link.tsx` | A link to one of the app's pages: a kept page shows at once, any other is fetched once it is pointed at |
| `web/components/kept-pages.tsx` | Holds the pipeline and the profile in the browser, and draws the one on screen |
| `web/lib/kept-pages.ts` | Which page a click shows before the router has followed |
| `web/lib/on-screen.ts` | Tells a part whether its kept page is the one on screen |
| `web/components/page-guard.tsx` | A kept page that fails to draw says so in its own place |
| `web/lib/warm-up.ts` | A new server opens its own pages first, so the first visitor doesn't wait |

#### API Routes (`web/app/api/`)

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/applications` | GET, POST, PATCH | List, add and update the signed-in user's applications |
| `/api/applications/:id/tailored-resume` | GET, POST, PUT | Read, start, edit and approve a tailored résumé |
| `/api/applications/:id/tailored-resume/pdf` | GET | Download its PDF |
| `/api/metrics`, `/api/progress` | GET | Totals, and the user's progress |
| `/api/applications/:id` | GET | What the evaluation found about one job |
| `/api/applications/:id/report` | GET, POST | Read one report, or queue its writing |
| `/api/pipeline/:command` | POST | Queue a run; answers 202 with a job id |
| `/api/pipeline/jobs/:id` | GET | A run's status and log |
| `/api/pipeline/jobs/:id/cancel` | POST | Cancel a run |
| `/api/profile` | GET, PATCH | Read and update the profile |
| `/api/profile/resume` | GET, POST, DELETE | Résumé file |
| `/api/profile/resume/extract` | POST | Read the résumé into a profile and CV |
| `/api/alerts`, `/api/alerts/seen` | GET, POST | New matches, and marking them seen |
| `/api/onboarding` | GET, POST | First-time setup |
| `/api/account/export`, `/api/account/delete` | GET, POST | Export or delete the account |
| `/api/options` | GET | Suggestions while typing |

#### Components

| Component | Purpose |
|-----------|---------|
| `dashboard.tsx` | Main view: metrics cards, applications table, status tabs |
| `report-modal.tsx` | Full-screen report viewer (markdown → HTML) |
| `pipeline-provider.tsx` | Starts runs and polls their log every 1.5 seconds |
| `profile-view.tsx` | Resume upload, profile editing, skill management |
| `onboarding/onboarding-flow.tsx` | First-time setup |
| `tailored-resume-modal.tsx` | Review and approve a tailored résumé |
| `status-badge.tsx`, `status-menu.tsx` | Status display and editing |

#### Auth

| File | Purpose |
|------|---------|
| `auth.ts` | Auth.js v5 configuration |
| `auth.config.ts` | OAuth provider setup (Google, GitHub) |
| `middleware.ts` | Session validation for protected routes |

### Database (`prisma/schema.prisma`)

Multi-user Postgres schema with Auth.js tables.

**Core tables:**

- **User** — Account info, resume/profile storage references
- **Account** — Auth.js OAuth state
- **Application** — Job applications (indexed by userId + url, status flow)
- **Portal** — Scan targets (company careers pages, APIs)
- **Posting** — Jobs found by the shared scan, shared by all users
- **Job** — The run queue (status, log, heartbeat)
- **ApplicationEvent** — History of status changes, follow-ups and referral drafts
- **TailoredResume** — One résumé draft per application
- **EmployerSponsorship** — Visa-sponsor data by employer and year

See [Storage & Data Models](../storage/overview.md) for full schema documentation.

---

## Request/Response Flow

### Web Dashboard: Viewing Applications

```
1. User signs in (OAuth via Auth.js); the session is a JWT cookie
2. GET /api/applications, for the user in the session
3. Web reads that user's applications, a page at a time
4. It adds each job's listing status and trust (Posting) and sponsor history (EmployerSponsorship)
5. dashboard.tsx shows the list
```

### Web Dashboard: Running a Scan or Evaluation

```
1. POST /api/pipeline/evaluate
2. Web checks the rate limit and the profile, then adds a Job row and returns its id
3. On AWS, it asks ECS to start the worker
4. The worker claims the row and starts the matching CLI
5. The browser polls /api/pipeline/jobs/:id for status and log
```

### CLI: Evaluating a Job

```
1. npm run evaluate [--limit N] [--provider X] [--model Y]
2. Load owner user (CAREER_OPS_USER_EMAIL)
3. Fetch applications without a score from Postgres
4. Load CV + profile from Postgres
5. For each app:
   a. Get the JD: pasted text, else the Posting cache, else the page (Playwright)
   b. Build evaluation prompt (src/lib/prompt.ts)
   c. Call LLM (OpenAI-compatible)
   d. Parse the ratings and eligibility, and work out the score (1–5)
   e. Update Postgres row (score, insights, eligibility)
6. Queue the reports of the best ones
```

---

## Key Design Decisions

### 1. **Postgres as Source of Truth**

Applications, postings, scan targets and the run queue all live in Postgres. This enables:
- Multi-user scoping (each user's data is filtered by `userId`; postings, scan targets and sponsor data are shared)
- Transactional consistency (status changes are atomic)
- Easy querying from both CLI and web

### 2. **S3 or MinIO for Files**

Evaluation reports, uploaded résumés and tailored PDFs are stored in S3 (MinIO locally), not Postgres. This allows:
- Unbounded report size (full A–F evaluation + interview prep)
- Cost-effective storage (S3 is cheaper than Postgres for large text blobs)
- Postgres just stores the reference (reportName)

### 3. **Postgres for Candidate Context**

Each user's profile and CV is one JSON record in Postgres (`UserProfile`, `UserCv`). This allows:

- Flexibility (a new field needs no migration)
- Safe edits (`user-json.ts` merges a change in one atomic statement)
- One database to back up, and one delete to remove a user

### 4. **Library-First Architecture**

Core logic lives in pure `src/lib/` modules, not in CLI or web-specific code. This allows:
- Code reuse (CLI and web both call the same `tracker.ts`)
- Testability
- Easy CLI-to-agent migration (agents can call libraries directly)

### 5. **Prisma for Type Safety**

Prisma generates TypeScript types from the schema. This enables:
- Type-safe database queries
- IDE autocomplete for DB operations
- Automatic enum generation (`AppStatus`, etc.)

---

## Deployment Topology

### Local Development

`docker compose up` starts the web app, worker, scan scheduler, Postgres and MinIO. The web app is on `localhost:3000`.

### Production (AWS)

Defined in `deploy/terraform/`, and shown in the diagram at the top of this page:

- **Entry:** API Gateway, then a VPC link to the web app
- **Web app:** one Fargate task
- **Worker:** Fargate Spot, started when a run is queued and stopped after 10 idle minutes
- **Shared scanner:** a one-off Fargate task that EventBridge starts every six hours
- **Data:** RDS Postgres 16 and S3

A push to `main` builds the image, runs migrations and restarts the services (`.github/workflows/deploy.yml`). See [the AWS guide](../../deploy/AWS_DEPLOY.md).

---

## Extension Points

### Add a New Job Board Scanner

1. Add a reader in `src/lib/sources/` (a `JobSource`; `lever.ts` is a short one) and its name to `BoardType` in `src/types.ts`
2. List it in `SOURCES` in `src/lib/sources/index.ts`; its `slugFrom()` recognises the board's careers URLs
3. Add tests in `tests/`, next to `sources.test.ts`
4. Run `npm run scan:portals -- --limit 5` to test

### Add a New LLM Provider

1. Add provider config to `src/lib/llm.ts` (`BUILTIN_PROVIDERS`), and name it in `AI_PROVIDERS` in `web/lib/privacy.ts`
2. Implement auth resolution and default model
3. Test with `npm run evaluate -- --provider newprovider --model model-name`

### Add a New Web Component

1. Create component in `web/components/`
2. Import in a page or layout (`web/app/(app)/(home)/page.tsx`, etc.)
3. Use shadcn/ui primitives (button, modal, table, etc.) for consistency

### Add a New API Endpoint

1. Create route in `web/app/api/resource/route.ts`
2. Use `requireUserId()` from `web/lib/session.ts` to authenticate
3. Call `src/lib/` functions or Prisma directly
4. Return JSON response

---

## Testing Strategy

| Layer | Tool | Coverage |
|-------|------|----------|
| Libraries | Vitest | Unit tests in `/tests/*.test.ts` |
| E2E | Vitest + fixtures | Integration with real Postgres and MinIO |
| Web | Vitest | `/tests/web-*.test.ts` |

Run tests with `npm run test`, `npm run test:watch`, or `npm run test:e2e`.

---

## Performance Considerations

### Scan Pipeline

- **Concurrency**: Default 12 structured APIs, 8 browser instances
- **Deduplication**: O(1) at write time (unique indexes on Posting.url and Application (userId, url))
- **Bottleneck**: Browser instances (Playwright is CPU-heavy)

### Evaluate Pipeline

- **Concurrency**: Default 40 parallel LLM calls
- **Bottleneck**: LLM API rate limits (typically 10–50 req/min)
- **Optimization**: The shared scan caches JDs, so most jobs need no page load

### Web Dashboard

- **Query optimization**: Applications indexed by userId
- **Enrichment**: A job's evaluation details and report are fetched only when opened
- **Caching**: Session tokens cached in browser (NextAuth handles TTL)

---

## Related Documentation

- [Scan Workflow](../workflows/scan.md) — How job discovery works
- [Evaluate Workflow](../workflows/evaluate.md) — How LLM evaluation works
- [Web Dashboard API](../web-dashboard/api.md) — Detailed API reference
- [Storage Models](../storage/schema.md) — Detailed database schema
