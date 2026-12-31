import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { callLLM, refusal, worthAnotherTry } from "../src/lib/llm.js";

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

describe("callLLM asked to try once", () => {
  /** One call's error, from a provider that answers as told. */
  async function errorFrom(respond: (res: ServerResponse) => void, onceWithinMs = 2000) {
    let asked = 0;
    const server = createServer((_req, res) => {
      asked += 1;
      respond(res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    close = () => {
      server.closeAllConnections();
      server.close();
    };
    const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    const error: unknown = await callLLM({
      prompt: "p",
      apiKey: "k",
      baseURL,
      model: "m",
      onceWithinMs,
    }).then(
      () => null,
      (err: unknown) => err,
    );
    return { error, asked };
  }
  const refuse = (headers: Record<string, string>) => (res: ServerResponse) => {
    res.writeHead(429, headers);
    res.end("{}");
  };

  // The client's own timeout stops counting when the headers arrive.
  it.each([
    ["nothing at all", () => {}],
    [
      "headers and then nothing",
      (res: ServerResponse) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.write('{"choices":');
      },
    ],
  ])("gives up on a provider that sends %s", async (_, respond) => {
    const started = Date.now();
    const { error, asked } = await errorFrom(respond, 100);
    expect(Date.now() - started).toBeLessThan(400);
    expect(asked).toBe(1);
    expect(worthAnotherTry(error)).toBe(true);
    expect(refusal(error)).toBeNull();
  });

  it("says how long a refusal asks to wait, and doesn't ask again itself", async () => {
    const { error, asked } = await errorFrom(refuse({ "retry-after": "7" }));
    expect(asked).toBe(1);
    expect(refusal(error)).toEqual({ waitMs: 7000 });

    const dated = await errorFrom(
      refuse({ "retry-after": new Date(Date.now() + 86_400_000).toUTCString() }),
    );
    expect(refusal(dated.error)!.waitMs).toBeGreaterThan(86_000_000);

    const silent = await errorFrom(refuse({}));
    expect(refusal(silent.error)).toEqual({ waitMs: null });
  });

  it.each([
    [408, true],
    [409, true],
    [500, true],
    [503, true],
    [400, false],
    [401, false],
    [410, false],
  ])("after a %i another try is worth it: %s", async (status, worth) => {
    const { error } = await errorFrom((res) => res.writeHead(status).end("{}"));
    expect(worthAnotherTry(error)).toBe(worth);
    expect(refusal(error)).toBeNull();
  });
});
