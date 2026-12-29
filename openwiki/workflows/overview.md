# CareerOps Workflows Overview

This section documents the core workflows that power CareerOps: scanning, evaluating, making a résumé PDF, and tracking.

## Quick Reference

| Workflow | Command | Entry Point | Data Source | Output |
|----------|---------|-------------|-------------|--------|
| **Scan** | `npm run scan` | `src/cli/scan.ts` | Postgres (Portal, profile) | Postgres (Application, status=N/A) |
| **Evaluate** | `npm run evaluate` | `src/cli/evaluate.ts` | Postgres (Application, N/A) | MinIO (report), Postgres (score) |
| **PDF** | `npm run render-cv -- --application <id>` | `src/cli/render-cv.ts` | An approved tailored résumé | MinIO (PDF) |
| **Track** | The web dashboard | `web/lib/tracker.ts` | Postgres (Application) | Dashboard |

Each workflow is documented in detail in the pages linked below.

---

## Workflow 1: Scan (Job Discovery)

**Purpose:** Discover relevant jobs across configured company portals and job boards.

**Command:**
```bash
npm run scan          # API-based companies only
npm run scan:fallback # API + Playwright browser fallback
```

**Data Flow:**
1. Load scan targets from Postgres (`Portal` table)
2. For each enabled company, fetch jobs one of two ways:
   - **Job-board API** (fast, structured) — Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Personio, Workday
   - **Playwright** (fallback for non-API boards)
3. Filter by the profile's job titles (wanted and avoided), engineering relevance, location
4. Deduplicate by URL against existing Postgres rows
5. Insert new jobs into Postgres (`Application` table, status=N/A)

**Key Files:**
- `src/cli/scan.ts` — Main CLI orchestrator
- `src/lib/scanner.ts`, `src/lib/sources/` — Job board integrations
- `src/lib/matching.ts` — Title/location/engineering filters
- `src/lib/portals-db.ts` — Load Portal from Postgres

**Configuration:**
- **Scan targets** (portals) → `npm run portals -- list|add|update|delete`
- **Job titles** (wanted and avoided) → the dashboard's Profile page, under Job preferences

**See:** [Full Scan Workflow Guide](./scan.md)

---

## Workflow 2: Evaluate (LLM Scoring)

**Purpose:** Fetch job descriptions and score them against your CV using an LLM.

**Command:**
```bash
npm run evaluate              # Evaluate up to 5 pending jobs
npm run evaluate:all          # Evaluate every pending job
npm run evaluate -- --dry-run # Fetch JDs only, skip LLM and write
```

**Data Flow:**
1. Fetch pending N/A jobs from Postgres
2. For each job:
   a. Extract job description from URL (Playwright)
   b. Load CV + profile from Postgres
   c. Build evaluation prompt (src/lib/prompt.ts)
   d. Call LLM (OpenAI-compatible: NVIDIA or Zen)
   e. Parse score (A–F evaluation + weighted 1–5)
   f. Upload report to MinIO (full markdown)
   g. Update Postgres row with score, reportUrl, status→Evaluated

**Evaluation Structure (A–F):**
- **A** — Role summary & your fit
- **B** — CV match (gaps + mitigation)
- **C** — Level strategy
- **D** — Compensation research
- **E** — CV personalization plan
- **F** — Interview prep (STAR stories)

**Final Score:** Weighted average of 10 dimensions (each 1–5)

**Key Files:**
- `src/cli/evaluate.ts` — Main CLI orchestrator
- `src/lib/llm.ts` — LLM provider integration (NVIDIA, Zen)
- `src/lib/prompt.ts` — Evaluation prompt construction
- `src/lib/jd.ts` — Job description extraction
- `src/lib/minio.ts` — Report upload
- `src/lib/candidate-loader.ts` — CV/profile loading

**LLM Providers:**
- `nvidia` (default) — NVIDIA NIM, `nvidia/nemotron-3-super-120b-a12b`
- `zen` — OpenCode, `deepseek-v4-flash-free`

**See:** [Full Evaluate Workflow Guide](./evaluate.md)

---

## Workflow 3: PDF Generation

**Purpose:** Make the PDF of a résumé tailored to one job, once the user has approved it.

**Command:**
```bash
npm run render-cv -- --application <id>
```

**Data Flow:**
1. Load the approved draft and the CV from Postgres, and check every line against the CV
2. Fill in `templates/cv-template.html`
3. Render HTML → PDF using Chromium
4. Store it in MinIO, for download from the job's row

**Key Files:**
- `src/cli/render-cv.ts` — Main CLI entry point
- `src/lib/pdf.ts` — Chromium-based rendering
- `templates/cv-template.html` — Default template

**Customization:**
- Modify `templates/cv-template.html` to change layout/styling
- Change the CV and profile on the dashboard's Profile page

**See:** [Full PDF Workflow Guide](./pdf.md) (coming soon)

---

## Workflow 4: Track (Application Management)

**Purpose:** View, update, and manage application statuses in Postgres.

**Data Flow:**
1. Query Postgres `Application` table for the current user
2. Enrich with report metadata (score, archetype, remote, comp, tldr)
3. Display on the dashboard
4. Allow status updates (write back to Postgres with updatedAt)

**Status Flow:**
```
N/A → Evaluated → Applied → Responded → Interview → Offer (or Rejected/Discarded)
```

**Key Files:**
- `src/lib/tracker.ts` — Database read/write logic
- `web/lib/tracker.ts` — Web API integration (same functions)

**See:** [Full Track Workflow Guide](./track.md) (coming soon)

---

## Multi-User Workflow

All workflows are scoped to a user:

- **CLI** → Uses `CAREER_OPS_USER_EMAIL` to resolve a user ID (or creates one on first run)
- **Web Dashboard** → Injects the signed-in user automatically (via NextAuth)

This means:
- Multiple users can run CLI pipelines independently (each gets their own email)
- Each user has their own applications, job preferences, and reports
- The web dashboard filters all data by logged-in user

---

## Trigger Options

### CLI

```bash
npm run scan
npm run evaluate
```

### Web API

```bash
POST /api/pipeline/scan:fallback
POST /api/pipeline/evaluate:all
GET /api/applications
PATCH /api/applications  # Update status
```

---

## Error Handling & Recovery

### Scan Fails

- Check Postgres connectivity: `npm run portals -- list`
- Check that at least one company portal is enabled
- Check that the profile has at least one job title you want (Profile page, Job preferences)
- Check Playwright installation: `npx playwright install chromium`

### Evaluate Fails

- Check LLM API credentials (`NVIDIA_API_KEY` or `OPENCODE_API_KEY`)
- Check MinIO connectivity: `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`
- Check Playwright installation (for JD extraction)
- Check that the user has a CV and profile on the dashboard's Profile page

### PDF Fails

- Check Playwright Chromium installation
- Check that the tailored résumé was approved and still matches the CV

### Track Shows No Data

- Check that you're logged in
- Check Postgres connectivity
- Check that the runs were for the same user (the CLI uses `CAREER_OPS_USER_EMAIL`)

---

## Performance Tips

### Scan

- **Increase concurrency** for faster scanning: `--concurrency 20` (default 12)
- **Limit browser instances** if Playwright crashes: `--browser-concurrency 4` (default 8)
- **Disable fallback** if not needed: `npm run scan` (vs `npm run scan:fallback`)

### Evaluate

- **Evaluate in batches**: `npm run evaluate -- --limit 10` (run multiple times)
- **Use cheaper LLM**: `npm run evaluate -- --provider zen` (cheaper than nvidia)
- **Dry-run first**: `npm run evaluate:dry` (fetch JDs without LLM calls)

### Database

- Index optimization is handled by Prisma/Postgres
- Applications are indexed by (userId, url) for deduplication
- Queries use indexes on userId for filtering

---

## Related Documentation

- [Scan Workflow](./scan.md) — Full scan discovery guide
- [Evaluate Workflow](./evaluate.md) — Full LLM evaluation guide
- [Track Workflow](./track.md) — Full tracking guide
- [Architecture Overview](../architecture/overview.md) — How workflows fit together
- [Web Dashboard API](../web-dashboard/api.md) — REST API for web triggers
