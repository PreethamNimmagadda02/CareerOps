-- Tracker truth: when the candidate applied, when the status last changed, when
-- they last followed up. No backfill: the real dates of existing rows are unknown.
ALTER TABLE "Application"
  ADD COLUMN "appliedAt" TIMESTAMP(3),
  ADD COLUMN "statusChangedAt" TIMESTAMP(3),
  ADD COLUMN "lastFollowUpAt" TIMESTAMP(3);

-- Posting close tracking: consecutive successful scans that missed it, and when it was closed.
ALTER TABLE "Posting"
  ADD COLUMN "missedScans" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "closedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ApplicationEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" TEXT NOT NULL,
    "applicationId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "fromStatus" "AppStatus",
    "toStatus" "AppStatus",
    "scoreNumeric" DOUBLE PRECISION,
    "recommendation" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApplicationEvent_userId_at_idx" ON "ApplicationEvent"("userId", "at");

-- CreateIndex
CREATE INDEX "ApplicationEvent_applicationId_idx" ON "ApplicationEvent"("applicationId");

-- AddForeignKey
ALTER TABLE "ApplicationEvent" ADD CONSTRAINT "ApplicationEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
