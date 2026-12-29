/**
 * Checks a route runs before it trusts a browser request that changes something.
 * No server imports, so any route (or test) can use them.
 */

/**
 * True when Sec-Fetch-Site is "cross-site" or "same-site". Absent, "same-origin" and "none" pass.
 *
 * "same-site" is refused too: the app runs on a shared `execute-api` domain, so a page on the
 * same site can belong to someone else. A client that sends no header (not a browser) passes,
 * and still needs the session cookie.
 */
export function isCrossSite(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site")?.trim().toLowerCase();
  return site === "cross-site" || site === "same-site";
}

/**
 * True when Content-Type's media type is application/json (parameters such as charset ignored).
 *
 * A cross-site HTML form can't send this type, and a cross-site `fetch` with it needs a CORS
 * preflight, which the app never grants.
 */
export function isJsonBody(headers: Headers): boolean {
  const mediaType = headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  return mediaType === "application/json";
}
