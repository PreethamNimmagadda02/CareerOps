/**
 * Rate limits and caches, kept in this process's memory.
 *
 * ponytail: nothing is shared between processes, so a second web instance would
 * count its own limits. Put a shared store behind these functions before running one.
 */

// ── Rate limiting (fixed cooldown window) ────────────────────────────────────

const cooldowns = new Map<string, number>(); // key → cooldown-expiry epoch ms

export interface RateLimitResult {
  limited: boolean;
  retryAfterMs: number;
}

/** Allow one action per `windowMs` for `key`. */
export async function rateLimitCooldown(key: string, windowMs: number): Promise<RateLimitResult> {
  const now = Date.now();
  const expiresAt = cooldowns.get(key) ?? 0;
  if (expiresAt > now) return { limited: true, retryAfterMs: expiresAt - now };
  cooldowns.set(key, now + windowMs);
  return { limited: false, retryAfterMs: 0 };
}

// ── JSON cache with TTL ──────────────────────────────────────────────────────

const cache = new Map<string, { value: unknown; expiresAt: number }>();

export async function cacheGetJSON<T>(key: string): Promise<T | null> {
  const hit = cache.get(key);
  return hit && hit.expiresAt > Date.now() ? (hit.value as T) : null;
}

export async function cacheSetJSON(key: string, value: unknown, ttlSec: number): Promise<void> {
  cache.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
}

// ── Eviction ─────────────────────────────────────────────────────────────────
//
// Without this sweep every distinct key (one per user per action) stays forever.

const SWEEP_INTERVAL_MS = 60_000;

const sweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, expiresAt] of cooldowns) {
    if (expiresAt <= now) cooldowns.delete(key);
  }
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
}, SWEEP_INTERVAL_MS);
sweepTimer.unref(); // don't keep the process alive just for this
