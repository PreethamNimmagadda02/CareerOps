/**
 * DynamoDB store for candidate profile data — multi-tenant.
 *
 * Table layout (single-table design):
 *   PK = "PROFILE#<userId>"   SK = "v1"
 *
 * Each user's profile is an independent partition. The userId-prefixed PK gives
 * good key distribution at scale (no hot-partition risk) and keeps all profile
 * operations O(1) regardless of total user count.
 */

import { DeleteCommand, GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE_PROFILE as TABLE, buildUpdateExpression } from "./dynamo.js";
import type { PayPeriod } from "./money.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CandidateIdentity {
  full_name: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  portfolio_url: string;
  github: string;
  twitter?: string;
  /** Languages the user speaks, each with an optional level ("Fluent", "B2"). */
  languages?: { name: string; level?: string }[];
}

export interface RoleArchetype {
  name: string;
  level: string;
  fit: "primary" | "secondary" | "adjacent";
}

export interface TargetRoles {
  primary: string[];
  archetypes: RoleArchetype[];
  /**
   * Job titles/keywords inferred as a poor fit at résumé-extraction time.
   *
   * This is the raw inference, kept for provenance and to seed
   * `deriveMatchingDefaults`. It is NOT the live list: `buildMatchingPrefs`
   * filters it (dropping keywords that collide with the candidate's own
   * titles) into `MatchingPrefs.exclude_titles`, and that is what the scan
   * honours and what the "Avoid these roles" field in the Job Matching UI
   * reads and writes. Re-deriving matching from this field would discard any
   * edit the user made there, so read `matching.exclude_titles` when you want
   * to know what is actually being excluded.
   */
  avoid?: string[];
}

export interface ProofPoint {
  name: string;
  url?: string;
  hero_metric: string;
}

export interface Narrative {
  headline: string;
  exit_story: string;
  superpowers: string[];
  proof_points: ProofPoint[];
}

export interface Compensation {
  /** Free text. Before amounts were structured it held the target; now it is the "Salary note". */
  target_range: string;
  currency: string;
  minimum: string;
  location_flexibility: string;
  /** Target pay in `currency_code` per `period`. Optional: older profiles have only the text. */
  min_amount?: number;
  max_amount?: number;
  currency_code?: string;
  period?: PayPeriod;
}

export interface LocationPrefs {
  country: string;
  city: string;
  timezone: string;
  visa_status: string;
  onsite_availability?: string;
  /** ISO codes of the countries where the user can work without sponsorship; when set, it wins over `visa_status`. */
  work_countries?: string[];
}

/**
 * Per-user job-matching preferences consumed by the scan matchers
 * (src/lib/matching.ts). Every list is a set of plain keywords/phrases that
 * are compiled into case-insensitive word-boundary regexes at scan time, so
 * each user's scan is driven entirely by their own profile — nothing is
 * hardcoded for a single candidate.
 *
 * Empty "include"-style lists mean "no restriction"; empty "exclude"-style
 * lists mean "exclude nothing".
 */
export interface MatchingPrefs {
  /** User's visa status (e.g., "citizen", "needs sponsorship"). */
  visa_status?: string;
  /** Discipline keywords that mark a title as in-scope (e.g. "software", "backend", "ml"). */
  role_domains: string[];
  /** Role nouns combined with the domains (e.g. "engineer", "developer", "architect"). */
  role_nouns: string[];
  /** Full title phrases that always count as in-scope (e.g. "solutions engineer"). */
  include_titles: string[];
  /** Keywords that disqualify a title regardless of other matches (e.g. "sales", "recruiter"). */
  exclude_titles: string[];
  /** Title keywords that mark a role as a strong match for the high-signal shortlist. */
  strong_titles: string[];
  /** Seniority keywords to reject (e.g. "senior", "staff"). Empty = no seniority ceiling. */
  seniority_exclusions: string[];
  /** Location keywords where the candidate can work (cities, regions, countries). */
  preferred_locations: string[];
  /** Whether remote roles are acceptable. */
  remote_ok: boolean;
  /** Countries where the candidate is eligible to work (optional). */
  eligible_locations?: string[];
}

export interface Profile {
  candidate: CandidateIdentity;
  target_roles: TargetRoles;
  narrative: Narrative;
  compensation: Compensation;
  location: LocationPrefs;
  matching?: MatchingPrefs;
  updatedAt?: string;
}

// ─── Keys ────────────────────────────────────────────────────────────────────

const pk = (userId: string) => `PROFILE#${userId}`;
const SK = "v1";

// ─── CRUD ─────────────────────────────────────────────────────────────────────

/**
 * Read the stored profile for a user. Returns null if not yet seeded.
 * Throws with an actionable message if the table does not exist.
 *
 * Reads are eventually consistent by default. Pass `{ consistent: true }` to read
 * a write you have just made (a read that may reach a replica can return the profile
 * from before it); it costs twice the read capacity, so ask for it only then.
 */
export async function getProfile(
  userId: string,
  opts?: { consistent?: boolean },
): Promise<Profile | null> {
  try {
    const res = await ddb.send(
      new GetCommand({
        TableName: TABLE,
        Key: { PK: pk(userId), SK },
        ...(opts?.consistent ? { ConsistentRead: true } : {}),
      }),
    );
    if (!res.Item) return null;
    const { PK: _pk, SK: _sk, ...profile } = res.Item;
    return profile as Profile;
  } catch (err) {
    const name = (err as { name?: string }).name ?? "";
    if (name === "ResourceNotFoundException") {
      throw new Error(
        `DynamoDB table "${TABLE}" (Profile) does not exist. Run \`npm run dynamo:init\` to create and seed it.`,
      );
    }
    throw err;
  }
}

/**
 * Write (upsert) the full profile for a user. Overwrites any existing record.
 */
export async function putProfile(userId: string, profile: Profile): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        PK: pk(userId),
        SK,
        ...profile,
        updatedAt: new Date().toISOString(),
      },
    }),
  );
}

/**
 * Patch individual top-level fields of the profile without rewriting the whole record.
 */
export async function patchProfile(
  userId: string,
  fields: Partial<Omit<Profile, "updatedAt">>,
): Promise<void> {
  const params = buildUpdateExpression(fields);
  if (!params) return;

  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: pk(userId), SK },
      ...params,
    }),
  );
}

/**
 * Delete the user's profile. A user with no stored profile is not an error: DynamoDB
 * deletes nothing and succeeds, so this is safe to repeat.
 */
export async function deleteProfile(userId: string): Promise<void> {
  await ddb.send(new DeleteCommand({ TableName: TABLE, Key: { PK: pk(userId), SK } }));
}
