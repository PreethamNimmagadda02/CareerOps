import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const encode = vi.hoisted(() => vi.fn());
// By its name for CI, which doesn't install web/'s packages, and by its file where they are.
vi.mock("next-auth/jwt", () => ({ encode }));
vi.mock("../web/node_modules/next-auth/jwt.js", () => ({ encode }));

import { register } from "../web/instrumentation.ts";
import { warmUp } from "../web/lib/warm-up.ts";

const fetchMock = vi.fn();
const asked = () =>
  fetchMock.mock.calls.map(([url, init]) => [url, (init as RequestInit).headers] as const);

beforeEach(() => {
  vi.clearAllMocks();
  encode.mockImplementation(async ({ salt }: { salt: string }) => `sealed-for-${salt}`);
  fetchMock.mockImplementation(async () => new Response("page"));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("AUTH_SECRET", "test-secret");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("warmUp", () => {
  it("asks this server for the sign-in page, then the two pages behind it", async () => {
    await warmUp("3000");
    const cookie =
      "authjs.session-token=sealed-for-authjs.session-token; " +
      "__Secure-authjs.session-token=sealed-for-__Secure-authjs.session-token";
    expect(asked()).toEqual([
      ["http://127.0.0.1:3000/login", { cookie: "" }],
      ["http://127.0.0.1:3000/", { cookie }],
      ["http://127.0.0.1:3000/profile", { cookie }],
    ]);
  });

  it("signs in as nobody: the id names no account, and the pass ends in minutes", async () => {
    await warmUp("3000");
    for (const [sealed] of encode.mock.calls) {
      expect(sealed).toMatchObject({
        token: { id: "warm-up" },
        secret: "test-secret",
        maxAge: 300,
      });
    }
  });

  it("does nothing on a server that can't sign anybody in", async () => {
    vi.stubEnv("AUTH_SECRET", "");
    await warmUp("3000");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("a starting server", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PORT", "3000");
  });

  it("starts the warm-up without waiting for it, since it answers only after `register`", async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    await register();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("goes on when the warm-up fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new Error("refused"));
    await register();
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith("[start] couldn't warm up:", "refused"),
    );
  });

  it("leaves a development server alone", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await register();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
