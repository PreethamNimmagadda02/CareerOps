#!/usr/bin/env node
/**
 * The chooser check: does the chooser (src/lib/job-fit.ts) put the jobs the AI scores highest into
 * the chosen set? It decides whether scoring may be cut to the chosen jobs. What it is held to,
 * and how to run it: openwiki/testing/chooser-check.md.
 *
 * Usage:
 *   npm run check:chooser -- --stored [--no-read] [--yes]
 *       A first look, on the database DATABASE_URL names: for each user with a CV, the jobs that
 *       already have a score. Reads the job facts of their postings that have none (one short AI
 *       call each; --no-read skips that). Writes nothing to anyone's list.
 *   npm run check:chooser -- --people scripts/check-people [--yes]
 *       The check itself, on a database whose name ends in _test: makes each person in the folder
 *       a user, matches them against the postings, keeps 200 jobs, scores every one, reads the
 *       missing facts, runs the chooser and measures it.
 *
 * It says which AI service it would call and how often, and calls it only with --yes. Without
 * --yes, and with nothing left to ask, it measures what is stored and asks nothing.
 * It ends with 0 when the check passed, 1 when it failed, 2 when there was too little to tell
 * (or nothing was asked), and 3 when it could not run.
 */
import "dotenv/config";

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { strictArgs, SWITCH, TEXT } from "../src/lib/args.js";
import {
  type CheckedPerson,
  exitCodeOf,
  formatReport,
  measure,
  pickAtRandom,
  verdict,
} from "../src/lib/chooser-check.js";
import { type CV, getCV, putCV } from "../src/lib/cv-store.js";
import { closeDb, db } from "../src/lib/db.js";
import { evaluatePending, resolveEvaluateProvider } from "../src/lib/evaluate-run.js";
import { readFactsFor } from "../src/lib/facts-run.js";
import { refitJobs } from "../src/lib/fit-store.js";
import { candidateFrom, chosen, type Fit, type FitLabel, fitOf } from "../src/lib/job-fit.js";
import { log } from "../src/lib/logger.js";
import { getPostingFacts, type PostingToRead } from "../src/lib/postings.js";
import { getProfile, type Profile, putProfile } from "../src/lib/profile-store.js";
import {
  validateCandidateReadiness,
  validateMatchingReadiness,
  wantedTitles,
} from "../src/lib/profile-validation.js";
import { matchNewPostingsForUser } from "../src/lib/user-match.js";

/** The lines a job counts as strong at. The verdict goes by the first. */
const LINES = [4.0, 4.2] as const;
/** How many of a person's matched jobs are scored. */
const LIST_SIZE = 200;
/** The same jobs are kept every time the check is run. */
const SEED = 20270101;
/** The fewest jobs a list needs for the check to count (`verdict` holds it to the same). */
const FEWEST_JOBS = 100;
/** The fields of people who build software or work with its data. */
const TECH = ["software", "data-ai", "hardware"] as const;

/** Stops the run with a message for the person who started it. */
class Refused extends Error {}

// ─── Reading job facts ────────────────────────────────────────────────────────

/** The postings behind `urls` that have a description and no facts yet. */
async function postingsToRead(urls: readonly string[]): Promise<PostingToRead[]> {
  const known = await getPostingFacts(urls);
  const without = urls.filter((url) => known.get(url)?.facts === null);
  const rows = await db.posting.findMany({
    where: { url: { in: without }, jd: { not: null } },
    select: { url: true, company: true, title: true, location: true, jd: true },
  });
  return rows.flatMap(({ jd, location, ...rest }) =>
    jd === null ? [] : [{ ...rest, location: location ?? "", jd }],
  );
}

/** Reads the facts of `postings`, and says how that went. */
async function readFacts(postings: readonly PostingToRead[]): Promise<void> {
  if (postings.length === 0) return;
  const run = await readFactsFor([...postings]);
  log.info(`🧾 Job facts: ${run.read} read, ${run.failed} failed.`);
  if (run.stopped) throw new Refused("The AI service stopped answering. Run this again to go on.");
}

// ─── Saying what was found ────────────────────────────────────────────────────

/** Prints both reports and the verdict, and gives the code to end with. */
function conclude(people: readonly CheckedPerson[]): 0 | 1 | 2 {
  const [first, ...others] = LINES.map((line) => measure(people, line));
  if (first === undefined) return 2;
  for (const report of [first, ...others]) {
    log.info("");
    for (const line of formatReport(report)) log.info(line);
  }
  const result = verdict(first);
  log.info("");
  if (!result.counts) log.warn("⚠️  The check does not count: there was too little to tell.");
  else if (result.passed) log.info("✅ The check passed.");
  else log.error("❌ The check failed.");
  for (const reason of result.why) log.info(`   • ${reason}`);
  return exitCodeOf(result);
}

/** What the AI would be asked, and by whom. True when the run may go on. */
function mayCall(calls: { scores: number; facts: number }, yes: boolean): boolean {
  if (calls.scores + calls.facts === 0) return true;
  const ai = resolveEvaluateProvider();
  for (const line of ai.missingKeyWarning ?? []) log.warn(line);
  log.info(
    `🤖 This would ask ${ai.providerLabel}: about ${calls.scores} score(s) and ` +
      `${calls.facts} short call(s) for job facts.`,
  );
  if (yes) return true;
  log.info("   Nothing was asked. Add --yes to go on.");
  return false;
}

// ─── A first look: what is already stored ─────────────────────────────────────

async function checkStored(read: boolean, yes: boolean): Promise<0 | 1 | 2> {
  const users = await db.userCv.findMany({ select: { userId: true }, orderBy: { userId: "asc" } });
  const lists = await Promise.all(
    users.map(async ({ userId }) => ({
      userId,
      rows: await db.application.findMany({
        // A hand-added job is always chosen: it says nothing about the chooser.
        where: { userId, scoreNumeric: { not: null }, url: { not: null }, manual: false },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { url: true, role: true, scoreNumeric: true },
      }),
    })),
  );
  const urls = [...new Set(lists.flatMap(({ rows }) => rows.map((row) => row.url ?? "")))];
  log.info(
    `📋 ${lists.length} user(s) with a CV, ${urls.length} scored job(s) with a posting link.`,
  );

  if (read) {
    const toRead = await postingsToRead(urls);
    if (!mayCall({ scores: 0, facts: toRead.length }, yes)) return 2;
    await readFacts(toRead);
  }

  const known = await getPostingFacts(urls);
  const withFacts = urls.filter((url) => known.get(url)?.facts).length;
  log.info(`🧾 ${withFacts} of ${urls.length} jobs have facts.`);

  const people: CheckedPerson[] = [];
  for (const [i, { userId, rows }] of lists.entries()) {
    const [profile, cv] = await Promise.all([getProfile(userId), getCV(userId)]);
    if (!cv || rows.length === 0) continue;
    const candidate = candidateFrom(cv, new Date(), profile ? wantedTitles(profile) : []);
    const jobs = rows.map((row) => {
      const stored = known.get(row.url ?? "");
      const fit = stored
        ? fitOf({ title: row.role, facts: stored.facts, minYears: stored.minYears }, candidate)
        : null;
      return { score: row.scoreNumeric ?? 0, fit, manual: false, unreadable: false };
    });
    const picked = chosen(jobs);
    people.push({
      // Never an address or a name: this is printed.
      name: `User ${i + 1}`,
      software: TECH.some((field) => candidate.fields.has(field)),
      jobs: jobs.map((job) => ({ score: job.score, fit: job.fit, chosen: picked.has(job) })),
    });
  }
  return conclude(people);
}

// ─── The check itself: made-up people ─────────────────────────────────────────

interface PersonFile {
  name: string;
  software: boolean;
  profile: Profile;
  cv: CV;
}

function loadPeople(dir: string): Array<PersonFile & { slug: string }> {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort();
  if (files.length === 0) throw new Refused(`No person files (*.json) in ${dir}.`);
  return files.map((file) => {
    const person = JSON.parse(readFileSync(join(dir, file), "utf8")) as PersonFile;
    const missing = [
      ...validateCandidateReadiness(person.profile, person.cv).missing,
      ...validateMatchingReadiness(person.profile).missing,
    ];
    if (missing.length > 0) throw new Refused(`${file} is not ready: ${missing.join("; ")}.`);
    return { ...person, slug: basename(file, ".json") };
  });
}

/** The name of the database `DATABASE_URL` points at, or "" when it can't be told. */
function databaseName(): string {
  try {
    return new URL(process.env.DATABASE_URL ?? "").pathname.replace(/^\//, "");
  } catch {
    return "";
  }
}

/**
 * The person's user, with their profile, CV and a list of up to `LIST_SIZE` matched jobs. The
 * list is made once: a run that is started again goes on with the one it has, so no job is scored
 * twice. A user left without a list by a run that stopped early gets one now.
 */
async function userFor(person: PersonFile & { slug: string }): Promise<string> {
  const email = `check-${person.slug}@check.invalid`;
  const user =
    (await db.user.findUnique({ where: { email }, select: { id: true } })) ??
    (await db.user.create({
      data: { email, name: `check: ${person.name}` },
      select: { id: true },
    }));
  if ((await db.application.count({ where: { userId: user.id } })) > 0) return user.id;

  await putProfile(user.id, person.profile);
  await putCV(user.id, person.cv);
  const match = await matchNewPostingsForUser(user.id);
  if (match.status !== "ok") throw new Refused(`${person.name} could not be matched.`);

  const listed = await db.application.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const kept = pickAtRandom(listed, LIST_SIZE, SEED).map(({ id }) => id);
  await db.application.deleteMany({ where: { userId: user.id, id: { notIn: kept } } });
  return user.id;
}

async function checkPeople(dir: string, yes: boolean): Promise<0 | 1 | 2> {
  const database = databaseName();
  if (!database.endsWith("_test")) {
    throw new Refused(
      `--people makes users and scores their jobs, so it runs only on a database whose name ` +
        `ends in _test. This one is "${database}".`,
    );
  }
  const people = loadPeople(dir);

  // First everything that needs no AI, so a list that is too short costs nothing.
  const users: Array<{ person: PersonFile; userId: string; urls: string[] }> = [];
  let toScore = 0;
  let short = 0;
  for (const person of people) {
    const userId = await userFor(person);
    const rows = await db.application.findMany({
      where: { userId },
      select: { url: true, scoreNumeric: true, jdError: true },
    });
    const pending = rows.filter((row) => row.scoreNumeric === null && row.jdError === null).length;
    toScore += pending;
    if (rows.length < FEWEST_JOBS) short += 1;
    log.info(`👤 ${person.name}: ${rows.length} job(s) on the list, ${pending} still to score.`);
    users.push({ person, userId, urls: rows.flatMap((row) => (row.url ? [row.url] : [])) });
  }
  if (short > 0) {
    log.warn(
      `⚠️  ${short} list(s) have fewer than ${FEWEST_JOBS} jobs, so the check could not count. ` +
        "Nothing was scored. Widen those people's job preferences, or copy more postings in.",
    );
    return 2;
  }
  // A description read while scoring gets its facts read too, so this is the fewest calls.
  const facts = (await postingsToRead([...new Set(users.flatMap(({ urls }) => urls))])).length;
  if (!mayCall({ scores: toScore, facts }, yes)) return 2;

  const checked: CheckedPerson[] = [];
  for (const { person, userId, urls } of users) {
    log.info(`\n── ${person.name} ──`);
    // The AI is asked only with --yes. Without it the run got this far because nothing was
    // counted as left to ask, and the steps that ask are left out all the same: a scoring run
    // would still score a job whose page once failed, when its posting has a description now.
    if (yes) {
      // A job whose page couldn't be read is tried once: the count above leaves it out.
      const run = await evaluatePending(userId, { limit: LIST_SIZE, skipUnreadable: true });
      if (run.status === "not_ready") {
        throw new Refused(`${person.name} is not ready to be scored.`);
      }
      await readFacts(await postingsToRead(urls));
    }
    await refitJobs(userId);

    const rows = await db.application.findMany({
      where: { userId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { scoreNumeric: true, fit: true, fitReason: true, fitOrder: true, chosen: true },
    });
    const scored = rows.filter((row) => row.scoreNumeric !== null);
    if (scored.length < rows.length) {
      log.warn(
        `⚠️  ${rows.length - scored.length} of ${person.name}'s ${rows.length} jobs have no ` +
          "score (their page couldn't be read, or the call failed) and are left out.",
      );
    }
    checked.push({
      name: person.name,
      software: person.software,
      jobs: scored.map((row) => ({
        score: row.scoreNumeric ?? 0,
        fit: storedFit(row),
        chosen: row.chosen,
      })),
    });
  }
  return conclude(checked);
}

/** A row's stored fit, or null when it has none. */
function storedFit(row: {
  fit: string | null;
  fitReason: string | null;
  fitOrder: number | null;
}): Fit | null {
  if (row.fit === null || row.fitOrder === null) return null;
  return { label: row.fit as FitLabel, reason: row.fitReason, order: row.fitOrder };
}

// ─── Entry ────────────────────────────────────────────────────────────────────

async function main(): Promise<0 | 1 | 2> {
  const { values } = strictArgs(process.argv.slice(2), {
    stored: SWITCH,
    "no-read": SWITCH,
    people: TEXT,
    yes: SWITCH,
  });
  const stored = values.stored === true;
  const people = typeof values.people === "string" ? values.people : null;
  if (stored === (people !== null)) {
    throw new Refused("Give one of --stored and --people <folder>. See the top of this file.");
  }
  if (people !== null && values["no-read"] === true) {
    throw new Refused("--no-read goes with --stored: the check itself needs every job's facts.");
  }
  return people === null
    ? checkStored(values["no-read"] !== true, values.yes === true)
    : checkPeople(people, values.yes === true);
}

main()
  .then(async (code) => {
    // Release DB connections so the process exits now (see closeDb).
    await closeDb();
    process.exitCode = code;
  })
  .catch(async (err: unknown) => {
    log.error(`❌ ${err instanceof Refused ? "" : "Fatal: "}${(err as Error).message}`);
    await closeDb().catch(() => undefined);
    process.exit(3);
  });
