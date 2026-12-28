/**
 * Keeping a user's list to the scanned jobs that fit their job preferences.
 *
 * A scan adds only the jobs that fit, but preferences change afterwards: a city is removed, a
 * title is avoided, a visa runs out. `removeMisfits` deletes the scanned jobs that no longer fit,
 * score and all: after each scan, before each evaluation, and when the user saves their
 * preferences. So the list shows only jobs that fit, and only those are scored.
 *
 * A board's label doesn't say everything. The description may say that no visa is sponsored, or
 * that the job pays less than the user wants; and "Remote" on a board is taken as work from
 * anywhere, while the description, read when the job is scored, says "United States only". A job
 * whose description rules the user out goes too (`ruledOutByDescription`), and its postings keep
 * the facts scoring read, so the next scan doesn't add it again (`ruledOutUrls`).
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
  type EligibilityFacts,
  type EligibilityReason,
} from "./eligibility.js";
import { countryName } from "./geo/countries.js";
import { placeInfo } from "./geo/places.js";
import { readOtherPlaces } from "./job-copies.js";
import { isHighSignal, locationMatch, normalizeMatchingPrefs } from "./matching.js";
import { getProfile, type MatchingPrefs, type Profile } from "./profile-store.js";
import { validateMatchingReadiness } from "./profile-validation.js";
import { pruneableApplicationsWhere } from "./prune.js";
import { paysTooLittle, targetPay, type YearlyPay } from "./stated-pay.js";
import { refusalFacts } from "./stated-refusal.js";

/**
 * The preferences one user's jobs are matched with: the saved ones, with the languages they speak
 * and, as the eligible locations, the country they live in. That country decides only whether a
 * remote role's country limit lets them in, so no on-site job starts matching. "Remote - Poland"
 * means working from Poland: the right to work there isn't enough for someone who lives in Berlin
 * and didn't list Poland. Only while the profile doesn't say where they live do the countries they
 * can work in count instead. Nothing is stored, so an edited profile counts from the next scan.
 *
 * The box that once filled `eligible_locations` is gone, so a list saved from it can't be corrected
 * any more: it counts only while the profile says neither where the user lives nor where they can
 * work.
 */
export function matchingPrefsFor(profile: Profile | null): MatchingPrefs {
  const saved = normalizeMatchingPrefs(profile?.matching);
  const { home, languages, rights } = eligibilityContext(profile);
  const prefs = languages.length > 0 ? { ...saved, languages } : saved;
  const live = home.length > 0 ? home : rights.known ? rights.countries : [];
  return live.length > 0 ? { ...prefs, eligible_locations: live.map(countryName) } : prefs;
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
  /** Left out, only the description is read. */
  title?: string;
  location: string | null;
  otherPlaces?: unknown;
  /** The stored `eligibility` column, as it is: the facts read from the description. */
  eligibility?: unknown;
  /** The description itself, when it is stored. */
  jd?: string | null;
}

/** What a description is held against, besides the titles and places. */
export interface Terms {
  /** Where the user lives and can work, and whether they need a visa sponsor. */
  eligibility: EligibilityContext;
  /** What they want to be paid; null when they haven't said. */
  pay: YearlyPay | null;
}

/** Why a description rules a user out, for the run logs. */
export const RULED_OUT_WHY =
  "no visa sponsorship, work limited to countries you can't work in, or pay below your target";

export function termsOf(profile: Profile | null): Terms {
  return { eligibility: eligibilityContext(profile), pay: targetPay(profile) };
}

/**
 * Why the user can't be hired for the job, by the eligibility rules' "blocked": that takes a quote
 * found in the posting and a profile that says where the user lives and can work, so anything less
 * certain gives no reason. In a place the user listed, a limit on remote work changes nothing: "our
 * Bengaluru office, or remote in the US" is still a Bengaluru job. Empty when one of the places the
 * job is open in is open to them.
 */
export function blockedReasons(
  job: Pick<FitCard, "location" | "otherPlaces">,
  facts: EligibilityFacts,
  prefs: MatchingPrefs,
  eligibility: EligibilityContext,
): EligibilityReason[] {
  let first: EligibilityReason[] = [];
  for (const place of placesOf(job)) {
    const listed = locationMatch(place, prefs).preferred;
    const reasons = judgeEligibility(facts, eligibility, place || null).reasons.filter(
      ({ level, kind }) => level === "blocked" && !(listed && kind === "remote"),
    );
    if (reasons.length === 0) return [];
    if (first.length === 0) first = reasons;
  }
  return first;
}

/**
 * True when the job's own description rules the user out:
 *  - it says no visa is sponsored, or asks for a right to work they don't have, where they would
 *    need a sponsor (read by the model when the job was scored, or in the plain words
 *    `refusalFacts` knows, its title's included);
 *  - it limits remote work to countries they can't work in;
 *  - the most it says the job pays is below the least they want (`paysTooLittle`).
 *
 * The first two are `blockedReasons`.
 */
export function ruledOutByDescription(
  job: DescribedJob,
  prefs: MatchingPrefs,
  terms: Terms,
): boolean {
  const read = [
    readEligibilityFacts(job.eligibility),
    refusalFacts(job.jd ?? "", job.title, placesOf(job).join("; ")),
  ].filter((facts) => facts !== null);
  if (read.some((facts) => blockedReasons(job, facts, prefs, terms.eligibility).length > 0)) {
    return true;
  }

  if (!job.jd || !terms.pay) return false;
  const { countries } = placeInfo(job.location ?? "");
  return paysTooLittle(job.jd, terms.pay, countries.length === 1 ? countries[0] : null);
}

/** What is stored of the descriptions at these links, by link: the text, and the facts read from it. */
async function storedDescriptions(
  urls: readonly string[],
): Promise<Map<string, { jd: string | null; eligibility: unknown }>> {
  const found = new Map<string, { jd: string | null; eligibility: unknown }>();
  // In lots: a description is a few kilobytes, and a list can hold thousands of jobs.
  for (let at = 0; at < urls.length; at += LOT) {
    const rows = await db.posting.findMany({
      where: { url: { in: urls.slice(at, at + LOT) } },
      select: { url: true, jd: true, eligibility: true },
    });
    for (const { url, jd, eligibility } of rows) found.set(url, { jd, eligibility });
  }
  return found;
}
const LOT = 500;

/**
 * The links, among these postings, of the jobs whose own description rules this user out: a scan
 * leaves them out instead of adding them to be scored and deleted again.
 */
export async function ruledOutUrls(
  postings: ReadonlyArray<{ url: string; title?: string; location?: string | null }>,
  prefs: MatchingPrefs,
  profile: Profile | null,
): Promise<Set<string>> {
  const stored = await storedDescriptions(postings.map((posting) => posting.url));
  const terms = termsOf(profile);
  return new Set(
    postings
      .filter(({ url, title, location }) =>
        ruledOutByDescription(
          { title, location: location ?? null, ...stored.get(url) },
          prefs,
          terms,
        ),
      )
      .map((posting) => posting.url),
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
  const terms = termsOf(current);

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
  const stored = await storedDescriptions(fitting.flatMap((card) => (card.url ? [card.url] : [])));
  const ruledOut = fitting.filter((card) => {
    const posting = stored.get(card.url ?? "");
    const eligibility = card.eligibility ?? posting?.eligibility;
    return ruledOutByDescription(
      { ...card, title: card.role, eligibility, jd: posting?.jd },
      prefs,
      terms,
    );
  });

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
