/**
 * Run `fn` over `items` with at most `limit` concurrent invocations,
 * preserving input order in the returned results array.
 */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let index = 0;

  async function worker(): Promise<void> {
    for (;;) {
      const next = index;
      index += 1;
      if (next >= items.length) return;
      out[next] = await fn(items[next] as T, next);
    }
  }

  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker);
  await Promise.all(workers);
  return out;
}
