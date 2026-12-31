-- Job facts on "Posting": what one AI call read from the description, once for everyone, and when.
-- The release serving while this is applied doesn't name these columns, and both start empty, so
-- it goes on working.
--
-- Adding a column needs the table to itself for a moment. If something else holds the table, a
-- plain ALTER waits for it and every query on the table then waits behind the ALTER (see
-- 20270101000002_drop_unread_columns). So this asks for 2 seconds at a time and steps aside for 3
-- in between. After 72 tries (6 minutes, inside the 10 the deploy waits for this task) it fails
-- and nothing is added. "Application" gets its columns in the next migration, not here, so this
-- table's lock is never held while waiting for that one.
DO $$
BEGIN
  FOR attempt IN 1..72 LOOP
    BEGIN
      SET LOCAL lock_timeout = '2s';
      ALTER TABLE "Posting"
        ADD COLUMN "facts" JSONB,
        ADD COLUMN "factsAt" TIMESTAMP(3);
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(3);
    END;
  END LOOP;
  RAISE EXCEPTION '"Posting" stayed locked for 72 tries; no column was added';
END $$;
