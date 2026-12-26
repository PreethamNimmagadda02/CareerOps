-- Eligibility facts and verdict per scored job, the legal employer name of a
-- portal, and USCIS H-1B approvals per employer and fiscal year.
ALTER TABLE "Application" ADD COLUMN "eligibility" JSONB;
ALTER TABLE "Application" ADD COLUMN "eligibilityStatus" TEXT;
ALTER TABLE "Portal" ADD COLUMN "employerName" TEXT;

CREATE TABLE "EmployerSponsorship" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "employerKey" TEXT NOT NULL,
    "employerName" TEXT NOT NULL,
    "fiscalYear" INTEGER NOT NULL,
    "initialApprovals" INTEGER NOT NULL,
    "continuingApprovals" INTEGER NOT NULL,
    CONSTRAINT "EmployerSponsorship_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmployerSponsorship_employerKey_fiscalYear_key"
    ON "EmployerSponsorship"("employerKey", "fiscalYear");
