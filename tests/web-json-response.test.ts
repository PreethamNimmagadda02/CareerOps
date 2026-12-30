import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { compressedJson } from "../web/lib/json-response.ts";

const LIST = {
  jobs: Array.from({ length: 200 }, (_, i) => ({ id: i, place: "München, Germany" })),
};

const answer = (data: unknown, accepts?: string) =>
  compressedJson(
    new Request("http://localhost/api", {
      headers: accepts === undefined ? {} : { "accept-encoding": accepts },
    }),
    data,
  );

describe("compressedJson", () => {
  it("gzips a big answer for a browser that takes it", async () => {
    const res = await answer(LIST, "gzip, deflate, br, zstd");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(res.headers.get("content-type")).toBe("application/json");
    const sent = Buffer.from(await res.arrayBuffer());
    expect(sent.length).toBeLessThan(JSON.stringify(LIST).length / 5);
    expect(JSON.parse(gunzipSync(sent).toString("utf8"))).toEqual(LIST);
  });

  it.each([undefined, "", "br", "identity", "gzip;q=0", "x-gzipped"])(
    "sends it as it is when the request accepts %j",
    async (accepts) => {
      const res = await answer(LIST, accepts);
      expect(res.headers.has("content-encoding")).toBe(false);
      expect(await res.json()).toEqual(LIST);
    },
  );

  it("sends a small answer as it is", async () => {
    const res = await answer({ ok: true }, "gzip");
    expect(res.headers.has("content-encoding")).toBe(false);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("tells caches that the answer depends on what the request accepts", async () => {
    for (const res of [await answer(LIST, "gzip"), await answer(LIST), await answer({})]) {
      expect(res.headers.get("vary")).toBe("Accept-Encoding");
    }
  });
});
