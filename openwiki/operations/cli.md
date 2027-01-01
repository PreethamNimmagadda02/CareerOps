# CLI Commands Reference

Complete reference for all CareerOps CLI commands.

## Core Pipeline Commands

### npm run scan
Match the saved postings to one user's job preferences.

```bash
npm run scan \
  --compact              # Compact logging (fewer details)
```

**Output:** New jobs added to Postgres (score=N/A)

**See:** [Scan Workflow](../workflows/scan.md)

### npm run scan:fallback
The same, but first opens new matches to drop closed jobs.

```bash
npm run scan:fallback -- \
  --browser-concurrency 8 # Max parallel browser instances (default 8)
```

**Output:** New jobs added to Postgres (score=N/A)

**See:** [Scan Workflow](../workflows/scan.md)

### npm run evaluate
Evaluate up to 5 pending N/A jobs with LLM.

```bash
npm run evaluate \
  --limit 5              # Max jobs to evaluate (default 5)
  --job <uuid>           # Evaluate specific job
  --provider nvidia      # LLM provider (default: nvidia)
  --model <name>         # Model name
  --dry-run              # Fetch JDs only, skip LLM
  --concurrency 8        # Parallel LLM calls (default 40)
  --recheck              # Also re-score scored jobs
```

**Output:** Scores in Postgres; reports of the best jobs are queued

**See:** [Evaluate Workflow](../workflows/evaluate.md)

### npm run evaluate:all
Evaluate every pending N/A job with LLM, the best fits first.

```bash
npm run evaluate:all \
  --provider zen         # Use cheaper provider
  --limit 50             # Adjust limit
```

**See:** [Evaluate Workflow](../workflows/evaluate.md)

### npm run evaluate:dry
Fetch job descriptions only, skip LLM calls.

```bash
npm run evaluate:dry \
  --limit 5              # Max jobs to fetch
```

**Output:** No scores saved; fetched descriptions are kept

**See:** [Evaluate Workflow](../workflows/evaluate.md)

### npm run facts
Read the job facts of open postings that have a description and no facts yet: one short AI call each, stored for all users. The shared scan can do this for up to 2,000 postings a run, and this works through a backlog. The scan's own step is off (`--facts-limit 0`) until the AI service is paid for, so today this command is the only thing that reads facts: see the link below before running it.

```bash
npm run facts -- \
  --limit 500            # Most postings to read (default 5000)
```

**Output:** `📊 N read, N failed, N left`. Run it again to go on. A posting it couldn't read is left for a day.

**See:** [Scan Workflow](../workflows/scan.md#job-facts)

## Portal Management

### npm run portals -- list
List all scan targets (portals).

```bash
npm run portals -- list
```

**Output:** Table of portals (name, API, URL, enabled)

### npm run portals -- add
Add a new scan target.

```bash
npm run portals -- add \
  --name "Acme Corp" \
  --url "https://jobs.acme.com"
```

**Optional:**
```bash
  --api "https://custom-api.com/jobs"  # Explicit API endpoint
```

### npm run portals -- update
Update a portal's configuration.

```bash
npm run portals -- update \
  --name "Acme Corp" \
  --url "https://new-url.com" \
  --api "https://new-api.com"
```

### npm run portals -- delete
Delete a portal.

```bash
npm run portals -- delete --name "Acme Corp"
```

### npm run portals -- enable
Enable scanning for a portal.

```bash
npm run portals -- enable --name "Acme Corp"
```

### npm run portals -- disable
Disable scanning for a portal.

```bash
npm run portals -- disable --name "Acme Corp"
```

There is no command for job titles. Set the ones to find or avoid on the dashboard's Profile page, under **Job preferences**.

## Database Maintenance

### npm run db:check
Validate portal configurations.

```bash
npm run db:check
```

**Output:** Health report (portals, APIs, URLs, enabled status)

## Web Dashboard

### npm run dev (from web/)
Start web dashboard in development mode.

```bash
cd web
npm run dev
```

**Output:** http://localhost:3000

### npm run build (from web/)
Build web dashboard for production.

```bash
cd web
npm run build
npm run start
```

## Build & Testing

### npm run build
Build CLI and library code.

```bash
npm run build
# Outputs to dist/
```

### npm run test
Run unit tests.

```bash
npm run test                 # Single run
npm run test:watch          # Watch mode
npm run test:coverage       # With coverage
```

### npm run test:e2e
Run end-to-end tests (requires Docker services).

```bash
docker compose up -d
npm run test:e2e
```

### npm run check
Run type check, lint, and tests.

```bash
npm run check
```

**Equivalent to:**
```bash
npm run typecheck && npm run lint && npm run test
```

## Common Workflows

### First-Time Setup

```bash
# 1. Install dependencies
npm install && cd web && npm install && cd ..

# 2. Configure environment
cp .env.example .env
# Edit .env with API keys

# 3. Start services
docker compose up -d

# 4. Initialize database
npm run db:migrate:deploy

# 5. Add portals
npm run portals -- add --name "Acme" --url "https://..."

# 6. Start web dashboard, and set your job titles and locations
#    on the Profile page, under Job preferences
cd web
npm run dev

# 7. Run first scan (in another terminal, from the repository root)
npm run scan:portals
npm run scan
```

### Daily Workflow

```bash
# 1. Scan for new jobs
npm run scan

# 2. Evaluate pending jobs
npm run evaluate:all

# 3. View the results on the web dashboard
cd web
npm run dev
# http://localhost:3000
```

### Troubleshooting

```bash
# Check portal health
npm run db:check

# Dry-run an evaluation
npm run evaluate:dry -- --limit 1
```

## See Also

- [Operations Overview](./overview.md) — Operational tasks and scripts
- [Workflows Overview](../workflows/overview.md) — How to use the pipeline
