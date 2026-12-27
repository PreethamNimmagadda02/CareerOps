#!/usr/bin/env node
/**
 * career-ops refresh — the background job behind in-app alerts: match the
 * shared job-posting corpus against ONE user's preferences, then score the
 * unscored jobs that fit best, up to the day's limit of 20 per user.
 *
 * The worker queues this after the shared scan, for users who are active and
 * haven't switched automatic matching off. It reads no flags other than
 * --concurrency; the work lives in `refreshUser` (src/lib/background-refresh.ts).
 *
 * Usage: career-ops-refresh [--concurrency N]
 */
import "dotenv/config";

import { Args } from "../lib/args.js";
import { refreshUser } from "../lib/background-refresh.js";
import { closeDb } from "../lib/db.js";
import { loadEnv } from "../lib/env.js";
import { log } from "../lib/logger.js";
import { resolveOwnerUserId } from "../lib/owner.js";

async function main(): Promise<void> {
  const args = new Args();
  loadEnv();

  const userId = await resolveOwnerUserId();
  await refreshUser(userId, new Date(), { concurrency: args.number("--concurrency", 8) });
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
