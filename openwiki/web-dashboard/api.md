# REST API Reference

Complete reference for the CareerOps web API endpoints.

## Base URL

```
http://localhost:3000/api  (local development)
https://careerops.example.com/api  (production)
```

## Authentication

All endpoints require a valid NextAuth session (automatic via HTTP-only cookie). If not authenticated, endpoints return `401 Unauthorized`.

## Endpoints

### Applications

#### GET /api/applications

Fetch all applications for the signed-in user.

**Request:**
```
GET /api/applications
```

**Response:** `200 OK`
```json
{
  "applications": [
    {
      "num": "550e8400-e29b-41d4-a716-446655440000",
      "date": "2024-01-15",
      "company": "Anthropic",
      "role": "Senior Platform Engineer",
      "score": 4.5,
      "status": "Evaluated",
      "normStatus": "Evaluated",
      "tailoredPdf": true,
      "reportNumber": "001",
      "jobUrl": "https://jobs.anthropic.com/...",
      "location": "Berlin, Germany",
      "appliedAt": null
    }
  ],
  "nextCursor": null,
  "asOf": "2024-01-15T10:00:00.000Z"
}
```

**Query Parameters:**
- `limit`, `cursor` — paging (at most 500 rows; `cursor` is the last `nextCursor`)
- `scoredSince` — only jobs scored since then

**Filters:** (implemented in component)
- Status tab (Evaluated, Applied, Interview, etc.)
- Sort (score, date, company, status)
- Search (company, role, location, notes, status; accents ignored)

#### PATCH /api/applications

Update an application's status.

**Request:**
```
PATCH /api/applications
Content-Type: application/json

{
  "num": "550e8400-e29b-41d4-a716-446655440000",
  "newStatus": "Applied"
}
```

**Valid Statuses:**
```
Evaluated, Applied, Responded, Interview, Offer, Rejected, Discarded, SKIP
```

**Response:** `200 OK`
```json
{ "ok": true, "status": "Applied", "appliedAt": "2024-01-15T10:00:00.000Z", "changeId": "<uuid>" }
```

**Error Responses:**
```json
{ "error": "Application not found" }  // 404
{ "error": "Invalid status. Allowed: ..." }  // 400
{ "error": "num is required" }  // 400
```

### Metrics

#### GET /api/metrics

Get aggregate statistics for the dashboard.

**Request:**
```
GET /api/metrics
```

**Response:** `200 OK`
```json
{
  "metrics": {
    "total": 42,
    "byStatus": { "evaluated": 25, "applied": 12, "interview": 3, "offer": 1, "rejected": 1 },
    "topMatches": 9
  },
  "tabCounts": { "all": 42, "apply": 4, "evaluated": 20, "applied": 12, "interview": 3, "skip": 0 }
}
```

### Reports

#### GET /api/applications/:id/report

One job's report, or how far it is. `POST` on the same path queues its writing.

**Response:** `200 OK`
```json
{
  "state": "ready",
  "report": {
    "number": "001",
    "path": "Reports/<userId>/001-anthropic-2024-01-15.md",
    "markdown": "# Evaluation: Anthropic — Senior Platform Engineer\n...",
    "company": "Anthropic",
    "role": "Senior Platform Engineer",
    "url": "https://jobs.anthropic.com/...",
    "date": "2024-01-15"
  }
}
```

Until then `state` is `writing`, `failed`, `none` or `no_text`.

**Error Response:** `404 Not Found`
```json
{ "error": "Job not found" }
```

### Pipeline

#### POST /api/pipeline/:command

Queue a run for the worker.

**Commands:**
- `scan:fallback` — Run `npm run scan:fallback`
- `evaluate:all` — Run `npm run evaluate:all`

**Request:**
```
POST /api/pipeline/scan:fallback
```

**Response:** `202 Accepted`
```json
{ "jobId": "<uuid>", "status": "Queued" }
```

Follow the run with `GET /api/pipeline/jobs/:id` (status and log).

**Error Responses:**
```json
{ "error": "Invalid pipeline command: xyz" }  // 400
```

A missing profile or preference answers 422, and a repeat within 10 seconds 429.

### Profile

#### GET /api/profile

Get the signed-in user's profile.

**Request:**
```
GET /api/profile
```

**Response:** `200 OK`
```json
{
  "user": {
    "id": "user-123",
    "email": "user@example.com",
    "name": "John Doe",
    "image": null,
    "resumeKey": "Resumes/user-123/resume.pdf",
    "resumeUpdatedAt": "2024-01-15T10:00:00Z",
    "alertsEnabled": true
  },
  "profile": { },
  "cv": { }
}
```

#### POST /api/profile/resume

Upload a resume file.

**Request:**
```
POST /api/profile/resume
Content-Type: multipart/form-data

file: <pdf-file>
```

**Response:** `200 OK`
```json
{
  "resumeKey": "Resumes/user-123/resume.pdf",
  "resumeUpdatedAt": "2024-01-15T10:00:00.000Z"
}
```

**Error Responses:**
```json
{ "error": "A file field is required" }  // 400
{ "error": "Only PDF and Word documents are supported" }  // 400
{ "error": "File must be under 8 MB" }  // 400
```

#### GET /api/options

What a dropdown on the profile page lists (`web/app/api/options/route.ts`). Signed-in users only.

```http
GET /api/options?list=places&q=hyd&near=India
```

- `list`: `places`, `homes`, `workplaces`, `titles`, `avoid`, `zones`, `skills`, `skill-groups`, `fields`, `schools`, `companies`, `certificates`, `issuers` or `degrees`. Any other name is a 404.
- `q`: what is typed; blank gives the likeliest entries.
- `near`: where the user lives (a country, or "City, Country"), whose entries come first.
- `group`: for `skills`, the kinds the skill group is for (`databases,cloud`, read from its heading by `skillGroupOf` in `web/lib/options/skill-headings.ts`), whose skills come first.
- `like`: for `skills` without a `group`, a skill already in the group, once per skill (up to 20). Their kinds come first instead. With neither, a blank `q` gives one of every kind in turn.

Returns at most 60 entries, best first:

```json
[{ "value": "Hyderabad, India", "label": "Hyderabad", "detail": "Telangana, India" }]
```

`value` goes in the box, `label` and `detail` are shown, and `starts` marks an entry the text is the start of by another name ("k8" for Kubernetes). Every list is a file inside the app, so the text is sent nowhere else.

### Your data

#### GET /api/account/export

Download everything kept about the signed-in user as one JSON file. The résumé, reports and tailored PDFs are listed by name. One download per 10 seconds.

#### POST /api/account/delete

Delete the signed-in user's account and everything in it: files, profile, CV and database rows. It can't be undone.

**Request:**
```
POST /api/account/delete
Content-Type: application/json

{ "confirm": "DELETE" }
```

**Response:** `200 OK`
```json
{ "ok": true }
```

`409` means a run is still stopping and nothing was deleted. `500` means it stopped part-way: send it again to finish.

### Onboarding

#### GET /api/onboarding

Where the signed-in user is in first-time setup.

#### POST /api/onboarding

Mark setup complete. `200 OK` with `{ "onboarded": true }`, or `422` when the steps aren't done.

## Response Format

All responses are JSON. Success responses use HTTP 2xx status codes. Error responses use HTTP 4xx or 5xx.

### Error Response
```json
{
  "error": "Human-readable error message"
}
```

## Rate Limiting

Starting a pipeline run, tailoring a résumé and downloading your data are limited to one per 10 seconds per user.

## CORS

CORS is not configured (dashboard is same-origin). If building a separate client:

```typescript
// next.config.mjs
export default {
  headers: [
    {
      source: '/api/:path*',
      headers: [
        { key: 'Access-Control-Allow-Origin', value: 'https://client.example.com' },
        { key: 'Access-Control-Allow-Methods', value: 'GET,POST,PATCH,DELETE' },
      ],
    },
  ],
};
```

## Error Handling

Always check response status and error field:

```typescript
const response = await fetch('/api/applications');
const data = await response.json();

if (!response.ok) {
  console.error('API error:', data.error);
  return;
}

console.log('Success:', data.applications);
```

## See Also

- [Web Dashboard Overview](./overview.md)
- [Authentication](./auth.md)
