#!/usr/bin/env node
/**
 * career-ops portals — manage scan targets in Postgres.
 *
 * Portals are GLOBAL (shared by all users).
 *
 * Usage:
 *   npm run portals -- list     [--json] [--disabled]
 *   npm run portals -- count
 *   npm run portals -- add      --name "Acme" --url "https://jobs.ashbyhq.com/acme" [--api URL] [--employer-name "Acme Inc."]
 *   npm run portals -- update   --name "Acme" [--url URL] [--api URL] [--employer-name "Acme Inc."]
 *   npm run portals -- delete   --name "Acme"
 *   npm run portals -- enable   --name "Acme"
 *   npm run portals -- disable  --name "Acme"
 *   npm run portals -- import   scripts/portals.json [--dry-run]
 */
import { readFileSync } from "node:fs";
import { strictArgs, SWITCH, TEXT } from "../lib/args.js";
import { db } from "../lib/db.js";
import { log } from "../lib/logger.js";
import { importPortals, portalCount, portalSeedsFrom } from "../lib/portals-db.js";
import { boardFor } from "../lib/sources/index.js";

// ── helpers ──────────────────────────────────────────────────────────────────

// Each command reads its own options first, and throws at one it doesn't have: without that,
// `import <file> --dryrun` or `delete --name X --dry-run` would write for real.

const FIELDS = { name: TEXT, url: TEXT, api: TEXT, "employer-name": TEXT };

function required(name: string | undefined): string {
  if (!name) {
    log.error("❌ Missing required option --name");
    process.exit(1);
  }
  return name;
}

function detectMethod(careersUrl?: string | null, api?: string | null): string {
  if (api) return "greenhouse-api";
  return boardFor(careersUrl ?? undefined)?.source.id ?? "browser";
}

// ── portal sub-commands (global) ──────────────────────────────────────────────

async function cmdList(argv: string[]): Promise<void> {
  const { values } = strictArgs(argv, { json: SWITCH, disabled: SWITCH });
  const showDisabled = values.disabled;
  const portals = await db.portal.findMany({
    where: showDisabled ? undefined : { enabled: true },
    orderBy: { name: "asc" },
  });
  if (values.json) {
    process.stdout.write(JSON.stringify(portals, null, 2) + "\n");
    return;
  }
  for (const p of portals) {
    const m = detectMethod(p.careersUrl, p.api);
    const flag = p.enabled ? "✓" : "✗";
    const uscis = p.employerName ? `  (USCIS: ${p.employerName})` : "";
    log.info(`${flag} [${p.id}] ${p.name}  [${m}]  ${p.careersUrl ?? p.api ?? "(no url)"}${uscis}`);
  }
  log.info(`\n${portals.length} portal(s)${showDisabled ? "" : " (enabled)"}.`);
}

async function cmdCount(argv: string[]): Promise<void> {
  strictArgs(argv, {});
  const [total, enabled] = await Promise.all([
    portalCount(),
    db.portal.count({ where: { enabled: true } }),
  ]);
  log.info(`${enabled} enabled / ${total} total portals in Postgres.`);
}

async function cmdAdd(argv: string[]): Promise<void> {
  const { values } = strictArgs(argv, FIELDS);
  const name = required(values.name);
  const existing = await db.portal.findFirst({ where: { name } });
  if (existing) {
    log.error(`❌ Portal "${name}" already exists (id=${existing.id}). Use update.`);
    process.exit(1);
  }
  const portal = await db.portal.create({
    data: {
      name,
      careersUrl: values.url ?? null,
      api: values.api ?? null,
      employerName: values["employer-name"] || null,
      enabled: true,
    },
  });
  log.info(
    `✅ Added portal #${portal.id} — ${portal.name}  [${detectMethod(portal.careersUrl, portal.api)}]`,
  );
}

async function cmdUpdate(argv: string[]): Promise<void> {
  const { values } = strictArgs(argv, FIELDS);
  const name = required(values.name);
  const portal = await db.portal.findFirst({ where: { name } });
  if (!portal) {
    log.error(`❌ Portal "${name}" not found.`);
    process.exit(1);
  }
  const fields: Record<string, string | null> = {};
  if (values.url !== undefined) fields.careersUrl = values.url;
  if (values.api !== undefined) fields.api = values.api;
  // An empty value clears the legal name.
  if (values["employer-name"] !== undefined) fields.employerName = values["employer-name"] || null;
  if (Object.keys(fields).length === 0) {
    log.error("❌ Nothing to update. Pass at least one field.");
    process.exit(1);
  }
  await db.portal.update({ where: { id: portal.id }, data: fields });
  log.info(`✅ Updated portal "${name}": ${Object.keys(fields).join(", ")}`);
}

async function cmdDelete(argv: string[]): Promise<void> {
  const name = required(strictArgs(argv, { name: TEXT }).values.name);
  const portal = await db.portal.findFirst({ where: { name } });
  if (!portal) {
    log.error(`❌ Portal "${name}" not found.`);
    process.exit(1);
  }
  await db.portal.delete({ where: { id: portal.id } });
  log.info(`✅ Deleted portal "${name}" (id=${portal.id}).`);
}

async function cmdEnable(argv: string[]): Promise<void> {
  const name = required(strictArgs(argv, { name: TEXT }).values.name);
  const portal = await db.portal.findFirst({ where: { name } });
  if (!portal) {
    log.error(`❌ Portal "${name}" not found.`);
    process.exit(1);
  }
  await db.portal.update({ where: { id: portal.id }, data: { enabled: true } });
  log.info(`✅ Enabled "${name}".`);
}

async function cmdDisable(argv: string[]): Promise<void> {
  const name = required(strictArgs(argv, { name: TEXT }).values.name);
  const portal = await db.portal.findFirst({ where: { name } });
  if (!portal) {
    log.error(`❌ Portal "${name}" not found.`);
    process.exit(1);
  }
  await db.portal.update({ where: { id: portal.id }, data: { enabled: false } });
  log.info(`✅ Disabled "${name}".`);
}

async function cmdImport(argv: string[]): Promise<void> {
  const { values, positionals } = strictArgs(argv, { "dry-run": SWITCH });
  const file = positionals[0];
  if (!file) {
    log.error("❌ Missing the file to import, e.g. import scripts/portals.json [--dry-run]");
    process.exit(1);
  }
  const dryRun = values["dry-run"] ?? false;
  const seeds = portalSeedsFrom(JSON.parse(readFileSync(file, "utf8")) as unknown);
  // Create-only: a company already in the table is left exactly as it is.
  const result = await importPortals(seeds, { dryRun });
  log.info(
    `${result.added.length} to add, ${result.existing.length} already there, ${result.invalid} skipped`,
  );
  for (const name of result.added) log.info(`  + ${name}`);
  log.info(dryRun ? "Dry run: nothing was written." : `✅ Added ${result.added.length} portal(s).`);
}

// ── router ────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const [sub, ...argv] = process.argv.slice(2);
  switch (sub) {
    case "list":
      await cmdList(argv);
      break;
    case "count":
      await cmdCount(argv);
      break;
    case "add":
      await cmdAdd(argv);
      break;
    case "update":
      await cmdUpdate(argv);
      break;
    case "delete":
      await cmdDelete(argv);
      break;
    case "enable":
      await cmdEnable(argv);
      break;
    case "disable":
      await cmdDisable(argv);
      break;
    case "import":
      await cmdImport(argv);
      break;
    default:
      log.error(
        "Usage: npm run portals -- <command> [options]\n\n" +
          "  list     [--json] [--disabled]          list portals (global)\n" +
          "  count                                   total / enabled count\n" +
          "  add      --name X --url U [--api] [--employer-name L]   add a portal (global)\n" +
          "  update   --name X [--url --api --employer-name L]\n" +
          "           --employer-name is the company's legal name in USCIS H-1B data ('' clears it)\n" +
          "  delete   --name X\n" +
          "  enable   --name X\n" +
          "  disable  --name X\n" +
          "  import   <file> [--dry-run]             add the companies in a JSON list that aren't there yet\n" +
          "           existing rows are never changed; --dry-run only reports\n",
      );
      process.exit(sub ? 1 : 0);
  }
  process.exit(0);
}

main().catch((err: unknown) => {
  log.error(`❌ Fatal: ${(err as Error).message}`);
  process.exit(1);
});
