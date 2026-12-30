/**
 * Next runs this once, before a server takes its first request. The place suggestions take seconds
 * to build on the small production server, so they are ready before anybody types in a box.
 */
export async function register() {
  // Inside the `if`, or the middleware's file gets the whole place list too.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { allPlaces } = await import("./lib/options/places");
    allPlaces();
  }
}
