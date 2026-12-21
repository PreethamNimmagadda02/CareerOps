-- A job description the candidate pasted (for links behind a login), and why
-- the last scoring attempt couldn't read the job's own page.
ALTER TABLE "Application" ADD COLUMN "jdText" TEXT;
ALTER TABLE "Application" ADD COLUMN "jdError" TEXT;
