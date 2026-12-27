/**
 * The dashboard's search box: which jobs match what was typed. Both sides are folded (`foldText`),
 * so "sao paulo" finds "São Paulo" and "são" finds "Sao Paulo". A job is also found by the other
 * names of its city, which the server sends with the row: this file runs in the browser, where the
 * city table would be too big to load. Pure.
 */
import { foldText, nameKey } from "../../src/lib/geo/fold";
import type { Application } from "./types";

type Searched = Pick<
  Application,
  "company" | "role" | "location" | "notes" | "status" | "cityNames" | "otherPlaces"
>;

/** A test for one job against `search`; a blank search keeps every job. */
export function searchFilter(search: string): (app: Searched) => boolean {
  const wanted = foldText(search);
  if (!wanted) return () => true;
  const wantedName = nameKey(search);
  return (app) =>
    [app.company, app.role, app.location, app.notes, app.status].some((text) =>
      foldText(text ?? "").includes(wanted),
    ) ||
    app.otherPlaces.some(({ place }) => foldText(place).includes(wanted)) ||
    (wantedName !== "" && isCityName(app, wantedName));
}

/**
 * Whether what was typed is, or begins, another name of the job's city. Only its beginning: "Gent"
 * sits inside "Agrigento" and "京都" (Kyoto) inside "東京都" (Tokyo).
 */
function isCityName({ cityNames }: Searched, typed: string): boolean {
  if (!cityNames) return false;
  return (
    cityNames.names.some((name) => nameKey(name).startsWith(typed)) ||
    (cityNames.whole ?? []).some((name) => nameKey(name) === typed)
  );
}
