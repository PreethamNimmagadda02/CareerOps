-- One card per job: the other places a job is open in, each with that posting's own link.
-- Adding a nullable column with no default doesn't rewrite the table, and the running
-- version ignores it.
ALTER TABLE "Application" ADD COLUMN "otherPlaces" JSONB;
