/** What a person is told when asking the server goes wrong: always words fit to show. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { askJson } from "../web/lib/ask-json.ts";
import { NETWORK_ERROR, SIGNED_OUT } from "../web/lib/your-data.ts";

const answer = (body: string, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status })),
  );
const ask = () => askJson("/api/profile", { method: "PATCH" }, "Couldn't save. Try again.");

afterEach(() => vi.unstubAllGlobals());

describe("askJson", () => {
  it("gives the answer, and passes the request on", async () => {
    answer('{"ok":true}');
    expect(await ask()).toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledWith("/api/profile", { method: "PATCH" });
  });

  it("fails with the server's own reason when it gives one", async () => {
    answer('{"error":"That name is too long."}', 400);
    await expect(ask()).rejects.toThrow("That name is too long.");
  });

  it.each([
    ["a proxy's page while the app restarts", "<html>503</html>", 503],
    ["an empty answer", "", 502],
    ["an error without words", "{}", 500],
    ["a good answer that isn't JSON", "<html>", 200],
  ])("says what failed for %s", async (_case, body, status) => {
    answer(body, status);
    await expect(ask()).rejects.toThrow(/^Couldn't save\. Try again\.$/);
  });

  it("says the person is signed out", async () => {
    answer('{"error":"Unauthorized"}', 401);
    await expect(ask()).rejects.toThrow(SIGNED_OUT);
  });

  it("says there is no connection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("Load failed"))),
    );
    await expect(ask()).rejects.toThrow(NETWORK_ERROR);
  });
});
