import { afterEach, expect, it, vi } from "vitest";

import { GET } from "../web/app/api/locations/route.ts";

afterEach(() => vi.unstubAllGlobals());

it("asks OpenStreetMap for English names, with the parameter it reads", async () => {
  const asked: URL[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(new URL(url));
    return Response.json([
      { address: { city: "Munich", state: "Bavaria", country: "Germany" } },
      { address: { city: "Munich", state: "Bavaria", country: "Germany" } },
    ]);
  });

  const res = await GET(new Request("http://x/api/locations?q=M%C3%BCnchen"));

  expect(await res.json()).toEqual(["Munich, Germany"]);
  expect(asked).toHaveLength(1);
  expect(asked[0]?.searchParams.get("q")).toBe("München");
  // Nominatim ignores a name it doesn't know, and then answers in the place's own language.
  expect(asked[0]?.searchParams.get("accept-language")).toBe("en");
  expect(asked[0]?.searchParams.has("accept_language")).toBe(false);
});
