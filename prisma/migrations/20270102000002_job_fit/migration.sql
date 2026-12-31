-- Each job's fit on "Application": a label, the reason when it is unlikely, a place in the order,
-- and whether the job is in the set the AI scores. Worked out from the posting's facts and the
-- person, without AI. The release serving while this is applied doesn't name these columns; three
-- start empty and "chosen" has a default, so it goes on working. A default that is a constant
-- doesn't rewrite the table.
--
-- The same care with the table's lock as the migration before this one: 2 seconds at a time, 3
-- aside, 72 tries.
DO $$
BEGIN
  FOR attempt IN 1..72 LOOP
    BEGIN
      SET LOCAL lock_timeout = '2s';
      ALTER TABLE "Application"
        ADD COLUMN "fit" TEXT,
        ADD COLUMN "fitReason" TEXT,
        ADD COLUMN "fitOrder" DOUBLE PRECISION,
        ADD COLUMN "chosen" BOOLEAN NOT NULL DEFAULT false;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(3);
    END;
  END LOOP;
  RAISE EXCEPTION '"Application" stayed locked for 72 tries; no column was added';
END $$;
