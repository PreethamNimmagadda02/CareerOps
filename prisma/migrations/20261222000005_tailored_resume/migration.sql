-- Truthful tailored résumé: the application a per-job command acts on, and
-- one tailored draft (and its PDF) per application.
ALTER TABLE "Job" ADD COLUMN "target" TEXT;

CREATE TABLE "TailoredResume" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" TEXT NOT NULL,
    "applicationId" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "draft" JSONB,
    "error" TEXT,
    "pdfKey" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TailoredResume_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TailoredResume_applicationId_key" ON "TailoredResume"("applicationId");
ALTER TABLE "TailoredResume" ADD CONSTRAINT "TailoredResume_applicationId_fkey"
    FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
