import { NextResponse } from "next/server";

import { REQUEST_REFUSED } from "./your-data";

/** The JSON object a request carries; null when its body is anything else. */
export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return body !== null && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

/** The answer to a request whose body can't be read. The app itself never sends one. */
export const unreadableBody = () => NextResponse.json({ error: REQUEST_REFUSED }, { status: 400 });
