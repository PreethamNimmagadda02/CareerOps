import { errorFrom, NETWORK_ERROR, SIGNED_OUT } from "./your-data";

/**
 * Asks the server and gives its JSON answer. When that goes wrong it throws an Error with a
 * message fit to show: the server's own reason, or `failed` when the answer has none or isn't
 * JSON at all, such as a proxy's page while a new version starts.
 */
export async function askJson<T>(url: string, init: RequestInit | undefined, failed: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error(NETWORK_ERROR);
  }
  if (!res.ok) throw new Error(await errorFrom(res, SIGNED_OUT, failed));
  try {
    return (await res.json()) as T;
  } catch {
    throw new Error(failed);
  }
}
