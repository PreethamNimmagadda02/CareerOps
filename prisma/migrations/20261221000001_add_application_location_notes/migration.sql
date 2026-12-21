-- Job location, private notes, and a "added by hand" flag on applications.
ALTER TABLE "Application" ADD COLUMN "location" TEXT;
ALTER TABLE "Application" ADD COLUMN "notes" TEXT;
ALTER TABLE "Application" ADD COLUMN "manual" BOOLEAN NOT NULL DEFAULT false;

-- Backfill location for rows that came from the shared posting corpus.
UPDATE "Application" a
SET "location" = NULLIF(p."location", '')
FROM "Posting" p
WHERE p."url" = a."url" AND a."location" IS NULL;
