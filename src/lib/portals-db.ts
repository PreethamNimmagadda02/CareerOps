/**
 * Postgres-backed portal configuration.
 *
 * Postgres (the `Portal` table) is the single source of truth for scan
 * targets. Use `npm run portals` (the `career-ops-portals` CLI) to add,
 * update, delete, enable, or disable portals.
 */
import type { Company } from "../types.js";
import { db } from "./db.js";

/** Map a Portal DB row to the in-memory `Company` shape the scanner expects. */
function rowToCompany(p: {
  name: string;
  careersUrl: string | null;
  api: string | null;
  enabled: boolean;
}): Company {
  const c: Company = { name: p.name, enabled: p.enabled ? "true" : "false" };
  if (p.careersUrl) c.careers_url = p.careersUrl;
  if (p.api) c.api = p.api;
  return c;
}

/**
 * Load just the global portal set (no user needed). Used by the shared scan,
 * which scans every portal once for all users rather than per-user.
 */
export async function loadPortals(): Promise<Company[]> {
  const portals = await db.portal.findMany({ orderBy: { id: "asc" } });
  return portals.map(rowToCompany);
}

/** Total number of portals in Postgres (global). */
export async function portalCount(): Promise<number> {
  return db.portal.count();
}

/** One company in a shared list, as `npm run portals -- import` reads it. */
export interface PortalSeed {
  name: string;
  careersUrl: string | null;
  api: string | null;
}

/** What one import did (or, on a dry run, would do). */
export interface PortalImport {
  added: string[];
  existing: string[];
  invalid: number;
}

/** A company's name as compared: trimmed, and not case-sensitive. */
function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Text, trimmed, or null when it's anything else or blank. */
function textOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text === "" ? null : text;
}

/**
 * The entries of a parsed JSON file. Only a list is accepted. Anything in an entry that isn't text
 * reads as missing (a missing name is ""), so importPortals skips and counts the entry.
 */
export function portalSeedsFrom(data: unknown): PortalSeed[] {
  if (!Array.isArray(data)) throw new Error("expected a list of { name, careersUrl, api } entries");
  return data.map((entry: unknown) => {
    const e = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>) : {};
    return {
      name: textOrNull(e.name) ?? "",
      careersUrl: textOrNull(e.careersUrl),
      api: textOrNull(e.api),
    };
  });
}

/**
 * Creates the portals whose name (trimmed, compared case-insensitively) isn't in the table yet.
 * Never updates, enables or deletes a row. A name repeated in the input counts once: the first
 * wins. An entry without a name or careersUrl is skipped and counted. dryRun reports only.
 */
export async function importPortals(
  rows: readonly PortalSeed[],
  opts: { dryRun?: boolean } = {},
): Promise<PortalImport> {
  const known = new Set(
    (await db.portal.findMany({ select: { name: true } })).map((p) => nameKey(p.name)),
  );
  const seen = new Set<string>();
  const result: PortalImport = { added: [], existing: [], invalid: 0 };
  const data: { name: string; careersUrl: string; api: string | null; enabled: true }[] = [];
  for (const row of rows) {
    const name = row.name.trim();
    const careersUrl = row.careersUrl?.trim() ?? "";
    if (name === "" || careersUrl === "") {
      result.invalid += 1;
      continue;
    }
    const key = nameKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    if (known.has(key)) {
      result.existing.push(name);
      continue;
    }
    result.added.push(name);
    data.push({ name, careersUrl, api: row.api?.trim() || null, enabled: true });
  }
  if (!opts.dryRun && data.length > 0) {
    // skipDuplicates covers a row another import creates between the read above and this write.
    await db.portal.createMany({ data, skipDuplicates: true });
  }
  return result;
}
