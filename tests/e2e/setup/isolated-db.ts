/**
 * The guard for e2e files that queue or claim jobs. On a shared database they would queue work
 * for real users, and a worker pointed at it would run that work with real AI calls. So such a
 * file runs only against a database whose name ends in `_test`, and removes the Redis and ECS
 * settings before it queues anything.
 *
 * The other e2e files run against the dev database in .env, so a guarded file skips rather than
 * failing the whole `npm run test:e2e`.
 */

/** The database name in a connection URL; null when there is none or it can't be read. */
export function databaseName(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return decodeURIComponent(new URL(url).pathname.slice(1)) || null;
  } catch {
    return null;
  }
}

/**
 * Whether DATABASE_URL names a database whose name ends in `_test`. The name comes from the URL's
 * path, so a `?schema=…_test` query can't pass for it. When it isn't, this logs why `file` is
 * skipped.
 */
export function isolatedDatabase(file: string): boolean {
  const name = databaseName(process.env.DATABASE_URL);
  const isolated = name?.endsWith("_test") ?? false;
  if (!isolated) {
    console.warn(
      `[${file}] skipped: it queues and claims jobs, so it runs only against a database ` +
        `whose name ends in "_test" (DATABASE_URL names ${name === null ? "none" : `"${name}"`}).`,
    );
  }
  return isolated;
}

/**
 * Set, these make an enqueue publish to Redis and ask ECS to start a worker. job-signal.ts and
 * worker-scaling.ts read them when called, not at import, so removing them in `beforeAll` is
 * early enough, even after dotenv loaded .env.
 */
const WORKER_ENV = ["REDIS_URL", "ECS_CLUSTER_NAME", "WORKER_SERVICE_NAME"] as const;

/** Removes the worker settings from process.env and returns a function that puts them back. */
export function removeWorkerEnv(): () => void {
  const saved = new Map<string, string>();
  for (const name of WORKER_ENV) {
    const value = process.env[name];
    if (value !== undefined) saved.set(name, value);
    delete process.env[name];
  }
  return () => {
    for (const [name, value] of saved) process.env[name] = value;
  };
}
