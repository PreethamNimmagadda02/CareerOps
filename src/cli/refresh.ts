#!/usr/bin/env node
/**
 * career-ops refresh — the background job behind in-app alerts: match the
 * shared job-posting corpus against ONE user's preferences, then score the
 * unscored jobs that fit best, up to the day's limit of 20 per user.
 *
 * The worker queues this after the shared scan, for users who are active and
 * haven't switched automatic matching off. It reads no flags; the work lives in
 * `refreshUser` (src/lib/background-refresh.ts).
 *
 * Usage: npm run refresh
 */
import "dotenv/config";

import { refreshUser } from "../lib/background-refresh.js";
import { closeDb } from "../lib/db.js";
import { log } from "../lib/logger.js";
import { resolveOwnerUserId } from "../lib/owner.js";

async function main(): Promise<void> {
  await refreshUser(await resolveOwnerUserId(), new Date());
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
