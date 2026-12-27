/**
 * Keeping a user's list to the scanned jobs that fit their job preferences.
 *
 * A scan adds only the jobs that fit, but preferences change afterwards: a city is removed, a
 * title is avoided, a visa runs out. `removeMisfits` deletes the scanned jobs that no longer fit,
 * score and all: after each scan, before each evaluation, and when the user saves their
 * preferences. So the list shows only jobs that fit, and only those are scored.
 *
 * A board's label doesn't say everything. "Remote" on a board is taken as work from anywhere, and
 * only the description, read when the job is scored, says "United States only". Once the stored
 * facts of a job that got in as remote rule the user out, the job goes too (`ruledOutByDescription`),
 * and its postings keep the facts, so the next scan doesn't add it again (`ruledOutUrls`).
 *
 * Only a job the user hasn't touched is ever deleted: one they added, applied to, wrote a note on
 * or tailored a résumé for stays whatever the preferences say (the same rule as for pruning, in
 * prune.ts).
 */
import type { Prisma } from "@prisma/client";

import { db } from "./db.js";
import {
  eligibilityContext,
  judgeEligibility,
  readEligibilityFacts,
  type EligibilityContext,
} from "./eligibility.js";
import { countryName } from "./geo/countries.js";
import { readOtherPlaces } from "./job-copies.js";
import { isHighSignal, locationMatch, normalizeMatchingPrefs } from "./matching.js";
import { getProfile, type MatchingPrefs, type Profile } from "./profile-store.js";
import { validateMatchingReadiness } from "./profile-validation.js";
import { pruneableApplicationsWhere } from "./prune.js";
import { workRights } from "./work-rights.js";

/**
 * The preferences one user's jobs are matched with: the saved ones, with the countries the profile
 * says they can work in as the eligible locations. Those decide only whether a remote role's
 * country limit lets them in, so no on-site job starts matching. Nothing is stored, so a changed
 * visa or passport counts from the next scan.
 *
 * The box that once filled `eligible_locations` is gone, so a list saved from it can't be corrected
 * any more: it counts only while the profile names no country the user can work in (it says nothing,
 * or only a work visa).
 */
export function matchingPrefsFor(profile: Profile | null): MatchingPrefs {
  const prefs = normalizeMatchingPrefs(profile?.matching);
  const rights = workRights(profile);
  if (!rights.known || rights.countries.length === 0) return prefs;
  return { ...prefs, eligible_locations: rights.countries.map(countryName) };
}

/** What of a card decides whether it fits: its title, and every place the job is open in. */
export interface FitCard {
  role: string;
  location: string | null;
  /** The stored `otherPlaces` column, as it is. */
  otherPlaces?: unknown;
}

/**
 * True when a scan with these preferences would add the job: the title is one the user wants and
 * doesn't avoid, and the job is open somewhere they can work. A job open in several places fits
 * when one of them does.
 */
export function fitsPreferences(card: FitCard, prefs: MatchingPrefs): boolean {
  return placesOf(card).some((location) => isHighSignal({ title: card.role, location }, prefs));
}

function placesOf(card: Pick<FitCard, "location" | "otherPlaces">): string[] {
  return [card.location ?? "", ...readOtherPlaces(card.otherPlaces).map((o) => o.place)];
}

/** What of a job says whether its own description rules a user out. */
export interface DescribedJob {
  location: string | null;
  otherPlaces?: unknown;
  /** The stored `eligibility` column, as it is: the facts read from the description. */
  eligibility?: unknown;
}

/**
 * True when the job's own description rules the user out of a job that is in none of the places
 * they asked for, so one their preferences take only as remote: the description limits the remote
 * work to countries they can't work in, asks for a right to work they don't have, or says no visa
 * is sponsored where they would need one. That is the eligibility rules' "blocked", which takes a
 * quote found in the posting and a profile that says where the user lives and can work; anything
 * less certain keeps the job.
 *
 * A job in a place the user listed stays whatever its description says about remote work: "our
 * Bengaluru office, or remote in the US" is still a Bengaluru job.
 */
export function ruledOutByDescription(
  job: DescribedJob,
  prefs: MatchingPrefs,
  ctx: EligibilityContext,
): boolean {
  const facts = readEligibilityFacts(job.eligibility);
  if (!facts) return false;
  if (inListedPlace(job, prefs)) return false;
  return judgeEligibility(facts, ctx, job.location).status === "blocked";
}

/** True when one of the job's places is a place the user listed, so not a job taken only as remote. */
function inListedPlace(
  job: Pick<DescribedJob, "location" | "otherPlaces">,
  prefs: MatchingPrefs,
): boolean {
  return placesOf(job).some((place) => locationMatch(place, prefs).preferred);
}

/** The facts kept on the postings at these links, by link; a posting that kept none isn't in it. */
async function keptFacts(urls: readonly string[]): Promise<Map<string, unknown>> {
  if (urls.length === 0) return new Map();
  const stored = await db.posting.findMany({
    where: { url: { in: [...urls] } },
    select: { url: true, eligibility: true },
  });
  return new Map(
    stored.filter((p) => p.eligibility !== null).map((p) => [p.url, p.eligibility as unknown]),
  );
}

/**
 * The links, among these postings, of the jobs whose own description has already ruled this user
 * out: a scan leaves them out instead of adding them to be scored and deleted again. Only a
 * posting that kept its facts (`removeMisfits`) can be one.
 */
export async function ruledOutUrls(
  postings: ReadonlyArray<{ url: string; location?: string | null }>,
  prefs: MatchingPrefs,
  profile: Profile | null,
): Promise<Set<string>> {
  const asRemote = postings
    .map((p) => ({ url: p.url, location: p.location ?? null }))
    .filter((p) => !inListedPlace(p, prefs));
  const kept = await keptFacts(asRemote.map((p) => p.url));
  const ctx = eligibilityContext(profile);
  return new Set(
    asRemote
      .filter((p) => ruledOutByDescription({ ...p, eligibility: kept.get(p.url) }, prefs, ctx))
      .map((p) => p.url),
  );
}

export type MisfitRemoval =
  /** The preferences name no role or no place yet, so nothing was judged or deleted. */
  | { status: "not_ready" }
  /** `removed` counts every job deleted; `ruledOut` those of them their own description ruled out. */
  | { status: "ok"; removed: number; ruledOut: number };

/**
 * Delete the user's scanned jobs that don't fit their job preferences, or that their own
 * description rules the user out of, and that they haven't touched. Pass the profile when the
 * caller has just read it.
 *
 * Preferences a scan would refuse to run with delete nothing: judged with no titles, no job fits.
 */
export async function removeMisfits(
  userId: string,
  profile?: Profile | null,
): Promise<MisfitRemoval> {
  const current = profile === undefined ? await getProfile(userId) : profile;
  if (!validateMatchingReadiness(current).ok) return { status: "not_ready" };
  const prefs = matchingPrefsFor(current);
  const ctx = eligibilityContext(current);

  const untouched = pruneableApplicationsWhere(userId);
  const cards = await db.application.findMany({
    where: untouched,
    select: {
      id: true,
      url: true,
      role: true,
      location: true,
      otherPlaces: true,
      eligibility: true,
    },
  });
  const misfits = cards.filter((card) => !fitsPreferences(card, prefs));
  const fitting = cards.filter((card) => fitsPreferences(card, prefs));
  // A scored card is judged by its own facts. One not scored yet may be a job another user's
  // scoring already read, or one an older scan added back: its posting then kept the facts.
  const unread = fitting.filter((card) => card.eligibility === null && !inListedPlace(card, prefs));
  const kept = await keptFacts(unread.flatMap((card) => (card.url ? [card.url] : [])));
  const ruledOut = fitting.filter((card) =>
    ruledOutByDescription(
      { ...card, eligibility: card.eligibility ?? kept.get(card.url ?? "") },
      prefs,
      ctx,
    ),
  );

  // Re-check the conditions as each lot is deleted: the candidate may have written a note since.
  const remove = async (lot: ReadonlyArray<{ id: string }>): Promise<number> => {
    if (lot.length === 0) return 0;
    const { count } = await db.application.deleteMany({
      where: { ...untouched, id: { in: lot.map((card) => card.id) } },
    });
    return count;
  };
  const unfit = await remove(misfits);
  // Before the cards go, so a scan that starts meanwhile already knows not to add them again.
  await keepFacts(ruledOut.filter((card) => card.eligibility !== null));
  const described = await remove(ruledOut);
  return { status: "ok", removed: unfit + described, ruledOut: described };
}

/**
 * Keep each job's facts on its postings, every place of it: the facts are what the posting's own
 * description says (an untouched job was never scored from pasted text), and with the card gone
 * they are all that tells the next scan the job is no use to this user.
 */
async function keepFacts(
  cards: ReadonlyArray<{ url: string | null; otherPlaces: unknown; eligibility: unknown }>,
): Promise<void> {
  for (const card of cards) {
    const urls = [card.url, ...readOtherPlaces(card.otherPlaces).map((o) => o.url)].filter(
      (url): url is string => Boolean(url),
    );
    if (urls.length === 0) continue;
    await db.posting.updateMany({
      where: { url: { in: urls } },
      data: { eligibility: card.eligibility as Prisma.InputJsonValue },
    });
  }
}
