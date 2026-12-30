import { promisify } from "node:util";
import { gzip } from "node:zlib";

const compress = promisify(gzip);

/** A smaller answer fits in one packet either way. */
const WORTH_COMPRESSING = 1024;

/** Whether an Accept-Encoding header takes gzip: named, and not refused with "q=0". */
const takesGzip = (accepts: string): boolean =>
  accepts.split(",").some((entry) => /^\s*gzip\s*(?:;\s*q=(?!0(?:\.0*)?\s*$).*)?$/i.test(entry));

/**
 * `data` as a JSON answer, gzipped when the browser takes it: the job list is a ninth of the size.
 *
 * Next compresses pages and scripts, but not what a route handler returns. It stores such an
 * answer's type as a list, and its check for what can be compressed only knows text.
 */
export async function compressedJson(request: Request, data: unknown): Promise<Response> {
  const text = JSON.stringify(data);
  const headers = { "content-type": "application/json", vary: "Accept-Encoding" };
  if (
    text.length < WORTH_COMPRESSING ||
    !takesGzip(request.headers.get("accept-encoding") ?? "")
  ) {
    return new Response(text, { headers });
  }
  const body = new Uint8Array(await compress(text));
  return new Response(body, { headers: { ...headers, "content-encoding": "gzip" } });
}
