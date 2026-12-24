-- Sponsor data from more than one country and source. Rows already stored are US H-1B data.
ALTER TABLE "EmployerSponsorship" ADD COLUMN "country" TEXT NOT NULL DEFAULT 'US',
ADD COLUMN "source" TEXT NOT NULL DEFAULT 'uscis-h1b';

DROP INDEX "EmployerSponsorship_employerKey_fiscalYear_key";

CREATE UNIQUE INDEX "EmployerSponsorship_country_source_employerKey_fiscalYear_key"
    ON "EmployerSponsorship"("country", "source", "employerKey", "fiscalYear");

CREATE INDEX "EmployerSponsorship_country_employerKey_idx"
    ON "EmployerSponsorship"("country", "employerKey");
