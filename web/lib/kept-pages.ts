/*
 * The pipeline and the profile stay in the browser once they are there (`components/kept-pages.tsx`),
 * so a click on a link to either shows it at once: the router follows, and nothing waits for it.
 */

/** A page asked for with a click, on screen before the router has it. */
export interface Going {
  /** Where the router was at the click: once it is anywhere else, the click is over. */
  from: string;
  to: string;
  /** The id of the part of that page to go to, as in `/#new-for-you`. */
  mark: string | null;
}

/** The page a link leads to, and the mark on it. */
export function placeOf(href: string): { path: string; mark: string | null } {
  const [path, mark] = href.split("#");
  return { path: path || "/", mark: mark || null };
}

/** The page on screen: the one just asked for while the router is still where the click found it. */
export function shownPath(pathname: string, going: Going | null): string {
  return going && going.from === pathname ? going.to : pathname;
}

/**
 * What a click on a link to `href` does to the page on screen: the kept page to show at once, null
 * to show the router's page again (a click back before the router followed the last one), or
 * undefined when the click changes nothing here: the page is on screen, or it isn't a kept one.
 */
export function clicked(
  href: string,
  pathname: string,
  shown: string,
  kept: readonly string[],
): Going | null | undefined {
  const { path, mark } = placeOf(href);
  if (path === shown || !kept.includes(path)) return undefined;
  return path === pathname ? null : { from: pathname, to: path, mark };
}
