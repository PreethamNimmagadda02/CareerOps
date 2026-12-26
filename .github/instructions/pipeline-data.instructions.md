---
description: "Use when working with pipeline data: the Postgres Application table, pipeline.md, scan-history.tsv, or batch state files."
applyTo: "data/**, batch/**"
---

# Pipeline Data Conventions

## Tracker (Postgres `Application` table)

- To ADD new entries, use `npm run tracker -- save` (uploads the report to MinIO and inserts the Postgres `Application` row)
- To UPDATE existing entries (status, score, PDF), use `npm run tracker -- update`
- To READ the tracker, use `npm run tracker -- list` (`--json` for machine output)
- Status must be canonical (see `AppStatus` in `prisma/schema.prisma`)

## Report Naming

Format: `{###}-{company-slug}-{YYYY-MM-DD}.md` (stored in MinIO under `Reports/<userId>/`)
- `###` = next sequential number for the user (3-digit zero-padded; `save` assigns it)
- `company-slug` = company name lowercase, hyphens instead of spaces
- All reports MUST include `**URL:**` in the header

## Persisting an Entry

Pass the fields to the tracker CLI; it uploads the report to MinIO and writes the
Postgres `Application` row (id, date, company, role, status, score, pdf flag, report link):
```
npm run tracker -- save --company "{company}" --role "{role}" --url "{url}" \
  --status {status} --score {score} --file /tmp/eval.md
```
Status must be a canonical value (see `AppStatus` in `prisma/schema.prisma`).

## Canonical States

Evaluated, Applied, Responded, Interview, Offer, Rejected, Discarded, SKIP
