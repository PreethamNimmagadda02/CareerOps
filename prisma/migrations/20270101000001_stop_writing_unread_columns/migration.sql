-- The app no longer writes "pdf", "reportUrl" or "statusChangedAt" on "Application": nothing read
-- them. "pdf" has no default and can't be empty, so it gets one, or no job could be added.
--
-- The columns themselves stay for now. A deploy applies its migrations while the previous release
-- is still serving, and that release names all three in its queries, so dropping them here would
-- break it until the new one is up. Drop them in a later release.
ALTER TABLE "Application" ALTER COLUMN "pdf" SET DEFAULT '❌';
