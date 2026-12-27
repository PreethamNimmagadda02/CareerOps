/**
 * The product's name and promise, as people see them. Page titles, the wordmark, messages, the
 * privacy page and the data export all read them from here, so a new name is one edit.
 *
 * Names that programs read are separate and stay as they are: packages, the database, cookies,
 * the export's `format`, storage paths, user-agent strings and the contact address.
 *
 * No imports: the browser, the server and the worker all load this file.
 */
const NAME = "CareerOps";

export const BRAND = {
  name: NAME,
  /** The name as it goes into a file name, such as the data export's. */
  slug: NAME.toLowerCase(),
  tagline: "The modern way to land your next role",
  description: `${NAME} finds the roles that fit you, grades each one against your CV with AI, and keeps your whole search in one place.`,
} as const;
