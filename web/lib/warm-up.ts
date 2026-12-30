import { encode } from "next-auth/jwt";

import { WARM_UP_USER } from "./warm-up-user";

/** Auth.js's names for its cookie: on plain http, and on https. */
const SESSION_COOKIES = ["authjs.session-token", "__Secure-authjs.session-token"];

/**
 * Asks this server for its own pages, so that their code is loaded and the database connected
 * before the first visitor. On the small production server that takes many seconds. A new server
 * gets visitors only once its health check has passed, which is later.
 */
export async function warmUp(port: string): Promise<void> {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return;
  const cookies = await Promise.all(
    SESSION_COOKIES.map(
      async (name) =>
        `${name}=${await encode({ token: { id: WARM_UP_USER.id }, salt: name, secret, maxAge: 300 })}`,
    ),
  );
  for (const [path, cookie] of [
    ["/login", ""],
    ["/", cookies.join("; ")],
    ["/profile", cookies.join("; ")],
  ] as const) {
    const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
      headers: { cookie },
      redirect: "manual",
    });
    await answer.arrayBuffer();
  }
}
