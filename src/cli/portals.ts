#!/usr/bin/env node
/**
 * career-ops portals — manage scan targets in Postgres.
 *
 * Portals are GLOBAL (shared by all users).
 *
 * Usage:
 *   career-ops-portals list     [--json] [--disabled]
 *   career-ops-portals count
 *   career-ops-portals add      --name "Acme" --url "https://jobs.ashbyhq.com/acme" [--api URL] [--employer-name "Acme Inc."]
 *   career-ops-portals update   --name "Acme" [--url URL] [--api URL] [--employer-name "Acme Inc."]
 *   career-ops-portals delete   --name "Acme"
 *   career-ops-portals enable   --name "Acme"
 *   career-ops-portals disable  --name "Acme"
 *   career-ops-portals import   scripts/portals.json [--dry-run]
 */
import { readFileSync } from "node:fs";
import { Args } from "../lib/args.js";
import { db } from "../lib/db.js";
import { log } from "../lib/logger.js";
import { importPortals, portalCount, portalSeedsFrom } from "../lib/portals-db.js";
import { boardFor } from "../lib/sources/index.js";

// ── helpers ──────────────────────────────────────────────────────────────────

/** The options each command knows: `values` take one, `switches` don't. */
const OPTIONS: Readonly<
  Record<string, { readonly values: readonly string[]; readonly switches: readonly string[] }>
> = {
  list: { values: [], switches: ["--json", "--disabled"] },
  count: { values: [], switches: [] },
  add: { values: ["--name", "--url", "--api", "--employer-name"], switches: [] },
  update: { values: ["--name", "--url", "--api", "--employer-name"], switches: [] },
  delete: { values: ["--name"], switches: [] },
  enable: { values: ["--name"], switches: [] },
  disable: { values: ["--name"], switches: [] },
  import: { values: [], switches: ["--dry-run"] },
};

/**
 * Throws, in plain words, at the first argument that starts with a dash but isn't an option of the
 * command. Without this, `import <file> --dryrun` or `delete --name X --dry-run` would write for
 * real. An unknown command is left to the usage text.
 */
function refuseUnknownFlags(command: string, args: Args): void {
  const options = Object.hasOwn(OPTIONS, command) ? OPTIONS[command] : undefined;
  if (options === undefined) return;
  const known = [...options.values, ...options.switches];
  const [unknown] = args.unknownFlags(known);
  if (unknown === undefined) return;
  const equals = unknown.indexOf("=");
  const flag = equals === -1 ? unknown : unknown.slice(0, equals);
  if (equals !== -1 && options.values.includes(flag)) {
    const value = unknown.slice(equals + 1);
    throw new Error(`Write "${flag} ${value}", with a space, not "${unknown}". Nothing was done.`);
  }
  if (equals !== -1 && options.switches.includes(flag)) {
    throw new Error(`"${flag}" takes no value: write just "${flag}". Nothing was done.`);
  }
  const list = known.length === 0 ? "It has none." : `Its options: ${known.join(", ")}.`;
  throw new Error(`"${unknown}" isn't an option of "${command}". ${list} Nothing was done.`);
}

function required(args: Args, name: string): string {
  const v = args.get(name);
  if (!v) {
    log.error(`❌ Missing required option ${name}`);
    process.exit(1);
  }
  return v;
}

function detectMethod(careersUrl?: string | null, api?: string | null): string {
  if (api) return "greenhouse-api";
  return boardFor(careersUrl ?? undefined)?.source.id ?? "browser";
}

// ── portal sub-commands (global) ──────────────────────────────────────────────

async function cmdList(args: Args): Promise<void> {
  const showDisabled = args.has("--disabled");
  const portals = await db.portal.findMany({
    where: showDisabled ? undefined : { enabled: true },
    orderBy: { name: "asc" },
  });
  if (args.has("--json")) {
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

async function cmdCount(): Promise<void> {
  const [total, enabled] = await Promise.all([
    portalCount(),
    db.portal.count({ where: { enabled: true } }),
  ]);
  log.info(`${enabled} enabled / ${total} total portals in Postgres.`);
}

async function cmdAdd(args: Args): Promise<void> {
  const name = required(args, "--name");
  const existing = await db.portal.findFirst({ where: { name } });
  if (existing) {
    log.error(`❌ Portal "${name}" already exists (id=${existing.id}). Use update.`);
    process.exit(1);
  }
  const portal = await db.portal.create({
    data: {
      name,
      careersUrl: args.get("--url") ?? null,
      api: args.get("--api") ?? null,
      employerName: args.get("--employer-name") || null,
      enabled: true,
    },
  });
  log.info(
    `✅ Added portal #${portal.id} — ${portal.name}  [${detectMethod(portal.careersUrl, portal.api)}]`,
  );
}

async function cmdUpdate(args: Args): Promise<void> {
  const name = required(args, "--name");
  const portal = await db.portal.findFirst({ where: { name } });
  if (!portal) {
    log.error(`❌ Portal "${name}" not found.`);
    process.exit(1);
  }
  const fields: Record<string, string | null> = {};
  if (args.get("--url") !== undefined) fields.careersUrl = args.get("--url") ?? null;
  if (args.get("--api") !== undefined) fields.api = args.get("--api") ?? null;
  // An empty value clears the legal name.
  if (args.get("--employer-name") !== undefined) {
    fields.employerName = args.get("--employer-name") || null;
  }
  if (Object.keys(fields).length === 0) {
    log.error("❌ Nothing to update. Pass at least one field.");
    process.exit(1);
  }
  await db.portal.update({ where: { id: portal.id }, data: fields });
  log.info(`✅ Updated portal "${name}": ${Object.keys(fields).join(", ")}`);
}

async function cmdDelete(args: Args): Promise<void> {
  const name = required(args, "--name");
  const portal = await db.portal.findFirst({ where: { name } });
  if (!portal) {
    log.error(`❌ Portal "${name}" not found.`);
    process.exit(1);
  }
  await db.portal.delete({ where: { id: portal.id } });
  log.info(`✅ Deleted portal "${name}" (id=${portal.id}).`);
}

async function cmdEnable(args: Args): Promise<void> {
  const name = required(args, "--name");
  const portal = await db.portal.findFirst({ where: { name } });
  if (!portal) {
    log.error(`❌ Portal "${name}" not found.`);
    process.exit(1);
  }
  await db.portal.update({ where: { id: portal.id }, data: { enabled: true } });
  log.info(`✅ Enabled "${name}".`);
}

async function cmdDisable(args: Args): Promise<void> {
  const name = required(args, "--name");
  const portal = await db.portal.findFirst({ where: { name } });
  if (!portal) {
    log.error(`❌ Portal "${name}" not found.`);
    process.exit(1);
  }
  await db.portal.update({ where: { id: portal.id }, data: { enabled: false } });
  log.info(`✅ Disabled "${name}".`);
}

async function cmdImport(args: Args): Promise<void> {
  const file = args.positionals()[0];
  if (!file) {
    log.error("❌ Missing the file to import, e.g. import scripts/portals.json [--dry-run]");
    process.exit(1);
  }
  const dryRun = args.has("--dry-run");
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
  const argv = process.argv.slice(2);
  const sub = argv[0];
  const args = new Args(argv.slice(1));
  refuseUnknownFlags(sub ?? "", args);

  switch (sub) {
    case "list":
      await cmdList(args);
      break;
    case "count":
      await cmdCount();
      break;
    case "add":
      await cmdAdd(args);
      break;
    case "update":
      await cmdUpdate(args);
      break;
    case "delete":
      await cmdDelete(args);
      break;
    case "enable":
      await cmdEnable(args);
      break;
    case "disable":
      await cmdDisable(args);
      break;
    case "import":
      await cmdImport(args);
      break;
    default:
      log.error(
        "Usage: career-ops-portals <command> [options]\n\n" +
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
