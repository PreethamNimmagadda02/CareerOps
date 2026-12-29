import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { callLLM } from "../src/lib/llm.js";

// The OpenAI client does the retrying. This runs the real one against a local server, so a change
// of its settings, or of what it retries, shows up here.
let close = () => {};
afterEach(() => close());

/** A provider that answers with each status in turn, then with a finished answer. */
async function provider(statuses: number[], retryAfter = "0") {
  const seen: number[] = [];
  const server = createServer((_req, res) => {
    const status = statuses[seen.length] ?? 200;
    seen.push(status);
    res.writeHead(status, { "content-type": "application/json", "retry-after": retryAfter });
    res.end(JSON.stringify({ choices: [{ message: { content: "done" }, finish_reason: "stop" }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  close = () => server.close();
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  return { seen, ask: () => callLLM({ prompt: "p", apiKey: "k", baseURL, model: "m" }) };
}

describe("callLLM when the provider is busy", () => {
  it("tries four more times, as soon as the provider says it may", async () => {
    const { seen, ask } = await provider([429, 500, 503, 429]);
    const started = Date.now();

    await expect(ask()).resolves.toBe("done");

    expect(seen).toEqual([429, 500, 503, 429, 200]);
    expect(Date.now() - started).toBeLessThan(400);
  });

  it("gives up after the fifth try", async () => {
    const { seen, ask } = await provider([429, 429, 429, 429, 429, 429]);
    await expect(ask()).rejects.toMatchObject({ status: 429 });
    expect(seen).toHaveLength(5);
  });

  it("doesn't repeat a request the provider refused", async () => {
    const { seen, ask } = await provider([401]);
    await expect(ask()).rejects.toMatchObject({ status: 401 });
    expect(seen).toEqual([401]);
  });

  // A spent daily quota can say "tomorrow": the run must fail then, not wait for it.
  it.each([
    ["in seconds", () => "86400"],
    ["as a date", () => new Date(Date.now() + 86_400_000).toUTCString()],
  ])("fails at once when the provider asks for a day's wait, %s", async (_, retryAfter) => {
    const { seen, ask } = await provider([429], retryAfter());
    await expect(ask()).rejects.toMatchObject({ status: 429 });
    expect(seen).toEqual([429]);
  });
});
