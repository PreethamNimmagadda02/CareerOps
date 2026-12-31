import { NextResponse } from "next/server";

import { ACTION_FAILED } from "./your-data";

/** How many of an error's calls are logged: enough to find the place. */
const CALLS_LOGGED = 5;

/**
 * The answer to a request that failed on the server: 500 and a plain message. The log gets the
 * error's name, its code and where it came from, but not its message, which can carry what a
 * person typed or a piece of a query.
 *
 * `where` is the route and the method, such as "[profile] PATCH". `message` is for a route that can say more than "try again".
 */
export function serverError(where: string, err: unknown, message = ACTION_FAILED): NextResponse {
  const { name, code, stack } = err instanceof Error ? (err as Error & { code?: unknown }) : {};
  const calls = (stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));
  console.error(
    `${where} failed: ${name ?? "unknown error"}${typeof code === "string" ? ` ${code}` : ""}`,
    calls.length > 0 ? `\n${calls.slice(0, CALLS_LOGGED).join("\n")}` : "",
  );
  return NextResponse.json({ error: message }, { status: 500 });
}
