const shown = new WeakSet<object>();

/** What `shownBefore` would say, without noting a showing: for a first render. */
export const wasShown = (data: object): boolean => shown.has(data);

/**
 * Whether this data, which came with a page, was on screen before. The browser's Back button shows
 * a page again as it first came, without what has changed since, so the page then asks for its data.
 * Call it once per showing, from an effect.
 */
export function shownBefore(data: object): boolean {
  if (shown.has(data)) return true;
  shown.add(data);
  return false;
}
