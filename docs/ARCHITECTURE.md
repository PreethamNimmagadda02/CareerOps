# Architecture

CareerOps finds jobs, scores them against a candidate's CV and tracks the applications. Job boards are read once for all users, and slow work goes through a queue in Postgres.

![CareerOps production architecture: web app, worker and shared scanner on AWS, joined by a Postgres run queue](architecture-diagram.svg)

Arrows run from the caller to what it calls. Teal marks the run queue.

- For the path one job takes, see [the pipeline, step by step](architecture2.md).
- For modules, API routes and extension points, see [the wiki's architecture page](../openwiki/architecture/overview.md).
- For deploying, see [the AWS guide](../deploy/AWS_DEPLOY.md).

## What runs

| Part | Code | What it does |
|---|---|---|
| Web app | `web/` | Next.js pages and REST API. Checks a request, queues a run and returns. |
| Worker | `src/worker/` | Claims queued runs, two at a time by default, and starts a CLI from `src/cli/` for each. |
| Shared scanner | `src/cli/scan-portals.ts` | Reads every enabled board every six hours, then queues a refresh for each active user. |
| CLIs | `src/cli/` | The same commands the worker runs, also usable by hand through `npm run`. |

## Where data lives

| Data | Store | Local stand-in |
|---|---|---|
| Users, applications, postings, scan targets, run queue | Postgres | Postgres container |
| CV and profile | DynamoDB (`CVs`, `Profiles`) | DynamoDB Local |
| Reports, uploaded résumés, tailored PDFs | S3 | MinIO |

Scan targets are rows in the `Portal` table, managed with `npm run portals`. Job titles and locations to match come from the user's profile, under **Job preferences**.

Redis is optional. When `REDIS_URL` is set it wakes idle workers and shares rate limits between web instances. Production runs one web task without it.

## The run queue

The `Job` table is the queue. A worker claims a row with `FOR UPDATE SKIP LOCKED`, so two workers never get the same run.

1. Tailoring and PDF runs go first, runs a user started come next, and background refreshes go last.
2. The worker writes the log and a heartbeat to the row about every two seconds. The dashboard polls that row.
3. If the heartbeat stops for two minutes, the run goes back to the queue. After three attempts it fails.
4. On AWS, queuing a run starts the worker, and the worker stops itself after 10 idle minutes.

## Agent files

Claude Code and GitHub Copilot can also drive the CLIs:

- **Claude Code:** `.claude/skills/career-ops/` and `modes/*.md`.
- **GitHub Copilot:** `.github/copilot-instructions.md`, `.github/agents/`, `.github/prompts/`, `.github/instructions/` and `AGENTS.md`.

## File names

- Reports: `Reports/<userId>/{###}-{company-slug}-{YYYY-MM-DD}.md`, numbered per user
- Uploaded résumés: `Resumes/<userId>/resume.<ext>`
- Tailored PDFs: `cv/<userId>/<applicationId>.pdf`
