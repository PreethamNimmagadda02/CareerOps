/**
 * Size limits on what a candidate types into an application, shared by the
 * forms (client) and the API that enforces them (server). No imports, so it is
 * safe on both sides.
 */

/** Longest private note on one application. */
export const NOTES_MAX_CHARS = 5000;

/** Shortest pasted job description worth scoring. */
export const JD_PASTE_MIN_CHARS = 200;

/** Longest pasted job description we keep (scoring reads the first 8,000 characters). */
export const JD_PASTE_MAX_CHARS = 20000;
