import { getCV } from "../../src/lib/cv-store";
import { db } from "../../src/lib/db";
import { getProfile } from "../../src/lib/profile-store";

// What the profile page needs to know about the user.
const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  image: true,
  resumeKey: true,
  resumeUpdatedAt: true,
  alertsEnabled: true,
} as const;

async function orNull<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

/** Everything the profile page shows. A profile or CV that can't be read is null. */
export async function readAccountData(userId: string) {
  const [user, profile, cv] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: USER_SELECT }),
    orNull(() => getProfile(userId)),
    orNull(() => getCV(userId)),
  ]);
  return {
    user: user && { ...user, resumeUpdatedAt: user.resumeUpdatedAt?.toISOString() ?? null },
    profile,
    cv,
  };
}
