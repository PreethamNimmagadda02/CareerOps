import { NextResponse } from "next/server";

import { countryFromName, countryName } from "../../../../src/lib/geo/countries";
import { listedTitles } from "../../../lib/listed-titles";
import { isListName, searchList, searchSkills } from "../../../lib/options/lists";
import { findOptions, MAX_SHOWN, type Option } from "../../../lib/options/match";
import { findPlaces } from "../../../lib/options/places";
import { readSkillGroup } from "../../../lib/options/skill-headings";
import { avoidOptions, titleOptions } from "../../../lib/options/title-search";
import { findZones } from "../../../lib/options/zones";

export const runtime = "nodejs";

const MAX_QUERY_LENGTH = 100;
const MAX_LIKE = 20;

/**
 * GET /api/options?list=<list>&q=<text>&near=<home>&group=<kinds>&like=<skill>… — what a dropdown on the profile page lists
 *
 * Returns up to 60 options (`Option` in web/lib/options/match.ts), best first; a blank `q` gives
 * the likeliest. `near` is where the user lives, a country or "City, Country": what is in that
 * country comes first. `group` is for "skills": the kinds the group they go in is for
 * (`skillGroupOf` in web/lib/options/skill-headings.ts), whose skills come first. When its heading
 * doesn't say, `like`, once per skill already in it, is what the kinds are taken from.
 *
 * Every list ships with the app, so nothing typed here is sent anywhere: places to look for work in
 * ("places"), to live in ("homes") or where a job was ("workplaces"), job titles ("titles",
 * "avoid"), time zones ("zones"), and those of web/lib/options/lists.ts.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const list = searchParams.get("list") ?? "";
  const text = (searchParams.get("q") ?? "").slice(0, MAX_QUERY_LENGTH);
  const near = homeOf((searchParams.get("near") ?? "").slice(0, MAX_QUERY_LENGTH));
  const group = (searchParams.get("group") ?? "").slice(0, MAX_QUERY_LENGTH);

  const like = searchParams
    .getAll("like")
    .slice(0, MAX_LIKE)
    .map((item) => item.slice(0, MAX_QUERY_LENGTH));

  const options = await find(list, text, near, group, like);
  if (!options) return NextResponse.json({ error: "Unknown list" }, { status: 404 });
  // The browser may keep an answer for a while: the lists change only with a new version of the app.
  return NextResponse.json(options, { headers: { "Cache-Control": "private, max-age=600" } });
}

/** Where a job was, when it was nowhere. */
const REMOTE: Option = { value: "Remote", also: "WFH|Work from home|Anywhere|Home" };

/** The country `near` names, by itself or after its last comma; "" for none. */
function homeOf(near: string): string {
  const code = countryFromName(near) ?? countryFromName(near.split(",").at(-1) ?? "");
  return code ? countryName(code) : "";
}

async function find(
  list: string,
  text: string,
  near: string,
  group: string,
  like: readonly string[],
): Promise<Option[] | null> {
  if (list === "places" || list === "homes") {
    return findPlaces(text, { near, homes: list === "homes" });
  }
  if (list === "workplaces") {
    const remote = findOptions([REMOTE], text).map(({ value }) => ({ value }));
    return [...remote, ...findPlaces(text, { near, homes: true })].slice(0, MAX_SHOWN);
  }
  if (list === "titles") return titleOptions(text, await listedTitles());
  if (list === "avoid") return avoidOptions(text, await listedTitles());
  if (list === "zones") return findZones(text, near);
  if (list === "skills") return searchSkills(text, readSkillGroup(group), like);
  if (!isListName(list)) return null;
  const found = searchList(list, text, near);
  // Schools employ people too.
  return list === "companies" && text.trim() !== ""
    ? [...found, ...searchList("schools", text, near)].slice(0, MAX_SHOWN)
    : found;
}
