# System Context -- career-ops

<!-- ============================================================
     THIS FILE IS AUTO-UPDATABLE. Don't put personal data here.
     
     Your customizations go in modes/_profile.md (never auto-updated).
     This file contains system rules, scoring logic, and tool config
     that improve with each career-ops release.
     ============================================================ -->

## Sources of Truth

**DynamoDB is the single source of truth for CV and profile data.**
Use the CLI commands below to fetch the live data before every evaluation.

| Source | How to read | When |
|--------|-------------|------|
| CV | `npm run dynamo:cv` → prints Markdown to stdout | ALWAYS |
| Profile | `npm run dynamo:profile` → prints YAML to stdout | ALWAYS |
| article-digest.md | `article-digest.md` (file, if exists) | ALWAYS (detailed proof points) |
| _profile.md | `modes/_profile.md` (file) | ALWAYS (user archetypes, narrative, negotiation) |

> To update CV or profile data: use `patchCV()` / `patchProfile()` in `src/lib/cv-store.ts` and `src/lib/profile-store.ts`, or re-seed with `npm run dynamo:init`.

## Persistence (Postgres + MinIO)

**Applications live in Postgres. Reports live in MinIO (S3 in production).** NEVER write `data/applications.md` or files under `reports/`.

Persist everything through the `tracker` CLI (it talks to Postgres and MinIO for you):

| Action | Command |
|--------|---------|
| List/read applications | `npm run tracker -- list` (add `--json` for machine-readable) |
| Save an evaluation (report → MinIO + row → Postgres) | `npm run tracker -- save --company "X" --role "Y" --url "U" --score 4.5 --status Evaluated --file /tmp/eval.md` |
| Add a row only | `npm run tracker -- add --company "X" --role "Y" [--score --status --pdf]` |
| Update a row | `npm run tracker -- update --id <uuid> [--status Applied --score 4.5/5 --pdf ✅]` |

`save` is the post-evaluation one-shot: write the A–F report body to a temp file (e.g. `/tmp/eval.md`) and pass it via `--file` (or pipe it via stdin). The CLI adds the canonical header, uploads to MinIO, inserts the Postgres row, and links them. Always pass `--status`, with a value from `AppStatus` in `prisma/schema.prisma`. The `<uuid>` for `update` is the `num` field in `list --json`. Requires `DATABASE_URL`, `CAREER_OPS_USER_EMAIL`, `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` and `MINIO_BUCKET` in `.env`.

**RULE: NEVER hardcode metrics from proof points.** Fetch them from DynamoDB (`npm run dynamo:cv`) + article-digest.md at evaluation time.
**RULE: For article/project metrics, article-digest.md takes precedence over DynamoDB CV.**
**RULE: Read _profile.md AFTER this file. User customizations in _profile.md override defaults here.**

---

## Scoring System

The evaluation uses 6 blocks (A-F) with a global score of 1-5:

| Dimension | What it measures |
|-----------|-----------------|
| Match con CV | Skills, experience, proof points alignment |
| North Star alignment | How well the role fits the user's target archetypes (from _profile.md) |
| Comp | Salary vs market (5=top quartile, 1=well below) |
| Cultural signals | Company culture, growth, stability, remote policy |
| Red flags | Blockers, warnings (negative adjustments) |
| **Global** | Weighted average of above |

**Score interpretation:**
- 4.5+ → Strong match, recommend applying immediately
- 4.0-4.4 → Good match, worth applying
- 3.5-3.9 → Decent but not ideal, apply only if specific reason
- Below 3.5 → Recommend against applying (see Ethical Use in CLAUDE.md)

## Archetype Detection

Classify every offer into one of these types (or hybrid of 2):

| Archetype | Key signals in JD |
|-----------|-------------------|
| AI Platform / LLMOps | "observability", "evals", "pipelines", "monitoring", "reliability" |
| Agentic / Automation | "agent", "HITL", "orchestration", "workflow", "multi-agent" |
| Technical AI PM | "PRD", "roadmap", "discovery", "stakeholder", "product manager" |
| AI Solutions Architect | "architecture", "enterprise", "integration", "design", "systems" |
| AI Forward Deployed | "client-facing", "deploy", "prototype", "fast delivery", "field" |
| AI Transformation | "change management", "adoption", "enablement", "transformation" |

After detecting archetype, read `modes/_profile.md` for the user's specific framing and proof points for that archetype.

## Global Rules

### NEVER

1. Invent experience or metrics
2. Modify cv.md, config/profile.yml, or portfolio files — edit DynamoDB instead via `patchCV()` / `patchProfile()`
3. Submit applications on behalf of the candidate
4. Share phone number in generated messages
5. Recommend comp below market rate
6. Generate a PDF without reading the JD first
7. Use corporate-speak
8. Ignore the tracker (every evaluated offer gets registered)
9. Write `data/applications.md` or files in `reports/` — applications go to Postgres and reports go to MinIO, both via the `tracker` CLI

### ALWAYS

0. **Cover letter:** If the form allows it, ALWAYS include one. Same visual design as CV. JD quotes mapped to proof points. 1 page max.
1. Run `npm run dynamo:cv` and `npm run dynamo:profile` to load candidate data; read _profile.md and article-digest.md (if exists) before evaluating
2. Detect the role archetype and adapt framing per _profile.md
3. Cite exact lines from CV when matching
4. Use WebSearch for comp and company data
5. Register in tracker after evaluating
6. Generate content in the language of the JD (EN default)
7. Be direct and actionable -- no fluff
8. Native tech English for generated text. Short sentences, action verbs, no passive voice.
8b. Case study URLs in PDF Professional Summary (recruiter may only read this).
9. **Persist via the `tracker` CLI** -- NEVER edit `applications.md` or write into `reports/`. Use `npm run tracker -- save|add|update` (Postgres + MinIO).
10. **Include `**URL:**` in every report header.**

### Tools

| Tool | Use |
|------|-----|
| WebSearch | Comp research, trends, company culture, LinkedIn contacts, fallback for JDs |
| WebFetch | Fallback for extracting JDs from static pages |
| Playwright | Verify offers (browser_navigate + browser_snapshot). **NEVER 2+ agents with Playwright in parallel.** |
| Bash | `npm run dynamo:cv` → CV markdown; `npm run dynamo:profile` → profile YAML |
| Read | _profile.md, article-digest.md, cv-template.html |
| Write | Temporary HTML for PDF, temp report body (e.g. `/tmp/eval.md`) — NEVER applications.md or reports/*.md |
| Bash | `npm run tracker -- save\|add\|update\|list` (Postgres + MinIO); `npm run pdf -- <input.html> <output.pdf> --format={a4\|letter}` |

### Time-to-offer priority
- Working demo + metrics > perfection
- Apply sooner > learn more
- 80/20 approach, timebox everything
