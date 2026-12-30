/**
 * Who a new server opens its own pages as (`warm-up.ts`). No account has this id, so the pages
 * have no data to show, and only the server can sign it in: that takes AUTH_SECRET.
 */
export const WARM_UP_USER = {
  id: "warm-up",
  name: null,
  email: null,
  image: null,
  onboardedAt: new Date(0),
};
