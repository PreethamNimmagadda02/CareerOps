# Troubleshooting Guide

Common issues and their fixes.

## Service Connectivity

### Postgres Won't Connect

**Error:**
```
error: connect ECONNREFUSED 127.0.0.1:5432
```

**Diagnosis:**
```bash
docker compose ps db
psql postgresql://careerops:careerops123@localhost:5432/careerops -c "SELECT 1"
```

**Fix:**
```bash
docker compose up -d db
docker compose logs db  # Check for errors
```

### MinIO Won't Connect

**Error:**
```
ECONNREFUSED 127.0.0.1:9000
```

**Fix:**
```bash
docker compose up -d minio minio-init
open http://localhost:9001  # UI check
```

## Scan Issues

### Scan Is Blocked: Job Preferences Are Missing

```
❌ Scan blocked — job preferences are missing:
```

**Fix:** Add at least one job title, and a preferred location or remote work, on the dashboard's Profile page, under **Job preferences**. Then run `npm run scan` again.

### Scan Returns 0 Results

**Symptom:** Scan completes but finds zero jobs.

**Diagnosis:**
```bash
# Check portals
npm run portals -- list

# Check if jobs exist on websites
curl "https://jobs.ashbyhq.com/acme"
```

**Fix:**
```bash
# Try with browser fallback
npm run scan:fallback
```

If the portals are fine, look at the job titles, avoided roles and locations on the dashboard's Profile page, under **Job preferences**: they may be too narrow.

### Browser Crashes During Scan

**Error:**
```
Playwright: timeout waiting for selector
```

**Fix:**
```bash
# Reduce browser concurrency
npm run scan:fallback -- --browser-concurrency 2

# Disable problematic portals
npm run portals -- disable --name "UnstablePortal"

# Reinstall Chromium
npx playwright install chromium
```

### Job Count Lower Than Expected

**Cause:** Some jobs' titles don't match the ones in your profile.

**Check:**
```bash
npm run scan

# Look for the "non-eng" count in the "skipped:" summary
```

**Fix:** Add broader job titles, or take words out of "Avoid these roles", on the dashboard's Profile page, under **Job preferences**. Then run `npm run scan` again.

## Evaluation Issues

### No Pending Jobs to Evaluate

**Error:**
```
✅ No pending N/A jobs to evaluate. All done!
```

**Fix:**
```bash
# Run scan first
npm run scan:fallback

# Check that the dashboard lists jobs without a score

# Verify user email
echo $CAREER_OPS_USER_EMAIL
```

### LLM API Key Invalid

**Error:**
```
Invalid API key
```

**Fix:**
```bash
# Get new key from https://build.nvidia.com or https://opencode.ai
# Update .env
NVIDIA_API_KEY=nvapi-xxxxx

# Source env
source .env

# Test
npm run evaluate -- --limit 1
```

### LLM Rate Limited

**Error:**
```
429 Too Many Requests
```

**Fix:**
```bash
# Reduce concurrency and limit
npm run evaluate -- --limit 1 --concurrency 1

# Wait a few minutes
sleep 300

# Try again
npm run evaluate
```

### Job Description Extraction Fails

**Error:**
```
⚠️  Couldn't read the job description
```

**Diagnosis:**
```bash
# Test URL manually
curl "https://..."

# Check if site blocks Playwright
npm run evaluate:dry -- --limit 1
```

**Fix:**
```bash
# Update Playwright
npx playwright install chromium

# If the site blocks, paste the description on the dashboard, or mark the job Discarded there
```

### Report Upload Fails

**Error:**
```
MinIO error: Connection refused
```

**Fix:**
```bash
docker compose up -d minio
npm run report -- --application <id>  # Retry
```

## Web Dashboard Issues

### Login Redirects to Auth Error

**Error:**
```
/api/auth/error?error=invalid_grant
```

**Cause:** Invalid OAuth credentials.

**Fix:**
```bash
# 1. Check .env has correct credentials
echo $AUTH_GOOGLE_ID $AUTH_GOOGLE_SECRET

# 2. Verify redirect URI in OAuth provider
# Google Cloud Console → Credentials → OAuth 2.0 Client IDs
# Should include: http://localhost:3000/api/auth/callback/google

# 3. Regenerate credentials if stale
# Or create new OAuth app in Google Cloud
```

### Dashboard Shows No Data

**Symptom:** Logged in, but no applications visible.

**Diagnosis:**
```bash
# Check CLI user email
echo $CAREER_OPS_USER_EMAIL

# Check web user email (browser DevTools)
# Application → Cookies → session token → decode

# Check Postgres
psql -h localhost -U careerops careerops -c \
  "SELECT COUNT(*) FROM \"Application\" WHERE \"userId\" = '...'"
```

**Fix:**
```bash
# If using CLI, ensure CAREER_OPS_USER_EMAIL matches OAuth email
# If using different users, create more applications for logged-in user
npm run scan
```

### Report Viewer Shows Blank

**Symptom:** Click report, modal opens but no content.

**Diagnosis:**
```bash
# Check browser console for network errors
# DevTools → Console tab

# Check MinIO has the file: http://localhost:9001, under careerops/Reports/<userId>/
```

**Fix:**
```bash
# Restart MinIO
docker compose restart minio
```

### AUTH_SECRET Mismatch Error

**Error:**
```
Invalid callback URL: ... does not match registered
```

**Fix:**
```bash
# Ensure AUTH_URL matches registered callback
# Update .env
AUTH_URL=http://localhost:3000  # or your real domain

# Restart web
cd web
npm run dev
```

## Database Issues

### Duplicate Application Error

**Error:**
```
Unique constraint failed on the fields: (`userId`,`url`)
```

**Cause:** Trying to insert duplicate application.

**Fix:**
```bash
# Check on the dashboard whether the application already exists, and update it there

# If it doesn't, there's a database state issue
# Contact admin or check Postgres directly
```

### Missing User on Application

**Error:**
```
Foreign key constraint failed on the field: `Application_userId_fkey`
```

**Cause:** Application references non-existent user.

**Fix:**
```bash
# Check user exists
psql -c "SELECT * FROM \"User\" WHERE \"id\" = '...';"

# If not, create user or delete orphan applications
psql -c "DELETE FROM \"Application\" WHERE \"userId\" = '...';"
```

### Schema Mismatch

**Error:**
```
Prisma Client Error: ... does not match database
```

**Fix:**
```bash
npm run postinstall
npx prisma generate
npm install
```

## Performance Issues

### Scan is Slow

**Cause:** Too many sequential API calls or browser instances.

**Fix:**
```bash
# Increase concurrency
npm run scan:portals -- --fallback --concurrency 20 --browser-concurrency 8

# Or reduce if crashing
npm run scan:portals -- --fallback --concurrency 5 --browser-concurrency 2
```

### Evaluate is Slow

**Cause:** JD extraction, or a busy LLM service.

**Fix:**
```bash
# Fetch descriptions ahead of the scoring run
npm run evaluate:dry -- --limit 50
```

## Debugging

### View Docker Logs

```bash
docker compose logs db          # Postgres
docker compose logs minio       # MinIO
docker compose logs -f          # Follow all
```

### Check Environment

```bash
env | grep CAREER_OPS
env | grep DATABASE_URL
env | grep MINIO
```

### Test Individual Components

```bash
# Test Postgres
npm run portals -- list

# Test LLM (scores one job)
npm run evaluate -- --limit 1
```

## Contact & Support

For issues not covered here:

1. Check logs: `docker compose logs`
2. Check GitHub issues: https://github.com/PreethamNimmagadda02/CareerOps/issues
3. Review [Architecture Overview](../architecture/overview.md) for system design
4. See [Operations Overview](./overview.md) for maintenance tasks

## See Also

- [Operations Overview](./overview.md)
- [CLI Reference](./cli.md)
- [Architecture Overview](../architecture/overview.md)
