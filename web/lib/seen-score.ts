/**
 * The best score whose celebration the user has closed. A cookie, not local storage, so that the
 * server knows it while it makes the dashboard and the celebration never pushes the page down later.
 */
export const SEEN_SCORE_COOKIE = "seen-score";

const ONE_YEAR_S = 365 * 24 * 60 * 60;

/** The Set-Cookie value the browser writes. */
export function seenScoreCookie(score: number, secure: boolean): string {
  const base = `${SEEN_SCORE_COOKIE}=${score}; Path=/; Max-Age=${ONE_YEAR_S}; SameSite=Lax`;
  return secure ? `${base}; Secure` : base;
}

/** The score in the cookie's value, or null when there is none. */
export function seenScoreFrom(value: string | undefined): number | null {
  const score = Number.parseFloat(value ?? "");
  return Number.isFinite(score) ? score : null;
}
