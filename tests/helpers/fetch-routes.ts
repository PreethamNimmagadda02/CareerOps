import { vi, type Mock } from "vitest";

type RouteBody = unknown | ((init?: RequestInit) => unknown);

/**
 * Stubs global fetch (undo with `vi.unstubAllGlobals()`). A route matches the exact URL
 * string. A string body is sent raw, anything else as JSON; a function body is called with
 * the request's init first. An unknown URL gets 404 "Not Found". Returns the mock for call
 * assertions.
 */
export function routeFetch(routes: Record<string, { status?: number; body: RouteBody }>): Mock {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const route = Object.hasOwn(routes, url) ? routes[url] : undefined;
    if (route === undefined) {
      return new Response("Not Found", { status: 404, statusText: "Not Found" });
    }
    const body = typeof route.body === "function" ? route.body(init) : route.body;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status: route.status ?? 200,
    });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
