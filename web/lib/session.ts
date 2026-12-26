import { auth } from "@/auth";
import { db } from "../../src/lib/db";

/**
 * Resolve the signed-in user's id for a route handler / server component.
 * Returns `null` when there is no valid session — callers should respond 401.
 *
 * Sessions are JWTs, so deleting an account doesn't end its sessions in other tabs or on other
 * devices. Their cookie still names the deleted id, so this also checks that the `User` row
 * exists (one primary-key lookup); without the check, such a session could write new data under
 * that id that nothing would ever delete.
 */
export async function requireUserId(): Promise<string | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  return (await userStillExists(id)) ? id : null;
}

/**
 * Whether the `User` row still exists: one primary-key lookup. A route that runs long between
 * `requireUserId` and its writes (an AI call, reading an upload) asks again right before them,
 * because a delete can finish in between and the write would put the data back with nothing to
 * delete it.
 */
export async function userStillExists(userId: string): Promise<boolean> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true } });
  return Boolean(user);
}
