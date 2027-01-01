# Evaluate Workflow: LLM-Powered Job Scoring

The evaluate workflow fetches job descriptions, and scores them against your CV using an LLM. Detailed reports are written afterwards and stored in MinIO.

## High-Level Flow

```
Postgres Application (score=N/A)
    ↓
Sort the pending jobs, the best fit first, and take up to N
    ↓
Read the descriptions that aren't stored yet (Playwright), and sort again
    ↓
For each job:
  1. Take its description: pasted by the user, stored, or just read
  2. Load CV + profile from Postgres
  3. Build the score prompt
  4. Call LLM (NVIDIA or Zen)
  5. Work out the score from its ratings (1–5)
  6. Update Postgres (score, insights, eligibility)
    ↓
Summary (evaluated, skipped, unreadable, errors)
    ↓
Reports of the best jobs are queued, written and uploaded to MinIO
```

## Which Jobs Are Scored First

A run scores the jobs that fit the person best first, so a limited run (`--limit`, or the background refresh) spends its AI calls on them. The fit is worked out in code, in `src/lib/job-fit.ts`, with no AI call of its own. It compares two things:

- **The job's facts** — what the shared scan's short AI call read from the job's description, once for everyone: its kind of work, field, level and required skills ([Job Facts](scan.md#job-facts)), and the years its posting was quoted asking for.
- **The person** — the skills their CV names, the years its jobs cover (internships left out), their level (from those years and their newest job's title) and their fields (from the titles of the jobs they have held and the titles they want). A CV that lists no jobs gives no years and no level, and nothing is held against the person for it. A grade title ("Assistant Manager", "Deputy Manager", "AVP") names no level either: firms in India give these to people a few years in, so the years decide.

Each job gets a place in the order and one of three labels:

| Label        | When                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **unlikely** | Only where the score's own sums would hold the job at 2.9 (`limitOn` in `src/lib/scoring.ts`), and only from something known about the person. The first that applies: a different kind of work (another field, and not a neighbouring one such as data for a software person), a level two or more steps above theirs, or far more years than they have. It carries its reason in a few words: "a lead role", "asks for 8+ years, you have about 3". |
| **likely**   | The level, the required skills and the field together come to 0.7 or more of a full match.                                                                                                                                                                                                                                                                                                                                                            |
| **possible** | Everything else, and every job whose facts nobody has read yet (it stands mid-list).                                                                                                                                                                                                                                                                                                                                                                  |

The order is a blend of the level (0.35: the same level counts in full, one step either way 0.7, two steps below 0.4), the share of the required skills the CV has (0.45) and the field (0.2). A required skill the shared skills list doesn't know is left out of the share, so nobody is marked down for a skill nothing can check. Leading and managing stand on the same rung: from "senior", a first team is one step up, as a staff role is. These weights are a starting point; the chooser check tunes them.

Jobs that fit the same keep their order (oldest first; newest first in the background refresh). In this release the fit only sets the order: every job is still scored, none is dropped for its fit, and the label isn't shown.

**Kept with the job.** The label, its reason, the place in the order and whether the job is chosen are stored on the person's row (`fit`, `fitReason`, `fitOrder`, `chosen`) by `refitJobs` (`src/lib/fit-store.ts`), so a list isn't worked out again on every request. They are worked out at the end of every match, which is also how facts the shared scan has read reach the list, and wherever scores are worked out again after a profile or CV change. A row whose link no posting has gets no label.

**The chosen set** is every "likely" job the person hasn't closed out (Discarded, Rejected or SKIP), filled up to 20 with the next jobs in the order. A job they applied to or are interviewing for stays in it. A job added by hand is always in it, on top of the 20. A job whose page couldn't be read is passed over until its description is pasted, or until its posting has facts: those are read from a description, so one is at hand. Nothing reads the chosen mark in this release.

Facts are read from stored descriptions by the shared scan, so a job whose description a run reads itself has no facts until the next shared scan. Most descriptions are stored already: the shared scan reads some, and a user's scan stores the description of each new job when it checks that the job is still open.

## Running an Evaluation

### Evaluate 5 Jobs (Default)

```bash
npm run evaluate
```

Evaluates up to 5 pending N/A jobs. Safe for frequent runs.

### Evaluate Many Jobs

```bash
npm run evaluate:all
```

Evaluates every pending job, the best fits first. Use for batch processing.

### Dry-Run (Fetch Only)

```bash
npm run evaluate:dry
```

Fetches job descriptions (which are kept) but skips LLM calls and changes no job. Useful for testing job description extraction without spending API credits.

### Evaluation Options

```bash
npm run evaluate -- \
  --limit 10                 # Max jobs to evaluate (default 5)
  --job <uuid>               # Evaluate specific job by UUID
  --provider nvidia          # LLM provider: nvidia (default) or zen
  --model <name>             # Model name
  --dry-run                  # Fetch JDs only, skip LLM
  --concurrency 8            # Parallel LLM calls (default 40)
  --recheck                  # Also re-score scored jobs
```

## LLM Providers

CareerOps supports OpenAI-compatible LLM providers. Configuration is flexible:

### Built-In Providers

#### NVIDIA (Default)

- **Provider:** `nvidia`
- **Base URL:** `https://integrate.api.nvidia.com/v1`
- **Default Model:** `nvidia/nemotron-3.5-super-vl-120b-a12b`
- **Auth:** `NVIDIA_API_KEY` environment variable
- **Cost:** Free (quota-based)

Setup:
```bash
# 1. Get API key from https://build.nvidia.com
# 2. Set in .env:
NVIDIA_API_KEY=nvapi-xxxxx
CAREER_OPS_PROVIDER=nvidia
CAREER_OPS_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b
```

#### Zen (OpenCode)

- **Provider:** `zen`
- **Base URL:** `https://opencode.ai/zen/v1`
- **Default Model:** `deepseek-v4-flash-free` (cheaper, still good quality)
- **Auth:** `OPENCODE_API_KEY` environment variable
- **Cost:** Pay-per-token (budget-friendly)

Setup:
```bash
# 1. Get API key from https://opencode.ai/auth
# 2. Set in .env:
OPENCODE_API_KEY=sk-xxxxx
# 3. Run with provider flag:
npm run evaluate -- --provider zen --model deepseek-v4-flash-free
```

## Evaluation Structure (A–F)

A report has six sections:

### **A) Role Summary**

High-level classification:
- **Archetype:** AI Platform, Agentic/Automation, AI Solutions Architect, AI Forward Deployed, AI Transformation, Software Engineering, or Other
- **Domain:** What the company does (SaaS, infrastructure, consumer, etc.)
- **Seniority:** Level (junior, mid, senior, staff, etc.)
- **Remote:** Fully remote, hybrid, or on-site
- **TL;DR:** One-sentence summary

Example:
```
| Field     | Value                                       |
|-----------|---------------------------------------------|
| Archetype | AI Platform / LLMOps                        |
| Domain    | Infrastructure (cloud provider)             |
| Seniority | Senior (L5–L6)                              |
| Remote    | Fully remote                                |
| TL;DR     | Build training infra for foundational models|
```

### **B) CV Match**

Maps each job requirement to specific evidence from your CV:

| JD Requirement | CV Evidence | Strength |
|---|---|---|
| "5+ years distributed systems" | Project X: Designed Kafka pipeline (2020–2024) | Strong |
| "CUDA/GPU optimization" | **Gap** — no GPU projects listed | Gap |

**Gaps subsection:** Lists hard blockers and mitigation strategies:
- "No GPU experience" → Mitigation: "Can learn on the job; strong C++ foundation"

### **C) Level & Strategy**

- **Detected seniority** vs your natural level for this archetype
- **Framing strategy:** Specific phrases and proof points to emphasize
- **Downleveling assessment:** If the role is below your level, is it acceptable? Why?

Example:
```
Detected Level: Mid (L4)
Your Natural Level: Senior (L5)
Assessment: Downleveled by 1 level. Acceptable because:
- High-growth opportunity (greenfield platform)
- Compensation still strong
- Strategic alignment with AI focus
```

### **D) Compensation**

- **Estimated pay range** for the role in the job's country and currency, with your own currency beside it when it differs
- **Does it match your target?** (from your profile)
- **Total comp estimate** (salary + equity/bonus)

Example:
```
Estimated Range: EUR 85,000–105,000 a year (about CHF 80,000–99,000)
Your Target: CHF 90,000 a year
Assessment: ✓ Meets target, upper end
```

### **E) CV Personalization (Top 5 Changes)**

Specific edits to your CV that would strengthen your application:

| # | Section | Current | Proposed | Why |
|---|---------|---------|----------|-----|
| 1 | Experience | "Led platform team" | "Scaled platform to 10M+ requests/day" | Specificity resonates with LLMOps focus |
| 2 | Skills | Add CUDA | Show GPU optimization capability |
| 3 | Projects | Expand X | Highlight distributed systems work |

### **F) Interview Prep (Top 5 STAR Stories)**

Ready-to-use STAR (Situation-Task-Action-Result) stories for common interview questions:

| # | JD Requirement | STAR Story | Result | Reflection |
|---|---|---|---|---|
| 1 | "Scalability at 100M+ users" | Led Project X from 1M to 100M DAU | 4x perf improvement | Emphasize growth mindset + execution |
| 2 | "Cross-functional collaboration" | Partnered with ML team on inference | Deployed in 3 weeks | Show communication + velocity |

## Score Breakdown

The LLM rates skills match, level, role fit and location, each 1–5. `src/lib/scoring.ts` works out the score:

- Skills match: **45%**
- Experience level: **25%**
- Role fit: **20%**
- Pay: **10%**

A part that isn't known is left out. The place, and anything that would stop you being hired, can cap the score.

Range: **1.0–5.0**

### Score Interpretation

- **4.2 and up** — Apply now
- **3.6–4.1** — Apply with tweaks
- **3.0–3.5** — Monitor
- **Below 3.0** — Skip

## Report Storage

Reports are stored in MinIO (S3-compatible object storage) with the naming convention:

```
{###}-{company-slug}-{YYYY-MM-DD}.md
```

Examples:
```
001-anthropic-2024-01-15.md
002-google-2024-01-16.md
003-openai-2024-01-17.md
```

**Reference in Postgres:**
- `Application.reportName` — the report's file name (e.g., `001-anthropic-2024-01-15.md`), stored under `Reports/<userId>/`

## Candidate Context

The evaluation prompt includes your CV and profile. Both come from Postgres (see [Profiles and CVs](../storage/profiles-and-cvs.md)). A run stops with an error when either is missing.

### CV

The user's `UserCv` record, given to the AI as Markdown.

### Profile

The user's `UserProfile` record, given to the AI as YAML.

**Example profile (YAML):**
```yaml
candidate:
  full_name: John Doe
  location: São Paulo, Brazil
target_roles:
  primary: [AI Platform Engineer, LLMOps Engineer]
narrative:
  headline: Platform engineer for AI teams
compensation:
  min_amount: 240000
  max_amount: 300000
  currency_code: BRL
  period: year               # year, month or hour
location:
  country: Brazil
  work_countries: [BR]       # where you can work without a visa sponsor
  sponsor_countries: [PT]    # where you would need one; a country in neither list isn't answered
matching:
  include_titles: [AI Platform Engineer, LLMOps Engineer]
  exclude_titles: [QA Engineer, Sales Engineer]
  preferred_locations: [São Paulo, Portugal]
  work_setups: [remote, hybrid] # any of remote, hybrid and on_site; left out means all three
```

Skills and education are part of the CV, not the profile.

## Optimization Tips

### Speed Up Evaluations

- **Batch process:** `npm run evaluate -- --limit 50` (run once, do 50)

### Reduce Costs

- **Dry-run first:** `npm run evaluate:dry` (no LLM cost, JD extraction only)
- **Selective evaluation:** Only evaluate top candidates (high title match score)

### Better Evaluations

- **Enhance your CV:** Make it detailed; LLM uses it extensively
- **Detailed profile:** Include target roles, comp, location, skills
- **Custom prompt:** Edit `/src/lib/prompt.ts` to add/change evaluation criteria

## Troubleshooting

### "API key not found"

**Error:**
```
❌ API key not set: NVIDIA_API_KEY or OPENCODE_API_KEY
```

**Fix:**
```bash
# 1. Get API key from https://build.nvidia.com or https://opencode.ai
# 2. Set in .env:
NVIDIA_API_KEY=nvapi-xxxxx
# 3. Source env:
source .env
npm run evaluate
```

### "No pending jobs to evaluate"

**Error:**
```
✅ No pending N/A jobs to evaluate. All done!
```

**Fix:**
1. Run scan first: `npm run scan`
2. Verify on the dashboard that the scan added jobs
3. Check user email: `echo $CAREER_OPS_USER_EMAIL`

### "Job description extraction failed"

**Error:**
```
⚠️  Couldn't read the job description
```

**Diagnosis:**
- Website may block Playwright
- URL may be expired or incorrect
- Playwright Chromium may not be installed

**Fix:**
```bash
# Install Chromium:
npx playwright install chromium

# Dry-run to test extraction:
npm run evaluate:dry -- --limit 1

# Check the specific URL manually:
curl "https://..."
```

### "LLM call failed" (timeout, rate limit, etc.)

**Error:**
```
LLM API error: 429 Too Many Requests
```

**Fix:**
- Reduce concurrency: `--concurrency 2`
- Reduce limit: `--limit 1`
- Wait a few minutes before retrying
- Check API dashboard for quota

### "Report upload failed"

**Error:**
```
MinIO error: Connection refused
```

**Fix:**
```bash
# Ensure MinIO is running:
docker compose ps minio

# If not, start it:
docker compose up -d minio

# Check credentials:
echo $MINIO_ENDPOINT $MINIO_ACCESS_KEY $MINIO_SECRET_KEY
```

## Typical Workflow

```bash
# 1. Scan for new jobs
npm run scan:fallback

# 2. Evaluate the 10 best fits
npm run evaluate -- --limit 10

# 3. On the dashboard: read the scores and reports, and update each job's status
```

## Key Files

- `src/cli/evaluate.ts` — Main evaluation orchestrator
- `src/lib/llm.ts` — LLM provider integration
- `src/lib/evaluate-run.ts` — A scoring run
- `src/lib/prompt.ts` — Score and report prompts
- `src/lib/scoring.ts` — Score from the ratings
- `src/lib/report-run.ts` — Report writing
- `src/lib/jd.ts` — Job description extraction
- `src/lib/minio.ts` — Report storage
- `src/lib/candidate-loader.ts` — CV/profile loading
- `src/lib/tracker.ts` — Database updates

## See Also

- [Workflows Overview](./overview.md)
- [Architecture Overview](../architecture/overview.md)
- [Storage & Data Models](../storage/overview.md)
