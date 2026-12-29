-- Each user's profile and CV, moved here from DynamoDB: one JSON record per user in each table,
-- deleted with the user. Only adds tables, so the version before this one keeps working.
-- The records themselves are copied by `npm run db:move-from-dynamodb`.
CREATE TABLE "UserProfile" (
    "userId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("userId"),
    -- A PATCH can send any JSON, and saves add up. DynamoDB stopped a record at 400 KB.
    CONSTRAINT "UserProfile_data_size" CHECK (octet_length("data"::text) <= 1048576)
);
ALTER TABLE "UserProfile" ADD CONSTRAINT "UserProfile_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "UserCv" (
    "userId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UserCv_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "UserCv_data_size" CHECK (octet_length("data"::text) <= 1048576)
);
ALTER TABLE "UserCv" ADD CONSTRAINT "UserCv_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
