/**
 * scripts/get-profile.ts
 *
 * Print the candidate profile to stdout as YAML.
 * Used by AI agents (opencode, Copilot) that need the profile data.
 *
 * Usage:
 *   npm run candidate:profile
 *   npm run candidate:profile > /tmp/profile.yml
 */
import "dotenv/config";
import { getProfile } from "../src/lib/profile-store.js";
import { profileToYaml } from "../src/lib/candidate-loader.js";
import { resolveOwnerUserId } from "../src/lib/owner.js";

const userId = await resolveOwnerUserId();
const profileRecord = await getProfile(userId);

if (!profileRecord) {
  console.error(
    "[candidate:profile] ERROR: No profile saved for this user.\n" +
    "Fill it in on the dashboard, or run `npm run candidate:seed` to load config/profile.yml.",
  );
  process.exit(1);
}

process.stdout.write(profileToYaml(profileRecord));
process.stdout.write("\n");
