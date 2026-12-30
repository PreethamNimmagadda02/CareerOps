import { cache } from "react";

import { auth } from "@/auth";
import { db } from "../../src/lib/db";
import { WARM_UP_USER } from "./warm-up-user";

/**
 * The signed-in user, for the pages: read once however many parts of a page ask. Null without a
 * session, or when it names a deleted account (see `requireUserId`). The name comes from the
 * database, since the session keeps the one from when they signed in.
 */
export const signedInUser = cache(async () => {
  const id = (await auth())?.user?.id;
  if (!id) return null;
  const user = await db.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, image: true, onboardedAt: true },
  });
  return user ?? (id === WARM_UP_USER.id ? WARM_UP_USER : null);
});
