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
  const user = await db.user.findUnique({ where: { id }, select: { id: true } });
  return user ? id : null;
}
