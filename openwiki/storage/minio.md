# MinIO Integration: Report Storage

MinIO is an S3-compatible object storage service used to store evaluation reports and resumes.

## Overview

**Role:** Primary storage for evaluation report markdown files and uploaded resumes.

**Why MinIO over Postgres:**
- Reports are large (full A–F evaluation + interview prep)
- Unbounded size (easy to scale with S3)
- Cost-effective (S3 cheaper than database storage)

**Connection:** `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_BUCKET`

## Configuration

### Local Development

MinIO is started via `docker-compose.yml`:

```bash
docker compose up minio minio-init
```

This:
1. Starts MinIO server on `localhost:9000`
2. Creates the configured bucket

**Web UI:** http://localhost:9001 (admin / careerops123)

### Environment Variables

```bash
# .env
MINIO_ENDPOINT=http://localhost:9000              # API endpoint
MINIO_ACCESS_KEY=admin
MINIO_SECRET_KEY=careerops123
MINIO_BUCKET=careerops                            # Bucket name
```

## Report Upload Flow

### After Scoring

```
src/lib/report-run.ts (report, reports)
  ↓
writeReport() in src/lib/tracker.ts
  ↓
src/lib/minio.ts: uploadReport()
  ↓
MinIO (PUT /careerops/Reports/<userId>/001-company-YYYY-MM-DD.md)
  ↓
Postgres Application (update reportName)
```

The dashboard reads a report through `GET /api/applications/:id/report`.

## Resume Upload Flow

### User Uploads Resume

```
web/components/profile-view.tsx
  ↓
User selects PDF file
  ↓
POST /api/profile/resume
  ↓
web/lib/storage.ts: uploadResume()
  ↓
MinIO (PUT /careerops/Resumes/<userId>/resume.<ext>)
  ↓
Postgres User.resumeKey = "Resumes/<userId>/resume.<ext>"
```

## Naming Conventions

### Reports

```
Reports/{userId}/{###}-{company-slug}-{YYYY-MM-DD}.md
```

**Examples:**
```
001-anthropic-2024-01-15.md
002-google-2024-01-16.md
042-openai-2024-02-20.md
```

### Resumes

```
Resumes/{userId}/resume.{ext}
```

**Example:**
```
Resumes/user-123-abc/resume.pdf
```

## Key Functions

See `src/lib/minio.ts`:

```typescript
uploadReport(userId: string, filename: string, content: string): Promise<string>;
downloadReport(userId: string, filename: string): Promise<string | null>;
uploadCvPdf(userId: string, applicationId: string, pdf: Buffer): Promise<string>;
```

And `web/lib/storage.ts`:

```typescript
uploadResume(userId: string, buffer: Buffer, contentType: string, ext: string): Promise<string>;
downloadResume(key: string): Promise<{ buffer: Buffer; contentType: string } | null>;
```

## Permissions

The app never makes a public link: it serves each file only to its signed-in owner. In production the S3 bucket blocks all public access.

## Troubleshooting

### MinIO Connection Failed

**Error:**
```
ECONNREFUSED 127.0.0.1:9000
```

**Fix:**
```bash
docker compose up -d minio
docker compose ps minio  # Verify running
```

### Bucket Does Not Exist

**Error:**
```
NoSuchBucket: The specified bucket does not exist
```

**Fix:**
```bash
# Initialize bucket
docker compose up minio-init
```

### Report Upload Fails

**Error:**
```
PUT /careerops/... — 403 Forbidden
```

**Diagnosis:**
```bash
# Check MinIO credentials
echo $MINIO_ACCESS_KEY $MINIO_SECRET_KEY

# Test connectivity
curl http://localhost:9000/minio/health/live
```

**Fix:**
```bash
# Restart MinIO with correct env
docker compose down
docker compose up -d minio
```

## Backup & Migration

### Backup All Reports

```bash
mc mirror minio/careerops ./backup-reports/
```

### Restore from Backup

```bash
mc mirror ./backup-reports/ minio/careerops/
```

### Migrate to Different Bucket

```bash
# 1. Create new bucket
mc mb minio/careerops-prod

# 2. Copy all reports
mc mirror minio/careerops/ minio/careerops-prod/

# 3. Update .env
MINIO_BUCKET=careerops-prod
```

## See Also

- [Storage Overview](./overview.md) — Storage architecture
- [Operations: MinIO Troubleshooting](../operations/troubleshooting.md)
