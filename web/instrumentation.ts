/**
 * Next runs this once, before a server takes its first request. The place suggestions take seconds
 * to build on the small production server, so they are ready before anybody types in a box.
 */
export async function register() {
  // Inside the `if`, or the middleware's file gets the whole place list too.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { allPlaces } = await import("./lib/options/places");
    allPlaces();

    // The server listens already, and answers once this function is done: so don't wait for it here.
    if (process.env.NODE_ENV === "production" && process.env.PORT) {
      const { warmUp } = await import("./lib/warm-up");
      void warmUp(process.env.PORT).catch((err) => {
        console.warn("[start] couldn't warm up:", err instanceof Error ? err.message : err);
      });
    }
  }
}
