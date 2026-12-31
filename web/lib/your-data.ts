/**
 * What the profile's "Your data" tab does: download everything, or delete the account. Client-safe:
 * the only imports are the shared confirm word and the product's name. The browser pieces (fetch,
 * saving a file, signing out) come in as arguments, so tests run without a browser.
 */
import { BRAND } from "../../src/lib/brand";
import { DELETE_WORD } from "./account-delete";

export type ActionResult = { ok: true } | { ok: false; error: string };

export const NETWORK_ERROR = `Couldn't reach ${BRAND.name}. Check your connection and try again.`;
export const ACTION_FAILED = "Something went wrong. Try again.";
export const EXPORT_FALLBACK_NAME = `${BRAND.slug}-data.json`;

/** True once the typed text, spaces aside, is exactly the confirm word. */
export function canConfirmDelete(typed: string): boolean {
  return typed.trim() === DELETE_WORD;
}

/** The quoted `filename` of a `Content-Disposition` header, or null when it names none. */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const match = /filename="([^"]+)"/i.exec(header);
  return match?.[1] ?? null;
}

/** A 401 on a download: the session ended, so signing in again fixes it. */
export const SIGNED_OUT = "You've been signed out. Sign in again, then try once more.";
/**
 * A 401 on a delete. If the delete went through but its answer was lost (a gateway timeout, a
 * dropped connection), the retry lands here, and "sign in again" would only start a new account.
 */
export const SIGNED_OUT_ON_DELETE =
  "You're signed out. If you just deleted your account, it's already gone.";
/** A 403 or 415: the request didn't look like it came from this page, so a fresh page fixes it. */
export const REQUEST_REFUSED = "That didn't go through. Reload the page and try again.";

/**
 * What to tell the person about a failed response. The routes answer 401, 403 and 415 in terse
 * words ("Unauthorized"), so those get plain messages (`signedOut` is the one for a 401, which
 * differs by action); other statuses carry the server's own copy in `{ error }`, with `failed`
 * when the body isn't JSON or names none.
 */
export async function errorFrom(
  res: Response,
  signedOut: string,
  failed = ACTION_FAILED,
): Promise<string> {
  if (res.status === 401) return signedOut;
  if (res.status === 403 || res.status === 415) return REQUEST_REFUSED;
  try {
    const body: unknown = await res.json();
    const error = (body as { error?: unknown } | null)?.error;
    if (typeof error === "string" && error.trim()) return error;
  } catch {
    // Not JSON (a proxy's HTML page, say): `failed` below.
  }
  return failed;
}

/** Fetch the export and hand it to `save` under the server's file name. A failure is never saved. */
export async function downloadMyData(deps: {
  fetch: typeof fetch;
  save: (blob: Blob, filename: string) => void;
}): Promise<ActionResult> {
  let res: Response;
  try {
    res = await deps.fetch("/api/account/export", { cache: "no-store" });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  if (!res.ok) return { ok: false, error: await errorFrom(res, SIGNED_OUT) };

  let blob: Blob;
  try {
    blob = await res.blob();
  } catch {
    // The connection dropped part-way through the file.
    return { ok: false, error: NETWORK_ERROR };
  }
  const filename =
    filenameFromDisposition(res.headers.get("Content-Disposition")) ?? EXPORT_FALLBACK_NAME;
  deps.save(blob, filename);
  return { ok: true };
}

/**
 * Ask the server to delete the account, and sign out only once it answers `{ ok: true }`. Any
 * other answer keeps the user signed in with the server's reason, so they can try again.
 */
export async function deleteMyAccount(deps: {
  fetch: typeof fetch;
  signOut: () => Promise<unknown>;
}): Promise<ActionResult> {
  let res: Response;
  try {
    res = await deps.fetch("/api/account/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: DELETE_WORD }),
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  if (!res.ok) return { ok: false, error: await errorFrom(res, SIGNED_OUT_ON_DELETE) };

  let confirmed = false;
  try {
    confirmed = ((await res.json()) as { ok?: unknown } | null)?.ok === true;
  } catch {
    // Not JSON: not a confirmation.
  }
  if (!confirmed) return { ok: false, error: ACTION_FAILED };

  try {
    await deps.signOut();
  } catch {
    // The account is gone whether or not signing out worked, so report the deletion: "try again"
    // would only meet a 401. The `signOut` passed in handles its own fallback.
  }
  return { ok: true };
}
