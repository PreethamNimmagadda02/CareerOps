#!/usr/bin/env node
/**
 * career-ops tracker — persist applications to Postgres and reports to MinIO.
 *
 * This is the interactive counterpart to the automated `evaluate` CLI. The agent
 * (or a human) calls it instead of editing `data/applications.md` or writing files
 * into `reports/`. Applications live in Postgres; report markdown lives in MinIO.
 *
 * Usage:
 *   career-ops-tracker list [--json]
 *   career-ops-tracker add    --company "Acme" --role "AI PM" [--score 4.5 --status Evaluated --pdf ❌ --report "" --date YYYY-MM-DD]
 *   career-ops-tracker update --id <uuid> [--score 4.5/5 --status Applied --report "012-acme-….md" --pdf ✅ --role "..." --company "..."]
 *   career-ops-tracker save   --company "Acme" --role "AI PM" --url "https://..." [--score 4.5 --status Evaluated --pdf ❌ --provider "manual"] [--file /tmp/eval.md]
 *
 * `save` is the one-shot post-evaluation command: it uploads the report to
 * MinIO (with the canonical header) AND inserts the application row in Postgres,
 * linking the two. If `--file` is omitted it reads the evaluation body from stdin.
 */
import { readFileSync } from "node:fs";
import { AppStatus } from "@prisma/client";

import { Args } from "../lib/args.js";
import { log } from "../lib/logger.js";
import {
  addApplication,
  getApplications,
  nextReportNumber,
  patchApplication,
  writeReport,
} from "../lib/tracker.js";
import { reportObjectUrl } from "../lib/minio.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { today } from "../lib/text.js";

const MINIO_BUCKET = process.env.MINIO_BUCKET;

function required(args: Args, name: string): string {
  const value = args.get(name);
  if (!value) {
    log.error(`❌ Missing required option ${name}`);
    process.exit(1);
  }
  return value;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function cmdList(args: Args, userId: string): Promise<void> {
  const apps = await getApplications(userId);
  if (args.has("--json")) {
    process.stdout.write(JSON.stringify(apps, null, 2) + "\n");
    return;
  }
  log.info("# | Date | Company | Role | Score | Status | PDF | Report");
  for (const a of apps) {
    log.info(
      [a.num, a.date, a.company, a.role, a.score, a.status, a.pdf, a.reportName].join(" | "),
    );
  }
  log.info(`\n${apps.length} application(s) in Postgres.`);
}

async function cmdAdd(args: Args, userId: string): Promise<void> {
  const row = await addApplication({
    userId,
    company: required(args, "--company"),
    role: required(args, "--role"),
    score: args.get("--score"),
    status: args.get("--status") as AppStatus | undefined,
    pdf: args.get("--pdf"),
    reportName: args.get("--report"),
    date: args.get("--date"),
  });
  log.info(`✅ Added application #${row.num} — ${row.company} — ${row.role} (${row.status})`);
}

async function cmdUpdate(args: Args, userId: string): Promise<void> {
  const id = args.get("--id");
  if (!id) {
    log.error("❌ --id is required (the application's UUID)");
    process.exit(1);
  }
  const fields: Parameters<typeof patchApplication>[2] = {};
  for (const key of ["company", "role", "score", "pdf"] as const) {
    const v = args.get(`--${key}`);
    if (v !== undefined) fields[key] = v;
  }
  const statusVal = args.get("--status");
  if (statusVal !== undefined) fields.status = statusVal as AppStatus;
  // The `--report` flag writes to the `reportName` column (MinIO object name).
  const reportVal = args.get("--report");
  if (reportVal !== undefined) fields.reportName = reportVal;
  if (Object.keys(fields).length === 0) {
    log.error("❌ Nothing to update. Pass at least one field (e.g. --status Applied).");
    process.exit(1);
  }
  const ok = await patchApplication(id, userId, fields);
  if (ok) log.info(`✅ Updated application #${id}: ${Object.keys(fields).join(", ")}`);
  else {
    log.error(`❌ Could not update application #${id} (not found?).`);
    process.exit(1);
  }
}

async function cmdSave(args: Args, userId: string): Promise<void> {
  const company = required(args, "--company");
  const role = required(args, "--role");
  const url = required(args, "--url");
  const provider = args.string("--provider", "manual");
  const score = args.get("--score") ?? "N/A";
  const status = args.get("--status") ?? AppStatus.Evaluated;
  const pdf = args.get("--pdf") ?? "❌";
  const date = args.get("--date") ?? today();

  const file = args.get("--file");
  const evaluation = file ? readFileSync(file, "utf8") : await readStdin();
  if (!evaluation.trim()) {
    log.error("❌ Empty evaluation body. Pass --file <md> or pipe markdown via stdin.");
    process.exit(1);
  }

  // Only allocate from the counter when no explicit number is given —
  // nextReportNumber now increments the per-user counter as a side effect, so
  // calling it just to supply a default would burn a sequence number.
  const reportNum = args.has("--report-num")
    ? args.number("--report-num", 0)
    : await nextReportNumber(userId);

  const filename = await writeReport({
    userId,
    num: reportNum,
    company,
    role,
    url,
    evaluation,
    providerLabel: provider,
  });
  log.info(
    `☁️  Report uploaded → MinIO / ${MINIO_BUCKET ?? "careerops"}/Reports/${userId}/${filename}`,
  );

  const padded = String(reportNum).padStart(3, "0");
  // `report` mirrors the MinIO object name; `reportUrl` is its resolvable URL.
  const reportUrl = reportObjectUrl(userId, filename);
  const scoreStr = score === "N/A" ? "N/A" : score.includes("/") ? score : `${score}/5`;

  const row = await addApplication({
    userId,
    company,
    role,
    score: scoreStr,
    status: status as AppStatus,
    pdf,
    reportName: filename,
    reportUrl,
    date,
  });
  log.info(
    `✅ Application #${row.num} saved to Postgres — score=${scoreStr} status=${status} report=${padded}`,
  );
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const sub = argv[0];
  const args = new Args(argv.slice(1));
  const userId = await resolveOwnerUserId();

  switch (sub) {
    case "list":
      await cmdList(args, userId);
      break;
    case "add":
      await cmdAdd(args, userId);
      break;
    case "update":
      await cmdUpdate(args, userId);
      break;
    case "save":
      await cmdSave(args, userId);
      break;
    default:
      log.error(
        "Usage: career-ops-tracker <list|add|update|save> [options]\n" +
          "  list   [--json]\n" +
          "  add    --company X --role Y [--score --status --pdf --report --date]\n" +
          "  update --id <uuid> [--score --status --pdf --report --role --company]\n" +
          "  save   --company X --role Y --url U [--score --status --pdf --provider --file] (body via --file or stdin)",
      );
      process.exit(sub ? 1 : 0);
  }
  process.exit(0);
}

main().catch((err: unknown) => {
  log.error(`❌ Fatal: ${(err as Error).message}`);
  process.exit(1);
});
