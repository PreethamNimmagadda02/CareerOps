/**
 * The word a person types to delete their account. No server imports: the client uses it too.
 */
export const DELETE_WORD = "DELETE";

/** True when body is an object whose `confirm` is exactly DELETE_WORD. */
export function isDeleteConfirmed(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    (body as { confirm?: unknown }).confirm === DELETE_WORD
  );
}
