# Web Dashboard: Next.js Application

The CareerOps web dashboard is a Next.js 15 application (App Router) that provides a browser interface for managing job applications, viewing evaluations, and triggering pipeline workflows.

## Quick Start

```bash
cd web
npm install
npm run dev
# http://localhost:3000
```

## Key Features

- **Authentication** — OAuth via NextAuth v5 (Google, GitHub)
- **Applications Table** — View, sort, and filter all your applications
- **Metrics Dashboard** — Roles found, strong matches, status counts
- **Report Viewer** — Full-screen markdown evaluation reports with formatting
- **Pipeline Runner** — Trigger scan and evaluate workflows from the browser and follow their progress
- **Profile Manager** — Upload resume, edit profile, manage skills
- **Status Editing** — Change application status inline (writes to Postgres)
- **Real-time Sync** — Dashboard stays in sync with CLI and database

## Architecture

```
web/
├── app/
│   ├── api/               REST API routes (Next.js Route Handlers)
│   ├── (app)/             Signed-in pages: pipeline, profile, onboarding
│   ├── login/page.tsx     Login page (OAuth providers)
│   ├── privacy/page.tsx   Privacy notice
│   ├── layout.tsx         Root layout
│   └── globals.css        Global styles (Tailwind)
│
├── components/
│   ├── dashboard.tsx      Main applications table + metrics
│   ├── report-modal.tsx   Full-screen report viewer
│   ├── pipeline-provider.tsx  Real-time pipeline execution
│   ├── profile-view.tsx       Profile editor + resume upload
│   ├── pipeline-funnel.tsx    The pipeline as a funnel (found → offers)
│   ├── status-badge.tsx       Status display component
│   ├── status-menu.tsx        Status selector dropdown
│   └── ui/                    Primitives (modal, button, table, etc.)
│
├── lib/
│   ├── tracker.ts         Read/write applications
│   ├── report-view.ts     Where a job's report stands, and its text
│   ├── metrics-db.ts      Aggregate metrics
│   ├── status.ts          Status normalization
│   ├── session.ts         Get current session user
│   └── types.ts           TypeScript interfaces
│
├── types/
│   └── next-auth.d.ts     NextAuth type definitions
│
├── auth.ts                 Auth.js v5 configuration
├── auth.config.ts          OAuth provider setup
├── middleware.ts           Session validation middleware
├── next.config.mjs         Next.js configuration
├── tailwind.config.ts      Tailwind CSS configuration
└── tsconfig.json           TypeScript configuration
```

## Authentication Flow

### NextAuth v5 (Auth.js)

The dashboard uses **NextAuth v5** for OAuth authentication:

1. User visits `/` (redirected to `/login` if not authenticated)
2. Clicks "Sign in with Google" or "Sign in with GitHub"
3. OAuth provider redirects to `/api/auth/callback/{provider}`
4. NextAuth creates a session token (stored in secure HTTP-only cookie)
5. User is redirected to dashboard with session active
6. Middleware (`web/middleware.ts`) validates session for protected routes

### Configuration

Providers are set up in `web/auth.config.ts`; each is offered when both its ID and secret are set.

### Environment Variables

```bash
# .env

# Auth.js configuration
AUTH_SECRET=<generate with: openssl rand -base64 33>
AUTH_URL=http://localhost:3000  # or https://yourdomain.com

# OAuth providers (configure at least one)
AUTH_GOOGLE_ID=<from Google Cloud Console>
AUTH_GOOGLE_SECRET=<from Google Cloud Console>
AUTH_GITHUB_ID=<from GitHub Settings>
AUTH_GITHUB_SECRET=<from GitHub Settings>
```

### See Also

- [Auth Section](./auth.md) — Detailed authentication guide

## REST API

See the [API Reference](./api.md) for the endpoints.

## Components

### Dashboard (`dashboard.tsx`)

Main view with:
- **Pipeline funnel** (roles found, strong matches, status counts)
- **Applications table** (sortable, filterable by status)
- **Status tabs** (Evaluated, Applied, Interview, etc.)
- **Grouped view toggle** (group by status)

### Report Modal (`report-modal.tsx`)

Full-screen report viewer:
- **Rendered markdown** (headings, tables, bold, code blocks)
- **Header info** (company and role)
- **Job URL link** (open the original posting)

### Pipeline Provider (`pipeline-provider.tsx`)

Real-time pipeline execution:
- **Starts runs** (scan, evaluate)
- **Progress** (polls the run every 1.5 seconds; the raw log isn't shown)

### Profile View (`profile-view.tsx`) – [Documentation](./profile-view.md)

User profile management:
- **Resume upload** (to MinIO S3)
- **Profile editor** (target roles, compensation, location, skills)

## Styling

CareerOps uses **Tailwind CSS** + **shadcn/ui** primitives for consistent, modern styling.

Key configuration:
- **Color scheme:** Neutral grays + brand accent (blue)
- **Dark mode:** Supported via `next-themes` (toggle in the header)
- **Responsive:** Mobile-first design (sm, md, lg breakpoints)
- **Components:** Button, Modal, Table, Select, Input, etc.

See `web/tailwind.config.ts` for theme customization.

## Deployment

### Local Development

```bash
npm run dev
# http://localhost:3000
```

### Production Build

```bash
npm run build
npm run start
# http://localhost:3000 (or configured port)
```

### Docker

Included in root `docker-compose.yml`:

```bash
docker compose up app
# http://localhost:3000
```

### Environment Requirements

For production:
- `AUTH_SECRET` must be a strong random string (use `openssl rand -base64 33`)
- `AUTH_URL` must be your public domain (e.g., `https://careerops.example.com`)
- `DATABASE_URL` must connect to production Postgres
- OAuth credentials must be for your production domain

## Troubleshooting

### Login redirects to /api/auth/error

**Cause:** Missing or invalid OAuth credentials.

**Fix:**
```bash
# Check .env has:
AUTH_GOOGLE_ID=...
AUTH_GOOGLE_SECRET=...
# (or AUTH_GITHUB_ID/SECRET)

# Verify OAuth app configuration:
# - Authorized redirect URI must be: <AUTH_URL>/api/auth/callback/{provider}
```

### Dashboard shows no applications

**Cause:** User is logged in but no applications exist for them.

**Fix:**
1. Run a scan: `npm run scan`
2. For a CLI scan, check that `CAREER_OPS_USER_EMAIL` is the email you signed in with

### Report viewer shows blank

**Cause:** Report markdown didn't fetch or render.

**Fix:**
1. Check MinIO is running: `docker compose ps minio`
2. Check browser console for network errors

## Related Documentation

- [Authentication](./auth.md) — OAuth setup and session management
- [API Reference](./api.md) — Full endpoint documentation
- [Architecture Overview](../architecture/overview.md) — How web fits in the system
