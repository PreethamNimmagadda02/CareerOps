import { describe, expect, it, vi } from "vitest";

import {
  ACTION_FAILED,
  canConfirmDelete,
  deleteMyAccount,
  downloadMyData,
  EXPORT_FALLBACK_NAME,
  filenameFromDisposition,
  NETWORK_ERROR,
  REQUEST_REFUSED,
  SIGNED_OUT,
  SIGNED_OUT_ON_DELETE,
} from "../web/lib/your-data.ts";

describe("Your data tab helpers", () => {
  it("enables deletion only for the exact word", () => {
    expect(canConfirmDelete("DELETE")).toBe(true);
    expect(canConfirmDelete("  DELETE ")).toBe(true);
    for (const t of ["delete", "DELET", "DELETE!", ""]) expect(canConfirmDelete(t)).toBe(false);
  });

  it("reads the file name the server chose", () => {
    expect(filenameFromDisposition('attachment; filename="careerops-data-2026-12-23.json"')).toBe(
      "careerops-data-2026-12-23.json",
    );
    expect(filenameFromDisposition("attachment")).toBeNull();
    expect(filenameFromDisposition(null)).toBeNull();
  });

  it("signs out only after the server confirms the deletion", async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    const signOut = vi.fn(async () => undefined);
    expect(await deleteMyAccount({ fetch, signOut })).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith("/api/account/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "DELETE" }),
    });
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("keeps the user signed in and shows the server's reason when deletion stops", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ error: "A run is still stopping. Try again in a minute." }, { status: 409 }),
    );
    const signOut = vi.fn();
    expect(await deleteMyAccount({ fetch, signOut })).toEqual({
      ok: false,
      error: "A run is still stopping. Try again in a minute.",
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("falls back to plain messages for a network failure or a non-JSON error", async () => {
    expect(
      await deleteMyAccount({
        fetch: vi.fn(async () => {
          throw new TypeError("fetch failed");
        }),
        signOut: vi.fn(),
      }),
    ).toEqual({ ok: false, error: NETWORK_ERROR });
    expect(
      await deleteMyAccount({
        fetch: vi.fn(async () => new Response("<html>", { status: 502 })),
        signOut: vi.fn(),
      }),
    ).toEqual({ ok: false, error: ACTION_FAILED });
  });

  it("saves the export under the server's file name", async () => {
    const res = new Response("{}", {
      headers: { "Content-Disposition": 'attachment; filename="careerops-data-2026-12-23.json"' },
    });
    const save = vi.fn();
    expect(await downloadMyData({ fetch: vi.fn(async () => res), save })).toEqual({ ok: true });
    expect(save).toHaveBeenCalledWith(expect.any(Blob), "careerops-data-2026-12-23.json");
  });

  it("shows the server's error instead of saving it as a file", async () => {
    const save = vi.fn();
    const fetch = vi.fn(async () =>
      Response.json({ error: "Please wait a few seconds and try again." }, { status: 429 }),
    );
    expect(await downloadMyData({ fetch, save })).toEqual({
      ok: false,
      error: "Please wait a few seconds and try again.",
    });
    expect(save).not.toHaveBeenCalled();
  });

  // Beyond the brief's seven: the fallbacks the brief's Step 3 names.
  it("asks for the export without the cache, and saves under a plain name when none is given", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    const save = vi.fn();
    expect(await downloadMyData({ fetch, save })).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith("/api/account/export", { cache: "no-store" });
    expect(save).toHaveBeenCalledWith(expect.any(Blob), EXPORT_FALLBACK_NAME);
  });

  it("gives the plain message when an export fails without a reason or can't reach the server", async () => {
    const save = vi.fn();
    expect(
      await downloadMyData({
        fetch: vi.fn(async () => Response.json({ ok: false }, { status: 500 })),
        save,
      }),
    ).toEqual({ ok: false, error: ACTION_FAILED });
    expect(
      await downloadMyData({
        fetch: vi.fn(async () => {
          throw new TypeError("fetch failed");
        }),
        save,
      }),
    ).toEqual({ ok: false, error: NETWORK_ERROR });
    expect(save).not.toHaveBeenCalled();
  });

  it("doesn't sign out when the server answers OK to a delete it didn't confirm", async () => {
    // A 200 that isn't `{ ok: true }` (an HTML page from a proxy, say) is not a confirmed deletion.
    const signOut = vi.fn();
    expect(
      await deleteMyAccount({
        fetch: vi.fn(async () => new Response("<html>", { status: 200 })),
        signOut,
      }),
    ).toEqual({ ok: false, error: ACTION_FAILED });
    expect(signOut).not.toHaveBeenCalled();
  });

  // The routes answer these with terse words ("Unauthorized", "Forbidden", "Expected JSON");
  // the person sees plain English instead.
  const refusal = (status: number, error: string) =>
    vi.fn(async () => Response.json({ error }, { status }));

  it("says a 401 on download means signing in again", async () => {
    expect(SIGNED_OUT).toBe("You've been signed out. Sign in again, then try once more.");
    const save = vi.fn();
    expect(await downloadMyData({ fetch: refusal(401, "Unauthorized"), save })).toEqual({
      ok: false,
      error: SIGNED_OUT,
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("says a 401 on delete may mean the account is already gone", async () => {
    // A delete that succeeded but whose answer was lost (a gateway timeout, a dropped
    // connection) meets a 401 on the retry. "Sign in again" would start a brand-new account.
    expect(SIGNED_OUT_ON_DELETE).toBe(
      "You're signed out. If you just deleted your account, it's already gone.",
    );
    const signOut = vi.fn();
    expect(await deleteMyAccount({ fetch: refusal(401, "Unauthorized"), signOut })).toEqual({
      ok: false,
      error: SIGNED_OUT_ON_DELETE,
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("says a 403 means reloading the page", async () => {
    expect(REQUEST_REFUSED).toBe("That didn't go through. Reload the page and try again.");
    const signOut = vi.fn();
    expect(await deleteMyAccount({ fetch: refusal(403, "Forbidden"), signOut })).toEqual({
      ok: false,
      error: REQUEST_REFUSED,
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("says a 415 means reloading the page", async () => {
    const signOut = vi.fn();
    expect(await deleteMyAccount({ fetch: refusal(415, "Expected JSON"), signOut })).toEqual({
      ok: false,
      error: REQUEST_REFUSED,
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("keeps the server's own words for a failed delete (500)", async () => {
    const error = "Deleting stopped part-way. Try again: it picks up where it stopped.";
    expect(await deleteMyAccount({ fetch: refusal(500, error), signOut: vi.fn() })).toEqual({
      ok: false,
      error,
    });
  });

  it("reports the deletion as done even when signing out fails afterwards", async () => {
    // Asking again would only meet a 401: the account is already gone.
    const signOut = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(
      await deleteMyAccount({ fetch: vi.fn(async () => Response.json({ ok: true })), signOut }),
    ).toEqual({ ok: true });
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
