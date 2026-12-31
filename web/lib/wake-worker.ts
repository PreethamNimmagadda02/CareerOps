import { ensureWorkerRunning } from "../../src/lib/worker-scaling";
import { rateLimitCooldown } from "./kv";
import { WARM_UP_USER } from "./warm-up-user";

/** One request a minute is enough, whoever it is for: there is one worker. */
const ASK_EVERY_MS = 60_000;

/**
 * Asks for the worker when someone opens the app. It takes about a minute to start after an idle
 * spell, so by the time they press Scan or Score it is there. Never throws: a visit doesn't fail
 * for it, and starting a run asks again.
 */
export async function wakeWorker(userId: string): Promise<void> {
  if (userId === WARM_UP_USER.id) return;
  try {
    if ((await rateLimitCooldown("wake-worker", ASK_EVERY_MS)).limited) return;
    await ensureWorkerRunning();
  } catch (err) {
    console.error(
      "[wake-worker] couldn't ask for the worker:",
      err instanceof Error ? err.name : "unknown error",
    );
  }
}
