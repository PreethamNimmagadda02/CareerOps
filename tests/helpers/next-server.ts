/**
 * Test stand-in for `next/server`. The `node` CI job installs only the root
 * packages, so `next` (installed under web/) can't be loaded by route tests.
 * Route handlers here use only `NextResponse.json`, which maps onto the
 * standard `Response.json`, and `after`, whose task runs once the answer is made.
 */
export class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): Response {
    return Response.json(body, init);
  }
}

export function after(task: () => unknown): void {
  setTimeout(task, 0);
}
