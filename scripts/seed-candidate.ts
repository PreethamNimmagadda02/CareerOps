/**
 * scripts/seed-candidate.ts
 *
 * Load the owner's CV and profile from files instead of filling them in on the dashboard:
 *   UserCv      ← from cv.md
 *   UserProfile ← from config/profile.yml
 *
 * It replaces what they have saved. A file that isn't there leaves its record alone.
 *
 * Usage:
 *   npm run candidate:seed       # save both
 *   npm run candidate:seed:dry   # print what would be written, no writes
 */

import * as fs from "fs";
import * as path from "path";
import * as url from "url";

import "dotenv/config";

import { closeDb } from "../src/lib/db.js";
import { putProfile, type Profile } from "../src/lib/profile-store.js";
import { putCV, type CV } from "../src/lib/cv-store.js";
import { resolveOwnerUserId } from "../src/lib/owner.js";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DRY = process.argv.includes("--dry");

function log(msg: string) {
  console.log(`[candidate:seed] ${msg}`);
}

// ─── 1. Seed profile from profile.yml ────────────────────────────────────────

async function seedProfile(userId: string) {
  const ymlPath = path.join(ROOT, "config", "profile.yml");
  if (!fs.existsSync(ymlPath)) {
    log("config/profile.yml not found — skipping profile seed.");
    return;
  }

  let profile: Profile;
  try {
    const { default: yaml } = await import("js-yaml").catch(() => ({ default: null }));
    if (yaml) {
      profile = yaml.load(fs.readFileSync(ymlPath, "utf-8")) as Profile;
    } else {
      profile = buildProfileFromYml(fs.readFileSync(ymlPath, "utf-8"));
    }
  } catch {
    profile = buildProfileFromYml(fs.readFileSync(ymlPath, "utf-8"));
  }

  if (DRY) {
    log(`DRY: would save this profile (userId=${userId}) —`);
    console.log(JSON.stringify(profile, null, 2));
    return;
  }

  await putProfile(userId, profile);
  log(`Profile saved (userId=${userId}).`);
}

function buildProfileFromYml(raw: string): Profile {
  const lines = raw.split("\n");
  function val(key: string): string {
    const line = lines.find((l) => l.trimStart().startsWith(`${key}:`));
    if (!line) return "";
    return line.split(":").slice(1).join(":").trim().replace(/^"|"$/g, "");
  }
  function listAfter(key: string): string[] {
    const start = lines.findIndex((l) => l.trimStart().startsWith(`${key}:`));
    if (start === -1) return [];
    const result: string[] = [];
    for (let i = start + 1; i < lines.length; i++) {
      const l = lines[i];
      const trimmed = l.trimStart();
      if (trimmed.startsWith("- ")) {
        result.push(trimmed.slice(2).trim().replace(/^"|"$/g, ""));
      } else if (trimmed.startsWith("#")) {
        continue; // comment inside a list block
      } else if (l.trim() === "" || /^\w/.test(l) || /^[\w-]+:/.test(trimmed)) {
        break; // blank line, top-level key, or the next mapping key
      }
    }
    return result;
  }

  return {
    candidate: {
      full_name: val("full_name"),
      email: val("email"),
      phone: val("phone"),
      location: val("location"),
      linkedin: val("linkedin"),
      portfolio_url: val("portfolio_url"),
    },
    target_roles: { primary: listAfter("primary") },
    narrative: {
      headline: val("headline"),
      exit_story: val("exit_story"),
    },
    compensation: {
      target_range: val("target_range"),
      currency: val("currency"),
      location_flexibility: val("location_flexibility"),
    },
    location: {
      country: val("country"),
      city: val("city"),
      timezone: val("timezone"),
      visa_status: val("visa_status"),
    },
    matching: {
      role_domains: listAfter("role_domains"),
      role_nouns: listAfter("role_nouns"),
      include_titles: listAfter("include_titles"),
      exclude_titles: listAfter("exclude_titles"),
      strong_titles: listAfter("strong_titles"),
      seniority_exclusions: listAfter("seniority_exclusions"),
      preferred_locations: listAfter("preferred_locations"),
      remote_ok: val("remote_ok") !== "false",
      eligible_locations: listAfter("eligible_locations"),
    },
  };
}

// ─── 2. Seed CV from cv.md ────────────────────────────────────────────────────

async function seedCV(userId: string) {
  const cvPath = path.join(ROOT, "cv.md");
  if (!fs.existsSync(cvPath)) {
    log("cv.md not found — skipping CV seed.");
    return;
  }

  const raw = fs.readFileSync(cvPath, "utf-8");
  const cv = parseCvMarkdown(raw);

  if (DRY) {
    log(`DRY: would save this CV (userId=${userId}) —`);
    console.log(JSON.stringify(cv, null, 2));
    return;
  }

  await putCV(userId, cv);
  log(`CV saved (userId=${userId}).`);
}

function parseCvMarkdown(md: string): CV {
  const lines = md.split("\n");

  function sectionLines(heading: string): string[] {
    const start = lines.findIndex(
      (l) => l.startsWith("## ") && l.toLowerCase().includes(heading.toLowerCase()),
    );
    if (start === -1) return [];
    const result: string[] = [];
    for (let i = start + 1; i < lines.length; i++) {
      if (lines[i].startsWith("## ")) break;
      result.push(lines[i]);
    }
    return result;
  }

  const summary = sectionLines("Professional Summary")
    .filter((l) => l.trim() && !l.startsWith("---"))
    .join(" ")
    .trim();

  const skills = sectionLines("Skills")
    .filter((l) => l.trim().startsWith("*"))
    .map((l) => {
      const content = l.replace(/^\*\s*/, "").replace(/\*\*/g, "");
      const colonIdx = content.indexOf(":");
      if (colonIdx === -1) return { category: "General", items: [content.trim()] };
      return {
        category: content.slice(0, colonIdx).trim(),
        items: content.slice(colonIdx + 1).split(",").map((s) => s.trim()).filter(Boolean),
      };
    });

  const experience = parseExperience(sectionLines("Experience"));

  return { summary, skills, experience };
}

function parseExperience(lines: string[]) {
  const entries: { company: string; role: string; location: string; period: string; highlights: string[] }[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].startsWith("### ")) {
      const company  = lines[i].replace("### ", "").trim();
      const role     = (lines[i + 1] ?? "").replace(/^\*\*/, "").split("**")[0].trim();
      const location = (lines[i + 1] ?? "").split("|")[1]?.trim() ?? "";
      const period   = (lines[i + 2] ?? "").replace(/^\*/, "").replace(/\*$/, "").trim();
      const highlights: string[] = [];
      let j = i + 3;
      while (j < lines.length && !lines[j].startsWith("### ")) {
        if (lines[j].trim().startsWith("*")) highlights.push(lines[j].replace(/^\*\s*/, "").trim());
        j++;
      }
      entries.push({ company, role, location, period, highlights });
      i = j;
    } else { i++; }
  }
  return entries;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  if (DRY) log("DRY RUN — no writes will be performed.");

  const userId = await resolveOwnerUserId();
  log(`Owner userId  : "${userId}"`);

  await seedProfile(userId);
  await seedCV(userId);

  log("Done.");
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err) => {
    console.error("[candidate:seed] FATAL:", err);
    process.exit(1);
  });
