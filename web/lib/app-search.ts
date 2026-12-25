/**
 * The dashboard's search box: which jobs match what was typed. Both sides are folded (`foldText`),
 * so "sao paulo" finds "São Paulo" and "são" finds "Sao Paulo". Pure.
 */
import { foldText } from "../../src/lib/geo/fold";
import type { Application } from "./types";

type Searched = Pick<Application, "company" | "role" | "location" | "notes" | "status">;

/** A test for one job against `search`; a blank search keeps every job. */
export function searchFilter(search: string): (app: Searched) => boolean {
  const wanted = foldText(search);
  if (!wanted) return () => true;
  return (app) =>
    [app.company, app.role, app.location, app.notes, app.status].some((text) =>
      foldText(text ?? "").includes(wanted),
    );
}
