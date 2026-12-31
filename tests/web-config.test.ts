/** What every page and answer of the web app is sent with. */
import { describe, expect, it } from "vitest";

import config from "../web/next.config.mjs";

describe("the web app's headers", () => {
  it("keep other sites from framing it, guessing a file's type, or seeing where a click came from", async () => {
    expect(await config.headers?.()).toContainEqual({
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    });
  });

  // Without the type set here, Next sends these answers uncompressed: nine times the size.
  it.each(["/api/applications", "/api/applications/:id/report", "/api/pipeline/jobs/:id"])(
    "say what %s answers with, so that Next compresses it",
    async (source) => {
      expect(await config.headers?.()).toContainEqual({
        source,
        headers: [{ key: "Content-Type", value: "application/json" }],
      });
    },
  );

  it("don't name the software behind it", () => {
    expect(config.poweredByHeader).toBe(false);
  });
});
