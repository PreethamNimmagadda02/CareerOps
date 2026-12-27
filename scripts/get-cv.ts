/**
 * scripts/get-cv.ts
 *
 * Print the candidate CV to stdout as Markdown.
 * Used by AI agents (opencode, Copilot) that need the CV text.
 *
 * Usage:
 *   npm run candidate:cv
 *   npm run candidate:cv > /tmp/cv.md
 */
import "dotenv/config";
import { getCV } from "../src/lib/cv-store.js";
import { getProfile } from "../src/lib/profile-store.js";
import { cvToMarkdown } from "../src/lib/candidate-loader.js";
import { resolveOwnerUserId } from "../src/lib/owner.js";

const userId = await resolveOwnerUserId();
const [cvRecord, profileRecord] = await Promise.all([getCV(userId), getProfile(userId)]);

if (!cvRecord) {
  console.error(
    "[candidate:cv] ERROR: No CV saved for this user.\n" +
    "Fill it in on the dashboard, or run `npm run candidate:seed` to load cv.md.",
  );
  process.exit(1);
}

process.stdout.write(cvToMarkdown(cvRecord, profileRecord?.candidate.full_name));
process.stdout.write("\n");
