/**
 * Pages anyone can open, signed in or not. The middleware lets these through without a
 * redirect either way. Only the privacy notice, matched exactly.
 */
export function isPublicPage(pathname: string): boolean {
  return pathname === "/privacy";
}
