import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ auth: vi.fn(), findUnique: vi.fn() }));
// React's `cache` only exists in the server's build of React, and vitest has the other one.
vi.mock("react", () => ({ cache: (read: unknown) => read }));
vi.mock("../web/node_modules/react/index.js", () => ({ cache: (read: unknown) => read }));
vi.mock("@/auth", () => ({ auth: m.auth }));
vi.mock("../src/lib/db.ts", () => ({ db: { user: { findUnique: m.findUnique } } }));

import { signedInUser } from "../web/lib/signed-in-user.ts";

const session = (id: string) => m.auth.mockResolvedValue({ user: { id } });
beforeEach(() => vi.clearAllMocks());

describe("signedInUser", () => {
  it("is the account the session names, with its name as it is now", async () => {
    session("u1");
    m.findUnique.mockResolvedValue({ id: "u1", name: "Ada" });
    expect(await signedInUser()).toEqual({ id: "u1", name: "Ada" });
    expect(m.findUnique.mock.calls[0]?.[0].where).toEqual({ id: "u1" });
  });

  it("is nobody without a session, or for one that names a deleted account", async () => {
    m.auth.mockResolvedValue(null);
    expect(await signedInUser()).toBeNull();
    expect(m.findUnique).not.toHaveBeenCalled();
    session("deleted");
    m.findUnique.mockResolvedValue(null);
    expect(await signedInUser()).toBeNull();
  });

  it("is an empty stand-in for the server's own visit when it starts", async () => {
    session("warm-up");
    m.findUnique.mockResolvedValue(null);
    expect(await signedInUser()).toMatchObject({ id: "warm-up", name: null, email: null });
  });
});
