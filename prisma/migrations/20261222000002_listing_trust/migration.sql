-- Listing trust: the employer's publish date, a repost group key, and the stored
-- trust level and reasons. Existing rows get their group keys from the first scan
-- after deploy (backfillGroupKeys); until then they are "" and form no group.
ALTER TABLE "Posting" ADD COLUMN "postedAt" TIMESTAMP(3);
ALTER TABLE "Posting" ADD COLUMN "groupKey" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Posting" ADD COLUMN "trustLevel" TEXT;
ALTER TABLE "Posting" ADD COLUMN "trustReasons" JSONB;

-- CreateIndex
CREATE INDEX "Posting_groupKey_idx" ON "Posting"("groupKey");
