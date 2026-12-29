-- In-app alerts: the automatic-matching switch, what the user has already
-- seen, and when they last used the dashboard.
ALTER TABLE "User" ADD COLUMN "alertsEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "User" ADD COLUMN "alertsSeenAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "lastActiveAt" TIMESTAMP(3);

-- Existing users start with nothing "new". Without this, every strong match
-- since they onboarded would fill the strip on their first visit after deploy.
-- lastActiveAt stays null: background runs begin after their next visit.
UPDATE "User" SET "alertsSeenAt" = now() WHERE "onboardedAt" IS NOT NULL;
