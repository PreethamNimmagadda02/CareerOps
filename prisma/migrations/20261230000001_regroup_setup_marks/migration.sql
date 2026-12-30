-- "(Hybrid)" and "(On-site)" no longer count in a repost group, so a job keeps its group when its
-- board starts stating one. Rows already holding a mark get a new key at the next trust pass
-- (backfillGroupKeys): closed ones are never written again by a scan.
UPDATE "Posting" SET "groupKey" = '' WHERE location ~ ' \((Hybrid|On-site)\)';
