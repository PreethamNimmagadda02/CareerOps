/**
 * Settings older versions of the profile asked for and the app no longer does. Nothing used them:
 * they only repeated, in the scoring prompt, what the CV or another setting already says. Stored
 * profiles still hold them, so a profile loses them when it is read and when it is saved.
 *
 * What one of them alone says is kept, in the setting that replaced it:
 *  - GitHub link → the website, printed on the résumé, when there is no other;
 *  - lowest pay → the target salary's text, when there is no target;
 *  - target roles → the job titles the scan looks for, when there are any: one list, not two;
 *  - whether remote work will do, and whether only that will → the list of work setups.
 * The text beside a target salary in numbers goes too: the numbers are the target.
 */
import { setupsOf } from "./work-setups.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const filled = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/** A GitHub address as a link; a bare user name ("ada", "@ada") is given the site. */
function githubLink(github: string): string {
  const text = github.trim();
  return /[./]/.test(text) ? text : `https://github.com/${text.replace(/^@/, "")}`;
}

/** A copy of a stored profile, or of a part of one, without the retired settings. */
export function withoutRetiredSettings<T extends object>(stored: T): T {
  const profile = { ...stored } as Record<string, unknown>;

  if (isRecord(profile.candidate)) {
    const { github, twitter: _twitter, ...rest } = profile.candidate;
    if (filled(github) && !filled(rest.portfolio_url)) rest.portfolio_url = githubLink(github);
    profile.candidate = rest;
  }

  if (isRecord(profile.narrative)) {
    const { superpowers: _superpowers, proof_points: _proofPoints, ...rest } = profile.narrative;
    profile.narrative = rest;
  }

  if (isRecord(profile.target_roles)) {
    const { archetypes: _archetypes, ...rest } = profile.target_roles;
    const wanted = isRecord(profile.matching) ? profile.matching.include_titles : undefined;
    if (Array.isArray(wanted) && wanted.length > 0) rest.primary = [...(wanted as unknown[])];
    profile.target_roles = rest;
  }

  if (isRecord(profile.compensation)) {
    const { minimum, ...rest } = profile.compensation;
    if (typeof rest.min_amount === "number" || typeof rest.max_amount === "number") {
      if (filled(rest.target_range)) rest.target_range = "";
    } else if (filled(minimum) && !filled(rest.target_range)) {
      rest.target_range = minimum;
    }
    profile.compensation = rest;
  }

  if (
    isRecord(profile.matching) &&
    ("remote_ok" in profile.matching || "remote_only" in profile.matching)
  ) {
    const { remote_ok: _remoteOk, remote_only: _remoteOnly, ...rest } = profile.matching;
    profile.matching = { ...rest, work_setups: setupsOf(profile.matching) };
  }

  return profile as T;
}
