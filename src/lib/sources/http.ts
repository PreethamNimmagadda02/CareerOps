const FETCH_TIMEOUT_MS = 16_000;
const USER_AGENT = "career-ops-scan/1.0";

/** A job board answered with a status outside 2xx. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export interface FetchOptions {
  method?: "GET" | "POST" | "HEAD";
  json?: unknown;
  redirect?: RequestRedirect;
}

/** One request, with the scan's user agent and timeout. Returns the body of a 2xx answer. */
async function request(url: string, init: FetchOptions = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const hasBody = init.json !== undefined;
    const res = await fetch(url, {
      signal: controller.signal,
      ...(hasBody ? { method: "POST" } : init.method ? { method: init.method } : {}),
      ...(init.redirect ? { redirect: init.redirect } : {}),
      ...(hasBody ? { body: JSON.stringify(init.json) } : {}),
      headers: {
        "user-agent": USER_AGENT,
        ...(hasBody ? { "content-type": "application/json", accept: "application/json" } : {}),
      },
    });
    const text = await res.text();
    if (!res.ok) {
      throw new HttpError(res.status, `${res.status} ${res.statusText}: ${text.slice(0, 80)}`);
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET (or POST with a JSON body) and parse the answer as JSON.
 * Throws HttpError("<status> <statusText>: <first 80 chars of body>") on a non-2xx answer.
 */
export async function fetchJson(url: string, init?: FetchOptions): Promise<unknown> {
  return JSON.parse(await request(url, init));
}

/** GET a page as text (for XML feeds). Throws HttpError on a non-2xx answer, as fetchJson does. */
export function fetchText(url: string): Promise<string> {
  return request(url);
}

/**
 * Ask for a page without its contents. Throws HttpError on anything but a 2xx answer, one that
 * leads to another page included.
 */
export async function checkPage(url: string): Promise<void> {
  await request(url, { method: "HEAD", redirect: "manual" });
}
