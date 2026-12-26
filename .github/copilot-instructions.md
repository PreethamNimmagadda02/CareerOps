# Career-Ops — Project Guidelines

> AI-powered job search pipeline: offer evaluation, CV generation, portal scanning, application tracking.

## Architecture

- **Persistence**: Applications in Postgres (Prisma `Application` table); evaluation reports in MinIO, or S3 in production (`Reports/<userId>/`); CV and profile in DynamoDB
- **Scripts**: TypeScript (ES Modules) in `src/` — scan, evaluate, PDF generation, tracker CLI. Run via `npm run <script>` (tsx) or build to `dist/`
- **PDF Engine**: Playwright (Chromium headless) via `npm run pdf`
- **Tracker CLI**: `npm run tracker -- save|add|update|list` (`src/cli/tracker.ts`) — persists to Postgres + MinIO
- **Templates**: HTML (cv-template.html)

## Data Contract (CRITICAL)

Two layers — never mix them:

| Layer | Files | Rule |
|-------|-------|------|
| **User** | cv.md, config/profile.yml, modes/_profile.md, article-digest.md, data/*, Postgres, DynamoDB, MinIO, output/*, interview-prep/* | NEVER auto-updated |
| **System** | modes/_shared.md, all mode files, src/* scripts, templates/*, batch/*, docs/* | Safe to auto-update |

**THE RULE**: User customizations go in `modes/_profile.md` or `config/profile.yml`. NEVER edit system files for user-specific content.

## Commands

```bash
npm run scan:portals             # Read every enabled job board into Postgres (shared)
npm run scan                     # Match those postings to the user's job preferences
npm run scan:fallback            # Same, and check new matches in a browser first
npm run evaluate                 # Evaluate up to 5 pending N/A jobs via LLM
npm run evaluate:all             # Evaluate all pending jobs
npm run evaluate:dry             # Fetch JDs only, skip AI + writes
npm run pdf -- <in> <out>        # HTML → PDF via Playwright
npm run check                    # typecheck + lint + test
npm run build                    # Compile TypeScript to dist/
```

## Conventions

- Report numbering: sequential 3-digit zero-padded (`001`, `002`, ...)
- Report naming: `{###}-{company-slug}-{YYYY-MM-DD}.md` (stored in MinIO under `Reports/<userId>/`)
- Canonical states: see `AppStatus` in `prisma/schema.prisma` (Evaluated, Applied, Responded, Interview, Offer, Rejected, Discarded, SKIP)
- To ADD new entries, use `npm run tracker -- save` (uploads the report to MinIO and inserts the Postgres `Application` row). Always pass `--status Evaluated`
- To UPDATE existing entries (status changes), use `npm run tracker -- update`
- All reports MUST include `**URL:**` in the header
- NEVER hardcode metrics — read from `npm run dynamo:cv` + article-digest.md at evaluation time
- NEVER invent experience or skills
- NEVER submit applications without user reviewing first

## Ethical Guidelines

- Quality over quantity — 5 targeted applications > 50 generic blasts
- Strongly discourage applications with score < 4.0
- Respect recruiter time — only send what's worth reading
- Fill forms but STOP before clicking Submit/Send/Apply

## Sources of Truth (read order)

1. `npm run dynamo:cv` — canonical CV, from DynamoDB
2. `article-digest.md` — detailed proof points (optional)
3. `npm run dynamo:profile` — candidate identity and job preferences, from DynamoDB
4. `modes/_profile.md` — user customizations (overrides _shared.md)

`cv.md` and `config/profile.yml` only seed DynamoDB, through `npm run dynamo:init`. Scan targets are rows in the Postgres `Portal` table: `npm run portals`.

## Key Folders

| Path | Purpose |
|------|---------|
| `modes/` | Agent instruction files (scoring, evaluation, scanning) |
| `data/` | User's pipeline inbox, scan history |
| Postgres (`Application` table) | Application tracker (via `npm run tracker`) |
| MinIO (`Reports/<userId>/`) | Evaluation reports (markdown) |
| `output/` | Generated PDFs |
| `batch/` | Batch processing state, logs |
| `templates/` | HTML template |
| `config/` | User profile (YAML) |
| `fonts/` | Space Grotesk + DM Sans |

## Scoring System

6-block evaluation (A-F), each 1-5 scale:
- **A**: Role Summary (archetype, domain, function, seniority)
- **B**: CV Match (JD requirements vs CV proof points)
- **C**: Level & Strategy (seniority positioning)
- **D**: Comp & Demand (market salary data)
- **E**: CV Personalization (top changes for match)
- **F**: Interview Prep (STAR+R stories)

Score interpretation: 4.5+ strong match, 4.0-4.4 good, 3.5-3.9 decent, <3.5 recommend against.

