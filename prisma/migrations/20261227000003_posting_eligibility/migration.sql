-- What a posting's own description says about who can take the job, kept when it ruled a user
-- out of a job their scan had added as remote, so the next scan doesn't add it again.
-- Adding a nullable column with no default doesn't rewrite the table, and the running
-- version ignores it.
ALTER TABLE "Posting" ADD COLUMN "eligibility" JSONB;
