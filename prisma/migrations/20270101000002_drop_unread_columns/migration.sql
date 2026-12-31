-- Nothing has read or written these since the release before this one (the migration before this
-- one says why they stayed until now). That release is the one serving while this is applied, and
-- it doesn't name them.
--
-- Dropping a column needs the table to itself for a moment. If something else holds the table, a
-- plain ALTER waits for it, and every query on "Application" then waits behind the ALTER: a
-- database export held up the migration before this one for 6.5 minutes that way. So this asks for
-- 2 seconds at a time and steps aside for 3 in between. After 72 tries (6 minutes, inside the 10
-- the deploy waits for this task) it fails and nothing is dropped.
DO $$
BEGIN
  FOR attempt IN 1..72 LOOP
    BEGIN
      SET LOCAL lock_timeout = '2s';
      ALTER TABLE "Application"
        DROP COLUMN "pdf",
        DROP COLUMN "reportUrl",
        DROP COLUMN "statusChangedAt";
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(3);
    END;
  END LOOP;
  RAISE EXCEPTION '"Application" stayed locked for 72 tries; no column was dropped';
END $$;
